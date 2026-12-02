/**
 * verify: re-check every recorded claim from public endpoints, with no keys.
 *   pnpm verify
 * Reads evidence/*.json and asks the QoreChain testnet (REST + EVM JSON-RPC) whether each transaction did what the
 * record says. Writes evidence/verify.json and exits 0 only when no check fails.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, parseAbi, type Hex } from "viem";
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

// Contracts: vault v1 (deploy.json, kept for its recorded runs) and vault v2 (deploy-v2.json, the current one).
const deploy = read("deploy.json");
const deployV2 = read("deploy-v2.json");
const vault = getAddress(deployV2.vault);
check("current vault in config is v2 from the deploy record", CONTRACTS.vault === vault, vault);
check("vault v1 is kept in config for its recorded runs", CONTRACTS.previousVaults.includes(getAddress(deploy.vault)), deploy.vault);
for (const [name, d] of [["v1", deploy], ["v2", deployV2]] as const) {
  const addr = getAddress(d.vault);
  const code = await chain.evm.getCode({ address: addr });
  const r0 = await chain.evm.getTransactionReceipt({ hash: d.deployTx as Hex });
  check(`vault ${name} has code on chain`, !!code && code.length > 2, `${((code?.length ?? 2) - 2) / 2} bytes`);
  check(`deploy tx created vault ${name}`, r0.status === "success" && getAddress(r0.contractAddress!) === addr, d.deployTx);
  check(`vault ${name} bytecode calls pqcVerify (0x…0a01) and pqcKeyStatus (0x…0a02)`, !!code && code.includes("610a01") && code.includes("610a02"));
}

// Setup
for (const s of read("setup.json") as { step: string; tx: string }[]) {
  const t = await cosmosTx(s.tx);
  check(`setup: ${s.step}`, !!t && t.code === 0, s.tx);
}
const rules = await chain.spendingRules(deploy.deployer.cosmos);
const rule = rules.rules.find((r) => r.enabled);
check(
  "spending rule on the manager's account: no token, only vault v2's pay",
  !!rule &&
    !rule.allowedDenoms.some((d) => d.toLowerCase().startsWith("erc20")) &&
    rule.allowedEvmCalls.length === 1 &&
    rule.allowedEvmCalls[0]!.startsWith(vault.toLowerCase()),
  rule ? `denoms ${rule.allowedDenoms.join(",")}, calls ${rule.allowedEvmCalls.join(",")}` : "none",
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
    // The mandate text names its vault: v1 runs are read from v1, v2 runs from v2.
    const runVault = getAddress(/vault: (0x[0-9a-fA-F]{40})/.exec(run.mandate.text)![1]!);
    const m = (await chain.evm.readContract({ address: runVault, abi: VAULT_ABI, functionName: "mandate", args: [run.mandate.key] })) as { closed: boolean; retirement: bigint; usedWh: bigint; terms: { agent: string } };
    const r = (await chain.evm.readContract({ address: CONTRACTS.mentari, abi: MENTARI_ABI, functionName: "retirement", args: [m.retirement] })) as { holder: string; wh: bigint };
    check(`${f}: mandate closed on chain, retirement ${m.retirement} belongs to the agent and matches`, m.closed && getAddress(r.holder) === getAddress(m.terms.agent) && r.wh === m.usedWh);
  }
}

// The real QoreX signature (evidence/qorex-real.json): re-checked by the chain's pqcVerify over the vault's own bytes.
{
  const q = read("qorex-real.json") as { signer: string; terms: Record<string, string>; signature: { mlDsa87SignatureBase64: string } };
  const t = q.terms;
  const terms = { manager: getAddress(t.manager!), agent: getAddress(t.agent!), payee: getAddress(t.payee!), maxWh: BigInt(t.maxWh!), maxFusd: BigInt(t.maxFusd!), until: BigInt(t.until!), id: BigInt(t.id!), building: t.building! };
  const msg = (await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandateMessage", args: [terms] })) as Hex;
  const pqc = parseAbi([
    "function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool)",
    "function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)",
  ]);
  const st = (await chain.evm.readContract({ address: "0x0000000000000000000000000000000000000a02", abi: pqc, functionName: "pqcKeyStatus", args: [terms.manager] })) as readonly [boolean, number, Hex, boolean];
  const sig = `0x${Buffer.from(q.signature.mlDsa87SignatureBase64, "base64").toString("hex")}` as Hex;
  const ok = st[0] && ((await chain.evm.readContract({ address: "0x0000000000000000000000000000000000000a01", abi: pqc, functionName: "pqcVerify", args: [st[2], sig, msg] })) as boolean);
  check("QoreX 0.4.6 signArbitrary mandate signature: pqcVerify over the vault's mandate bytes", ok, q.signer);
}

const failed = checks.filter((c) => !c.ok).length;
writeFileSync(join(ROOT, "evidence/verify.json"), JSON.stringify({ at: new Date().toISOString(), passed: checks.length - failed, failed, checks }, null, 2) + "\n");
console.log(`\n${checks.length - failed} of ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
