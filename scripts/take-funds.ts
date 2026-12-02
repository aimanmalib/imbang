// One-off: take Imbang's share of test QOR and fUSD from the coordinator's testnet funding account (2 Dec 2026).
// The funding phrase is read from a file outside this repository and is never printed. Retries on a sequence clash,
// because other projects take their share from the same account.
import { readFileSync } from "node:fs";
import { deriveUnifiedAccount } from "@qorechain/sdk";
import { Chain } from "../agent/src/chain.js";
import { NETWORK, CONTRACTS } from "../agent/src/config.js";
import { account, readSecretsFile } from "../agent/src/accounts.js";
import { SECRETS } from "../agent/src/paths.js";

const [path, managerQor = "12", agentQor = "18", managerFusd = "20"] = process.argv.slice(2);
if (!path) throw new Error("usage: take-funds <funding accounts file> [managerQOR agentQOR managerFUSD]");
const chain = new Chain(NETWORK);
const fund = await deriveUnifiedAccount(JSON.parse(readFileSync(path, "utf8")).mnemonic, 0);
const s = readSecretsFile(SECRETS);
const manager = await account(s, "manager");
const agent = await account(s, "agent");
const uqor = (q: string) => [{ denom: "uqor", amount: String(BigInt(q) * 1_000_000n) }];
const send = (to: string, q: string) => ({ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: fund.cosmos, toAddress: to, amount: uqor(q) } });
// The faucet pays fUSD as the bank coin "erc20:<contract>" (token pair OWNER_EXTERNAL); a bank send moves it.
const fusd = {
  typeUrl: "/cosmos.bank.v1beta1.MsgSend",
  value: { fromAddress: fund.cosmos, toAddress: manager.cosmos, amount: [{ denom: `erc20:${CONTRACTS.fusd}`, amount: String(BigInt(managerFusd) * 1_000_000n) }] },
};
for (let i = 1; i <= 5; i++) {
  const r = await chain.send(fund, [send(manager.cosmos, managerQor), send(agent.cosmos, agentQor), fusd], 400_000, "hybrid", "imbang: take share");
  console.log(`try ${i}: ${r.stage} code ${r.code} ${r.codespace} ${r.hash}`);
  if (r.stage === "block" && r.code === 0) break;
  if (!/sequence/i.test(r.log)) {
    console.log(r.log.slice(0, 300));
    break;
  }
  await new Promise((res) => setTimeout(res, 4000 + Math.random() * 4000));
}
console.log(`manager ${await chain.balance(manager.cosmos)} uqor, agent ${await chain.balance(agent.cosmos)} uqor`);
