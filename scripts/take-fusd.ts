// One-off: take more of Imbang's fUSD share (bank coin erc20:0x9714…) from the coordinator's funding account for the
// scheduled runs, convert it to the manager's ERC-20 balance, and raise the vault's allowance. The funding phrase is read
// from a file outside this repository and never printed.
import { readFileSync } from "node:fs";
import { deriveUnifiedAccount } from "@qorechain/sdk";
import { encodeFunctionData, erc20Abi, getAddress } from "viem";
import { Chain } from "../agent/src/chain.js";
import { CONTRACTS, NETWORK } from "../agent/src/config.js";
import { MSG_CONVERT_COIN } from "../agent/src/convert.js";
import { account, readSecretsFile } from "../agent/src/accounts.js";
import { SECRETS } from "../agent/src/paths.js";

const [path, fusdStr = "60", allowanceStr = "60"] = process.argv.slice(2);
if (!path) throw new Error("usage: take-fusd <funding accounts file> [fUSD] [allowance fUSD]");
const chain = new Chain(NETWORK);
const fund = await deriveUnifiedAccount(JSON.parse(readFileSync(path, "utf8")).mnemonic, 0);
const m = await account(readSecretsFile(SECRETS), "manager");
const denom = `erc20:${CONTRACTS.fusd}`;
const units = (x: string) => String(BigInt(x) * 1_000_000n);
for (let i = 1; i <= 5; i++) {
  const r = await chain.send(fund, [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: fund.cosmos, toAddress: m.cosmos, amount: [{ denom, amount: units(fusdStr) }] } }], 300_000, "hybrid", "imbang: fUSD for scheduled runs");
  console.log(`send try ${i}: ${r.stage} code ${r.code} ${r.hash}`);
  if (r.code === 0 && r.stage === "block") break;
  if (!/sequence/i.test(r.log)) throw new Error(r.log.slice(0, 300));
  await new Promise((s) => setTimeout(s, 5000));
}
const conv = await chain.send(m, [{ typeUrl: MSG_CONVERT_COIN, value: { coin: { denom, amount: units(fusdStr) }, receiver: m.evm, sender: m.cosmos } }], 600_000, "hybrid", "imbang: fUSD coin to ERC-20");
console.log(`convert: ${conv.stage} code ${conv.code} ${conv.hash}`);
const approve = chain.crossVmCallMsg(m.cosmos, CONTRACTS.fusd, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [CONTRACTS.vault!, BigInt(units(allowanceStr))] }));
const ap = await chain.send(m, [approve], 600_000, "hybrid", "imbang: fUSD allowance for scheduled runs");
console.log(`approve: ${ap.stage} code ${ap.code} ${ap.hash}`);
const bal = await chain.evm.readContract({ address: CONTRACTS.fusd, abi: erc20Abi, functionName: "balanceOf", args: [getAddress(m.evm)] });
const allow = await chain.evm.readContract({ address: CONTRACTS.fusd, abi: erc20Abi, functionName: "allowance", args: [getAddress(m.evm), CONTRACTS.vault!] });
console.log(`manager ERC-20 fUSD ${bal}, allowance ${allow}`);
