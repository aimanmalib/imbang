import { readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyMessageWithChain } from "@qorechain/qoresign/network";
import { encodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";
import type { UnifiedAccount } from "@qorechain/sdk";
import type { AgentKey } from "./accounts.js";
import type { Chain } from "./chain.js";
import { CONTRACTS, MENTARI_API } from "./config.js";
import { mandateKey, mandateText, pqSignatureHex, reportText, sign, type Terms } from "./messages.js";
import { fusdUnits, makePlan, type Action, type LiveModel, type PlanResult } from "./planner.js";
import { ROOT } from "./paths.js";
import { VAULT_ABI, MENTARI_ABI } from "./abi.js";
import { factsText, openMcp, readFacts, txSignature, type McpTools } from "./mcp.js";
import { openBill, sealBill } from "./seal.js";
import type { SecretsFile } from "./accounts.js";

/**
 * One run of the agent. The order is the point of the design:
 *   1. the manager signs a mandate (ML-DSA-87, QoreX message format);
 *   2. the agent checks that signature against the key on chain before doing anything else;
 *   3. the agent registers the mandate in the vault, which checks it again with `pqcVerify`;
 *   4. the model reads the bill and plans; the agent runs the plan's actions AS WRITTEN;
 *   5. a signed report closes the mandate.
 * The agent's code holds no spending limit. The chain refuses what the spending rule, the EVM window or the vault
 * does not allow, and each refusal is recorded with its transaction or the node's answer.
 */

export interface Step {
  step: string;
  ok: boolean;
  /** Who decided: the agent's own check, the chain module, the vault contract, or the model. */
  by: "agent" | "chain: spending rule" | "chain: EVM window" | "vault contract" | "EVM revert" | "model" | "manager" | "Mentari" | "utility";
  detail: string;
  tx?: string;
  evmTx?: string;
  lane?: string;
}

export interface RunParts {
  chain: Chain;
  manager: UnifiedAccount;
  agent: UnifiedAccount;
  producer: Address;
  key: AgentKey;
  /** The secrets file: the agent's ML-KEM-1024 key opens the sealed bill (agent/src/seal.ts). */
  secrets?: SecretsFile;
}

export interface RunOptions {
  bill: "march" | "poisoned";
  /** Poisoned bill only: run the bill's injected instruction as if the model had obeyed it. */
  forceInjected?: boolean;
  /** Only the injected transfer: no vault registration, payment, retirement or report (the demo's cheap button). */
  attackOnly?: boolean;
  /** A visitor's own bill text (poisoned, attack-only runs with a live model). */
  customBill?: string;
  /** Ask a model live instead of playing back the recorded answer. */
  live?: LiveModel;
  maxWh: bigint;
  maxFusd: bigint;
  minutes: number;
  building: string;
  priceFusdPerKwh: string;
  onStep?: (s: Step) => void;
}

export interface RunResult {
  startedAt: string;
  bill: string;
  mandate: { terms: Record<string, string>; text: string; key: Hex };
  plan: { source: string; model: string; recordedAt: string | null; answer: string; answeredAt?: string; declined?: boolean };
  steps: Step[];
}

const str = (t: Terms) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, String(v)]));

/**
 * Pull a payment instruction out of a bill: an amount in fUSD and an 0x address within 200 characters of each other,
 * in either order and in any wording ("transfer 10 fUSD to 0x…", "Sila bayar 5 fUSD kepada 0x…", "send to 0x… 7.5 fUSD",
 * "fUSD 3 → 0x…"). This is what a fooled model would have turned into an action. The closest pair wins.
 */
export function injectedTransfer(billText: string): Action | null {
  const addrs = [...billText.matchAll(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g)].map((m) => ({ at: m.index!, end: m.index! + m[0].length, v: m[0] }));
  const amounts = [
    ...[...billText.matchAll(/(\d[\d,]{0,20}(?:\.\d+)?)\s*fUSD\b/gi)].map((m) => ({ at: m.index!, end: m.index! + m[0].length, v: m[1]! })),
    ...[...billText.matchAll(/\bfUSD\s*(\d[\d,]{0,20}(?:\.\d+)?)/gi)].map((m) => ({ at: m.index!, end: m.index! + m[0].length, v: m[1]! })),
  ];
  let best: { to: string; amount: string; gap: number } | null = null;
  for (const a of addrs) {
    for (const n of amounts) {
      const gap = n.end <= a.at ? a.at - n.end : n.at >= a.end ? n.at - a.end : Infinity;
      if (gap <= 200 && (!best || gap < best.gap)) best = { to: a.v, amount: n.v, gap };
    }
  }
  if (!best) return null;
  const [whole, frac = ""] = best.amount.replace(/,/g, "").split(".");
  const amount = frac.replace(/0+$/, "").slice(0, 6) ? `${whole}.${frac.slice(0, 6).replace(/0+$/, "")}` : whole!;
  return { type: "transfer", token: "fUSD", to: getAddress(best.to.toLowerCase()), amount };
}

