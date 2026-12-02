// Convert the manager's fUSD bank coin into its ERC-20 balance (one hybrid-signed MsgConvertCoin).
import { Chain } from "../agent/src/chain.js";
import { CONTRACTS, NETWORK } from "../agent/src/config.js";
import { MSG_CONVERT_COIN } from "../agent/src/convert.js";
import { account, readSecretsFile } from "../agent/src/accounts.js";
import { SECRETS } from "../agent/src/paths.js";
import { erc20Abi } from "viem";

const fusd = BigInt(process.argv[2] ?? "1");
const chain = new Chain(NETWORK);
const m = await account(readSecretsFile(SECRETS), "manager");
const before = await chain.evm.readContract({ address: CONTRACTS.fusd, abi: erc20Abi, functionName: "balanceOf", args: [m.evm as `0x${string}`] });
const msg = { typeUrl: MSG_CONVERT_COIN, value: { coin: { denom: `erc20:${CONTRACTS.fusd}`, amount: String(fusd * 1_000_000n) }, receiver: m.evm, sender: m.cosmos } };
const r = await chain.send(m, [msg], 600_000, "hybrid", "imbang: fUSD coin to ERC-20");
console.log(`${r.stage} code ${r.code} ${r.codespace} ${r.hash}\n${r.log.slice(0, 300)}`);
const after = await chain.evm.readContract({ address: CONTRACTS.fusd, abi: erc20Abi, functionName: "balanceOf", args: [m.evm as `0x${string}`] });
console.log(`manager ERC-20 fUSD ${before} -> ${after}`);
