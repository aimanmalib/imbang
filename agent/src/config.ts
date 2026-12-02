import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Address } from "viem";
import type { Network } from "./chain.js";
import { ROOT } from "./paths.js";

/** config/imbang.json: network endpoints and contract addresses. Code reads it; it keeps no addresses itself. */
const raw = JSON.parse(readFileSync(join(ROOT, "config", "imbang.json"), "utf8"));

export const NETWORK: Network = raw.network;
export const CONTRACTS: { fusd: Address; mentari: Address; vault: Address | null; previousVaults: Address[] } = {
  fusd: getAddress(raw.contracts.fusd),
  mentari: getAddress(raw.contracts.mentari),
  vault: raw.contracts.vault ? getAddress(raw.contracts.vault) : null,
  previousVaults: ((raw.contracts.previousVaults ?? []) as string[]).map((a) => getAddress(a)),
};
export const MENTARI_API: string = raw.mentariApi;
