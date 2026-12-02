/**
 * verify: re-check every recorded claim from public endpoints, with no keys.
 *   pnpm verify
 * Reads evidence/*.json and asks the QoreChain testnet (REST + EVM JSON-RPC) whether each transaction did what the
 * record says. Writes evidence/verify.json and exits 0 only when no check fails.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Hex } from "viem";
import { Chain } from "./src/chain.js";
import { CONTRACTS, NETWORK } from "./src/config.js";
import { ROOT } from "./src/paths.js";
import { VAULT_ABI, MENTARI_ABI } from "./src/abi.js";

const chain = new Chain(NETWORK);
const checks: { what: string; ok: boolean; detail: string }[] = [];
const check = (what: string, ok: boolean, detail = "") => {
  checks.push({ what, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` (${detail})` : ""}`);
};
const read = (f: string) => JSON.parse(readFileSync(join(ROOT, "evidence", f), "utf8"));

async function cosmosTx(hash: string) {
  const { status, body } = await chain.getJson(`/cosmos/tx/v1beta1/txs/${hash}`);
  if (status !== 200) return null;
  return (body as { tx_response: { code: number; events: { type: string; attributes: { key: string; value: string }[] }[] } }).tx_response;
}
const failedReason = (t: NonNullable<Awaited<ReturnType<typeof cosmosTx>>>) =>
  t.events.find((e) => e.type === "abstractaccount_execution_failed")?.attributes.find((a) => a.key === "reason")?.value ?? null;

// Contract
const deploy = read("deploy.json");
const vault = getAddress(deploy.vault);
check("vault address in config matches the deploy record", CONTRACTS.vault === vault, vault);
const code = await chain.evm.getCode({ address: vault });
check("vault has code on chain", !!code && code.length > 2, `${((code?.length ?? 2) - 2) / 2} bytes`);
const r0 = await chain.evm.getTransactionReceipt({ hash: deploy.deployTx as Hex });
check("deploy tx created the vault", r0.status === "success" && getAddress(r0.contractAddress!) === vault, deploy.deployTx);
check("vault bytecode calls pqcVerify (0x…0a01) and pqcKeyStatus (0x…0a02)", !!code && code.includes("610a01") && code.includes("610a02"));

// Setup
for (const s of read("setup.json") as { step: string; tx: string }[]) {
  const t = await cosmosTx(s.tx);
  check(`setup: ${s.step}`, !!t && t.code === 0, s.tx);
}
const rules = await chain.spendingRules(deploy.deployer.cosmos);
const rule = rules.rules.find((r) => r.enabled);
check(
  "spending rule on the manager's account: fUSD only, vault.pay only",
  !!rule && rule.allowedDenoms.length === 1 && rule.allowedEvmCalls.length === 1 && rule.allowedEvmCalls[0]!.startsWith(vault.toLowerCase()),
  rule ? `${rule.denomLimits.map((d) => `${d.perTxLimit}/tx ${d.dailyLimit}/day`).join(", ")}` : "none",
);

// Probes
for (const p of read("probes.json") as { what: string; tx: string; reason?: string }[]) {
  const t = await cosmosTx(p.tx);
  const reason = t ? failedReason(t) : null;
  const want = p.reason ?? null;
  check(`probe: ${p.what.slice(0, 70)}…`, !!t && t.code === 0 && reason === want, reason ?? "executed");
}

// Runs
for (const f of readdirSync(join(ROOT, "evidence/runs")).filter((x) => x.endsWith(".json")).sort()) {
  const run = read(`runs/${f}`);
  for (const s of run.steps as { step: string; ok: boolean; by: string; tx?: string; evmTx?: string; detail: string }[]) {
    if (s.evmTx) {
      const r = await chain.evm.getTransactionReceipt({ hash: s.evmTx as Hex });
      check(`${f}: ${s.step}`, (r.status === "success") === s.ok, s.evmTx);
    } else if (s.tx && s.by !== "Mentari") {
      const t = await cosmosTx(s.tx);
      const reason = t ? failedReason(t) : "missing";
      const ruleRefusal = s.by === "chain: spending rule" ? /spending limit exceeded|not permitted|does not list/.test(reason ?? "") : true;
      check(`${f}: ${s.step}`, !!t && t.code === 0 && (reason === null) === s.ok && ruleRefusal, reason ?? "executed");
    } else if (!s.ok && s.by === "chain: EVM window") {
      check(`${f}: ${s.step}`, /does not list .* as an allowed recipient/.test(s.detail), "refused at broadcast: no tx exists by design");
    }
  }
  const closed = run.steps.some((s: { ok: boolean; step: string }) => s.ok && /closes the mandate/.test(s.step));
  if (closed) {
    const m = (await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandate", args: [run.mandate.key] })) as { closed: boolean; retirement: bigint; usedWh: bigint; terms: { agent: string } };
    const r = (await chain.evm.readContract({ address: CONTRACTS.mentari, abi: MENTARI_ABI, functionName: "retirement", args: [m.retirement] })) as { holder: string; wh: bigint };
    check(`${f}: mandate closed on chain, retirement ${m.retirement} belongs to the agent and matches`, m.closed && getAddress(r.holder) === getAddress(m.terms.agent) && r.wh === m.usedWh);
  }
}

const failed = checks.filter((c) => !c.ok).length;
writeFileSync(join(ROOT, "evidence/verify.json"), JSON.stringify({ at: new Date().toISOString(), passed: checks.length - failed, failed, checks }, null, 2) + "\n");
console.log(`\n${checks.length - failed} of ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
