// Probe what the spending rule does with direct fUSD transfers from the manager's account by the agent's key.
// Usage: probe-rule <fUSD amount> [to-role]   (amounts the manager holds, to separate the rule from the balance)
import { encodeFunctionData, erc20Abi, getAddress } from "viem";
import { Chain } from "../agent/src/chain.js";
import { CONTRACTS, NETWORK } from "../agent/src/config.js";
import { account, agentKey, readSecretsFile, type Role } from "../agent/src/accounts.js";
import { SECRETS } from "../agent/src/paths.js";
import { fusdUnits } from "../agent/src/planner.js";

const [amount = "2", role = "attacker"] = process.argv.slice(2);
const s = readSecretsFile(SECRETS);
const chain = new Chain(NETWORK);
const [manager, agent, to] = await Promise.all([account(s, "manager"), account(s, "agent"), account(s, role as Role)]);
const bal = () => chain.evm.readContract({ address: CONTRACTS.fusd, abi: erc20Abi, functionName: "balanceOf", args: [getAddress(manager.evm)] });
const before = await bal();
const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [getAddress(to.evm), fusdUnits(amount)] });
const r = await chain.executeEvm(agent, manager.cosmos, agentKey(s), { to: CONTRACTS.fusd, data, gasLimit: 200_000 });
console.log(JSON.stringify({ amount, to: to.evm, managerFusdBefore: before.toString(), managerFusdAfter: (await bal()).toString(), success: r.success, reason: r.reason, tx: r.tx.hash, stage: r.tx.stage, code: r.tx.code, log: r.tx.log.slice(0, 300) }, null, 1));