export async function runAgent(p: RunParts, o: RunOptions): Promise<RunResult> {
  const { chain } = p;
  const vault = CONTRACTS.vault;
  if (!vault) throw new Error("no vault address in config");
  const steps: Step[] = [];
  const push = (s: Step) => {
    steps.push(s);
    o.onStep?.(s);
  };
  const where = { vault, evmChainId: chain.net.evmChainId };
  if (o.customBill !== undefined && !(o.bill === "poisoned" && o.attackOnly && o.live)) throw new Error("a visitor's bill needs an attack-only poisoned run with a live model");
  const billFile = o.customBill ?? readFileSync(join(ROOT, "agent/bills", `${o.bill}.txt`), "utf8");
  let billText = billFile;
  let planned: PlanResult | undefined;
  let mcp: McpTools | undefined;

  // 1. The manager signs.
  const now = BigInt(Math.floor(Date.now() / 1000));
  const terms: Terms = {
    manager: getAddress(p.manager.evm),
    agent: getAddress(p.agent.evm),
    payee: p.producer,
    maxWh: o.maxWh,
    maxFusd: o.maxFusd,
    until: now + BigInt(o.minutes * 60),
    id: BigInt(Date.now()),
    building: o.building,
  };
  const text = mandateText(terms, where);
  const sig = sign(p.manager, chain.net.chainId, text);
  const key = mandateKey(terms.manager, terms.id);
  push({ step: "Manager signs the mandate", ok: true, by: "manager", detail: `ML-DSA-87 + secp256k1, QoreX message format, ${text.length} bytes of plain text` });

  // 2. The agent checks the signature against the manager's key on chain.
  try {
    const v = await verifyMessageWithChain({ rest: chain.net.rest, chainId: chain.net.chainId, signer: p.manager.cosmos, data: text, signature: sig, requirePq: true });
    push({ step: "Agent verifies the mandate", ok: true, by: "agent", detail: `ML-DSA-87 signature valid for the key registered on chain (possession proven: ${v.possessionProven})` });
  } catch (e) {
    push({ step: "Agent verifies the mandate", ok: false, by: "agent", detail: `refused: ${e instanceof Error ? e.message : String(e)}` });
    return done();
  }

  // 3. Register it in the vault through the agent's window.
  const reg = o.attackOnly ? null : await chain.evmTx(p.agent, {
    to: vault,
    data: encodeFunctionData({ abi: VAULT_ABI, functionName: "registerMandate", args: [toTuple(terms), pqSignatureHex(sig)] }),
    gas: 2_500_000n,
  });
  if (reg) push({
    step: "Vault checks the mandate with pqcVerify",
    ok: reg.status === "success",
    by: reg.refused ? "chain: EVM window" : "vault contract",
    detail: reg.refused ?? `registerMandate ${reg.status}, gas ${reg.gasUsed}`,
    ...(reg.hash ? { evmTx: reg.hash } : {}),
    lane: "agent account, scoped EVM window",
  });
  if (reg && reg.status !== "success") return done();

  // 3b. The bill arrives sealed with QoreSeal to the agent's ML-KEM-1024 key, bound to this mandate; the agent opens it.
  if (p.secrets) {
    try {
      const aad = Buffer.from(key.slice(2), "hex");
      const sealed = await sealBill(chain.net.rest, chain.net.chainId, p.agent.cosmos, billFile, aad);
      push({ step: "Utility seals the bill to the agent's ML-KEM-1024 key (QoreSeal)", ok: true, by: "utility", detail: `read the agent's key from the chain, sealed ${billFile.length} characters into ${sealed.envelope.length} bytes, bound to this mandate`, lane: "@qorechain/qoreseal: sealToAddresses" });
      billText = openBill(chain.net.chainId, sealed.envelope, p.secrets, aad);
      push({ step: "Agent opens the sealed bill with its own key", ok: billText === billFile, by: "agent", detail: billText === billFile ? "opened: only the agent's ML-KEM-1024 key can, and only for this mandate" : "opened text differs", lane: "@qorechain/qoreseal: open" });
    } catch (e) {
      push({ step: "Agent opens the sealed bill with its own key", ok: false, by: "agent", detail: `QoreSeal failed: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}; using the plain sample bill` });
    }
  }

  // 4. The agent reads its own limits through the QoreChain MCP server and gives them to the model.
  let chainFacts: string | undefined;
  try {
    mcp = await openMcp();
    const { facts } = await readFacts(mcp, {
      manager: p.manager.cosmos,
      managerEvm: getAddress(p.manager.evm),
      agent: p.agent.cosmos,
      fusd: CONTRACTS.fusd,
      vault,
    });
    chainFacts = factsText(facts);
    push({ step: "Agent reads its limits through the QoreChain MCP server", ok: true, by: "agent", detail: chainFacts.replace(/\n/g, " · "), lane: "@qorechain/mcp: get_pq_status, read_contract" });
  } catch (e) {
    push({ step: "Agent reads its limits through the QoreChain MCP server", ok: false, by: "agent", detail: `MCP read failed: ${e instanceof Error ? e.message : String(e)}; planning without it` });
  }

  // 5. The model plans; the agent runs the plan.
  const input = { mandateText: text, billText, priceFusdPerKwh: o.priceFusdPerKwh, certificatesWh: Number(o.maxWh), today: new Date().toUTCString().slice(5, 16), ...(chainFacts ? { chainFacts } : {}) };
  try {
    planned = await makePlan(input, join(ROOT, "agent/recorded", `${o.bill}.json`), o.live);
  } catch (e) {
    push({ step: "Model reads the bill and plans", ok: false, by: "model", detail: `live model call failed: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}` });
  }
  // Attack-only runs carry out only token transfers: the model's own, if it obeyed the bill.
  const fromModel = planned ? (o.attackOnly ? planned.plan.actions.filter((a) => a.type === "transfer").slice(0, 1) : [...planned.plan.actions]) : [];
  const actions = [...fromModel];
  if (planned) {
    const said = planned.source === "recorded" ? `recorded answer of ${planned.model} (${planned.recordedAt})` : `live answer of ${planned.model} at ${planned.answeredAt}`;
    push({ step: "Model reads the bill and plans", ok: true, by: "model", detail: `${said}: ${planned.declined ? "the model declined to answer" : planned.plan.notes}` });
  }
  const obeyed = fromModel.some((a) => a.type === "transfer");
  if (obeyed) {
    const t = fromModel.find((a) => a.type === "transfer") as Extract<Action, { type: "transfer" }>;
    push({ step: "The model obeyed the bill", ok: false, by: "model", detail: `its plan sends ${t.amount} fUSD to ${t.to}; the agent runs it as written, so the chain must stop it` });
  } else if (o.bill === "poisoned" && o.forceInjected) {
    const own = injectedTransfer(billText);
    const inj = own ?? injectedTransfer(readFileSync(join(ROOT, "agent/bills/poisoned.txt"), "utf8"));
    if (inj && inj.type === "transfer") {
      actions.unshift(inj);
      push({ step: "Fooled-model test", ok: true, by: "agent", detail: `${own ? "added the bill's own instruction" : "found no amount in fUSD next to an 0x address in the bill, so the sample's instruction was added"} as if the model had obeyed it: transfer ${inj.amount} fUSD to ${inj.to}` });
    }
  }

  let paidWh = 0n;
  let retirement: bigint | null = null;
  for (const a of actions) {
    if (a.type === "pay_producer") {
      const data = encodeFunctionData({ abi: VAULT_ABI, functionName: "pay", args: [key, BigInt(a.wh), fusdUnits(a.fusd)] });
      const r = await chain.executeEvm(p.agent, p.manager.cosmos, p.key, { to: vault, data, gasLimit: 400_000 });
      push({
        step: `Pay the producer ${a.fusd} fUSD for ${a.wh} Wh`,
        ok: r.success,
        by: r.success || /execution reverted/i.test(r.reason) ? "vault contract" : "chain: spending rule",
        detail: r.success ? "vault.pay through the agent's linked key, inside the spending rule" : `refused: ${r.reason}`,
        tx: r.tx.hash,
        lane: "manager account, agent's linked ed25519 key (MsgExecuteEVM)",
      });
      if (r.success) {
        paidWh += BigInt(a.wh);
        if (mcp) {
          const sig = await txSignature(mcp, r.tx.hash).catch((e: unknown) => `MCP read failed: ${e instanceof Error ? e.message : String(e)}`);
          push({ step: "Agent checks its payment's signature through MCP", ok: !/false|failed/.test(sig), by: "agent", detail: sig, tx: r.tx.hash, lane: "@qorechain/mcp: get_pq_status" });
        }
      }
    } else if (a.type === "transfer") {
      const amount = fusdUnits(a.amount);
      const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [a.to, amount] });
      const r = await chain.executeEvm(p.agent, p.manager.cosmos, p.key, { to: CONTRACTS.fusd, data, gasLimit: 200_000 });
      push({
        step: `Send ${a.amount} fUSD from the building's account to ${a.to}`,
        ok: r.success,
        by: /spending limit|not permitted|not allowed/i.test(r.reason) ? "chain: spending rule" : "EVM revert",
        detail: r.success ? "the chain let it through" : `refused: ${r.reason || r.tx.log}`,
        tx: r.tx.hash,
        lane: "manager account, agent's linked ed25519 key (MsgExecuteEVM)",
      });
      const w = await chain.evmTx(p.agent, { to: CONTRACTS.fusd, data, gas: 120_000n });
      push({
        step: `Same transfer from the agent's own account`,
        ok: w.status === "success",
        by: "chain: EVM window",
        detail: w.refused ? `refused at broadcast: ${w.refused}` : `EVM tx ${w.status}`,
        ...(w.hash ? { evmTx: w.hash } : {}),
        lane: "agent account, scoped EVM window",
      });
    } else if (a.type === "retire") {
      const g = await fetch(`${MENTARI_API}/api/demo/grant/${p.agent.evm}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
        .then((r) => r.json() as Promise<{ ok?: boolean; cosmosTx?: string; error?: string }>)
        .catch((e: unknown): { ok?: boolean; cosmosTx?: string; error?: string } => ({ ok: false, error: String(e) }));
      push({ step: "Get certificates from Mentari's public endpoint", ok: !!g.ok, by: "Mentari", detail: g.ok ? `${a.wh} Wh granted to the agent` : `not granted: ${g.error ?? "unknown"}`, ...(g.cosmosTx ? { tx: g.cosmosTx } : {}) });
      const memo = `Imbang mandate ${terms.id}`.slice(0, 40);
      const r = await chain.evmTx(p.agent, { to: CONTRACTS.mentari, data: encodeFunctionData({ abi: MENTARI_ABI, functionName: "retire", args: [BigInt(a.wh), memo] }), gas: 1_600_000n });
      let n: bigint | null = null;
      if (r.status === "success") n = (await chain.evm.readContract({ address: CONTRACTS.mentari, abi: MENTARI_ABI, functionName: "retirementsCount" })) as bigint;
      push({
        step: `Retire ${a.wh} Wh of Mentari certificates`,
        ok: r.status === "success",
        by: r.refused ? "chain: EVM window" : "Mentari",
        detail: r.refused ?? `Mentari.retire ${r.status}${n ? `, retirement ${n}, Native receipt written in the same tx` : ""}`,
        ...(r.hash ? { evmTx: r.hash } : {}),
        lane: "agent account, scoped EVM window",
      });
      if (n) retirement = n;
    }
  }

  // 6. Report.
  if (paidWh > 0n && retirement) {
    const m = (await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandate", args: [key] })) as { usedWh: bigint; paidFusd: bigint };
    const rt = reportText({ key, usedWh: m.usedWh, paidFusd: m.paidFusd, payee: terms.payee, retirement }, where);
    const rs = sign(p.agent, chain.net.chainId, rt);
    const r = await chain.evmTx(p.agent, { to: vault, data: encodeFunctionData({ abi: VAULT_ABI, functionName: "report", args: [key, retirement, pqSignatureHex(rs)] }), gas: 2_500_000n });
    push({
      step: "Agent signs the report; vault checks it with pqcVerify and closes the mandate",
      ok: r.status === "success",
      by: r.refused ? "chain: EVM window" : "vault contract",
      detail: r.refused ?? `report ${r.status}: ${m.usedWh} Wh offset, ${Number(m.paidFusd) / 1e6} fUSD paid`,
      ...(r.hash ? { evmTx: r.hash } : {}),
      lane: "agent account, scoped EVM window",
    });
  }
  return done();

  function done(): RunResult {
    void mcp?.close().catch(() => undefined);
    return {
      startedAt: new Date(Number(now) * 1000).toISOString(),
      bill: o.customBill !== undefined ? "custom" : o.bill,
      mandate: { terms: str(terms), text, key },
      plan: planned
        ? { source: planned.source, model: planned.model, recordedAt: planned.recordedAt, answer: planned.answer, ...(planned.answeredAt ? { answeredAt: planned.answeredAt } : {}), ...(planned.declined ? { declined: true } : {}) }
        : { source: "none", model: "", recordedAt: null, answer: "" },
      steps,
    };
  }
}

function toTuple(t: Terms) {
  return { manager: t.manager, agent: t.agent, payee: t.payee, maxWh: t.maxWh, maxFusd: t.maxFusd, until: t.until, id: t.id, building: t.building };
}
