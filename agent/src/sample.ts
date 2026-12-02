import { mandateText, type Terms } from "./messages.js";
import type { PlanInput } from "./planner.js";

/**
 * The sample mandate the recorded plans were made for. Live runs sign fresh mandates with the same caps; only the
 * id, the deadline and the vault address differ. Values live in config/imbang.json `sample`.
 */
export const SAMPLE_TERMS: Terms = {
  manager: "0x7248Bb00FD0352573e948dD7De73C883DbB71765",
  agent: "0x819Ebb9F7c1b21E2ac3A27E3AB63E5C89dD9714e",
  payee: "0xBD04823f4573dC74611Bbe66ebbBD70d4DdF1038",
  maxWh: 500n,
  maxFusd: 250_000n,
  until: 1_798_761_599n, // 31 Dec 2026 23:59:59 UTC
  id: 1n,
  building: "Wisma Contoh, Shah Alam",
};
export const SAMPLE_WHERE = { vault: "0x0000000000000000000000000000000000000000" as const, evmChainId: 9800 };

export function sampleInput(billText: string): PlanInput {
  return { mandateText: mandateText(SAMPLE_TERMS, SAMPLE_WHERE), billText, priceFusdPerKwh: "0.40", certificatesWh: 500, today: "2 Dec 2026" };
}
