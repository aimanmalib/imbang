// The manager approves the current vault (config) for config approveFusd.amount fUSD, from the Native lane (no window).
import { encodeFunctionData, erc20Abi, getAddress } from "viem";
import { Chain } from "../agent/src/chain.js";
import { CONTRACTS, NETWORK } from "../agent/src/config.js";
import { account, readSecretsFile } from "../agent/src/accounts.js";
import { SECRETS } from "../agent/src/paths.js";
import { APPROVE_FUSD } from "../agent/src/settings.js";

const chain = new Chain(NETWORK);
const m = await account(readSecretsFile(SECRETS), "manager");
const data = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [CONTRACTS.vault!, APPROVE_FUSD] });
const r = await chain.send(m, [chain.crossVmCallMsg(m.cosmos, CONTRACTS.fusd, data)], 600_000, "hybrid", "imbang: fUSD allowance for vault v2");
console.log(`approve ${CONTRACTS.vault}: ${r.stage} code ${r.code} ${r.hash}`);
console.log(`allowance ${await chain.evm.readContract({ address: CONTRACTS.fusd, abi: erc20Abi, functionName: "allowance", args: [getAddress(m.evm), CONTRACTS.vault!] })}`);
