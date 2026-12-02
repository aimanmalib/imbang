import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Address } from "viem";
import { CONTRACTS } from "./config.js";
import { ROOT } from "./paths.js";

const raw = JSON.parse(readFileSync(join(ROOT, "config", "imbang.json"), "utf8"));

function contract(name: string): Address {
  const a = (CONTRACTS as unknown as Record<string, Address | null>)[name];
  if (!a) throw new Error(`config contracts has no address for "${name}"`);
  return getAddress(a);
}

export const AGENT_WINDOW = {
  blocks: Number(raw.agentWindow.blocks),
  maxTxs: Number(raw.agentWindow.maxTxs),
  maxValue: BigInt(raw.agentWindow.maxValueUqor),
  targets: (raw.agentWindow.targets as string[]).map(contract),
};

/** The spending rule in the chain's shape, and the link settings. Lists no token (vault v2 escrow, decision D12). */
export function spendingRule() {
  const r = raw.spendingRule;
  return {
    permissions: r.permissions as string[],
    expiryDays: Number(r.expiryDays),
    rule: {
      id: r.id as string,
      enabled: true,
      perTxLimit: String(r.uqorPerTx),
      dailyLimit: String(r.uqorDaily),
      allowedDenoms: ["uqor"],
      denomLimits: [] as { denom: string; perTxLimit: string; dailyLimit: string }[],
      allowedEvmCalls: (r.allowedCalls as { contract: string; selector: string }[]).map(
        (c) => `${contract(c.contract).toLowerCase()}/${c.selector}`,
      ),
    },
  };
}

export const APPROVE_FUSD = BigInt(raw.approveFusd.amount);
