import type { Address, Hex } from "viem";
import type { Chain } from "../agent/src/chain.js";
import { VAULT_ABI } from "../agent/src/abi.js";

/**
 * Numbers for the "running by itself" panel, all read from the chain, none from the server's own records:
 * - the vault: mandates registered, closed with a signed report, watt-hours retired, fUSD paid;
 * - the chain's refusals of the agent key, from `abstractaccount_execution_failed` events on the manager's account;
 * - the agent account's Native transactions and how many the chain verified as hybrid (ML-DSA-87) signed.
 * Refusals at broadcast (the EVM window) leave no transaction, so they cannot be counted from the chain.
 */
export interface ChainStats {
  readAt: string;
  mandates: number;
  closed: number;
  whRetired: string;
  fusdPaid: string;
  refusals: { total: number; perTxLimit: number; dailyLimit: number; reverted: number; other: number; last: { tx: string; height: number; reason: string } | null };
  agentTxs: { total: number; hybridVerified: number; evmInWindow: number };
}

type TxResponse = { txhash: string; height: string; events: { type: string; attributes: { key: string; value: string }[] }[] };

/** One refusal reason into a bucket. Exported for tests. */
export function classifyRefusal(reason: string): "perTxLimit" | "dailyLimit" | "reverted" | "other" {
  if (/per-tx limit .* exceeded/i.test(reason)) return "perTxLimit";
  if (/daily limit .* exceeded|daily .*spending limit/i.test(reason)) return "dailyLimit";
  if (/execution reverted/i.test(reason)) return "reverted";
  return "other";
}

const attr = (t: TxResponse, type: string, key: string) =>
  t.events.filter((e) => e.type === type).flatMap((e) => e.attributes.filter((a) => a.key === key).map((a) => a.value));

async function searchTxs(chain: Chain, query: string): Promise<TxResponse[]> {
  const out: TxResponse[] = [];
  for (let page = 1; page <= 20; page++) {
    const qs = new URLSearchParams({ query, "pagination.limit": "100", page: String(page), order_by: "ORDER_BY_DESC" });
    const { status, body } = await chain.getJson(`/cosmos/tx/v1beta1/txs?${qs}`);
    if (status !== 200) break;
    const b = body as { tx_responses?: TxResponse[]; total?: string };
    const got = b.tx_responses ?? [];
    out.push(...got);
    if (got.length < 100 || out.length >= Number(b.total ?? 0)) break;
  }
  return out;
}

export async function readStats(chain: Chain, vaults: Address[], manager: string, agent: string): Promise<ChainStats> {
  let n = 0;
  let closed = 0;
  let wh = 0n;
  let fusd = 0n;
  for (const vault of vaults) {
    const count = Number((await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandatesCount" })) as bigint);
    n += count;
    for (let i = 0; i < count; i++) {
      const k = (await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandateKey", args: [BigInt(i)] })) as Hex;
      const m = (await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandate", args: [k] })) as {
        usedWh: bigint;
        paidFusd: bigint;
        retirement: bigint;
      };
      fusd += m.paidFusd;
      if (m.retirement !== 0n) {
        closed++;
        wh += m.usedWh;
      }
    }
  }
  const failed = await searchTxs(chain, `abstractaccount_execution_failed.account='${manager}'`);
  const refusals = { total: failed.length, perTxLimit: 0, dailyLimit: 0, reverted: 0, other: 0, last: null as ChainStats["refusals"]["last"] };
  for (const t of failed) {
    const reason = attr(t, "abstractaccount_execution_failed", "reason")[0] ?? "";
    refusals[classifyRefusal(reason)]++;
    if (!refusals.last) refusals.last = { tx: t.txhash, height: Number(t.height), reason };
  }
  const sent = await searchTxs(chain, `message.sender='${agent}'`);
  let hybridVerified = 0;
  let evmInWindow = 0;
  for (const t of sent) {
    if (attr(t, "pqc_hybrid_verify", "status").includes("verified")) hybridVerified++;
    else if (t.events.some((e) => e.type === "pqc_evm_window_used")) evmInWindow++;
  }
  return {
    readAt: new Date().toISOString(),
    mandates: n,
    closed,
    whRetired: wh.toString(),
    fusdPaid: fusd.toString(),
    refusals,
    agentTxs: { total: sent.length, hybridVerified, evmInWindow },
  };
}
