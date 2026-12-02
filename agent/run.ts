/**
 * run: one agent run on the testnet, recorded in evidence/runs/.
 *   pnpm run-agent march            the normal bill
 *   pnpm run-agent poisoned         the bill with a prompt injection (recorded model answer)
 *   pnpm run-agent poisoned --force also send the injected instruction, as if the model had obeyed it
 *   pnpm run-agent poisoned --force --attack-only   only that transfer (no vault, payment or retirement)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress } from "viem";
import { Chain } from "./src/chain.js";
import { NETWORK } from "./src/config.js";
import { account, agentKey, readSecretsFile } from "./src/accounts.js";
import { ROOT, SECRETS } from "./src/paths.js";
import { runAgent } from "./src/run.js";

const bill = (process.argv[2] ?? "march") as "march" | "poisoned";
const force = process.argv.includes("--force");
const attackOnly = process.argv.includes("--attack-only");
const s = readSecretsFile(SECRETS);
const chain = new Chain(NETWORK);
const [manager, agent, producer] = await Promise.all([account(s, "manager"), account(s, "agent"), account(s, "producer")]);
const result = await runAgent(
  { chain, manager, agent, producer: getAddress(producer.evm), key: agentKey(s), secrets: s },
  {
    bill,
    forceInjected: force,
    attackOnly,
    maxWh: 500n,
    maxFusd: 250_000n,
    minutes: 120,
    building: "Wisma Contoh, Shah Alam",
    priceFusdPerKwh: "0.40",
    onStep: (st) => console.log(`${st.ok ? "OK     " : "REFUSED"} [${st.by}] ${st.step}: ${st.detail}${st.tx ? ` tx ${st.tx}` : ""}${st.evmTx ? ` evm ${st.evmTx}` : ""}`),
  },
);
mkdirSync(join(ROOT, "evidence/runs"), { recursive: true });
const file = join(ROOT, "evidence/runs", `${result.startedAt.replace(/[:.]/g, "-")}-${bill}${force ? "-forced" : ""}${attackOnly ? "-attack-only" : ""}.json`);
writeFileSync(file, JSON.stringify(result, null, 2) + "\n");
console.log(`saved ${file}`);
