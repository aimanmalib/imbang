/**
 * setup: put the chain-side limits in place, reading first and sending only what is missing.
 *   1. the agent's own scoped EVM window (targets, transaction count, value incl. fees, duration);
 *   2. the manager's fUSD allowance for the vault (MsgCrossVMCall from the Native lane, no window);
 *   3. the manager links the agent's ed25519 key with the spending rule.
 * Each transaction is appended to evidence/setup.json.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeFunctionData, erc20Abi, type Address } from "viem";
import { Chain } from "./src/chain.js";
import { CONTRACTS, NETWORK } from "./src/config.js";
import { account, agentKey, readSecretsFile } from "./src/accounts.js";
import { ROOT, SECRETS } from "./src/paths.js";
import { AGENT_WINDOW, APPROVE_FUSD, spendingRule } from "./src/settings.js";

const chain = new Chain(NETWORK);
const s = readSecretsFile(SECRETS);
const manager = await account(s, "manager");
const agent = await account(s, "agent");
const key = agentKey(s);
const evidence = join(ROOT, "evidence/setup.json");
mkdirSync(join(ROOT, "evidence"), { recursive: true });
const log: Record<string, unknown>[] = existsSync(evidence) ? JSON.parse(readFileSync(evidence, "utf8")) : [];
const record = (step: string, r: { hash: string; stage: string; code: number; height: number | null }, extra: Record<string, unknown> = {}) => {
  log.push({ step, at: new Date().toISOString(), tx: r.hash, stage: r.stage, code: r.code, height: r.height, ...extra });
  writeFileSync(evidence, JSON.stringify(log, null, 2) + "\n");
  console.log(`${step}: ${r.stage} code ${r.code} ${r.hash}`);
};
void appendFileSync;

// 1. window
const w = await chain.window(agent.cosmos);
const sameTargets = (a: string[] | undefined, b: Address[]) =>
  !!a && a.length === b.length && b.every((x) => a.map((y) => y.toLowerCase()).includes(x.toLowerCase()));
if (w.live && sameTargets(w.allowedTargets, AGENT_WINDOW.targets) && w.remainingTxs > 5n) {
  console.log(`window: live, ${w.remainingTxs} txs and ${w.remainingBlocks} blocks left`);
} else {
  const r = await chain.send(agent, [chain.openWindowMsg(agent.cosmos, AGENT_WINDOW)], 400_000, "hybrid", "imbang: agent scoped EVM window");
  record("agent opens scoped EVM window", r, {
    targets: AGENT_WINDOW.targets,
    maxTxs: AGENT_WINDOW.maxTxs,
    maxValueUqor: AGENT_WINDOW.maxValue.toString(),
    blocks: AGENT_WINDOW.blocks,
  });
}

// 2. allowance
const vault = CONTRACTS.vault!;
const allowance = await chain.evm.readContract({ address: CONTRACTS.fusd, abi: erc20Abi, functionName: "allowance", args: [manager.evm as Address, vault] });
if (allowance >= APPROVE_FUSD / 2n) {
  console.log(`allowance: ${allowance}`);
} else {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [vault, APPROVE_FUSD] });
  const r = await chain.send(manager, [chain.crossVmCallMsg(manager.cosmos, CONTRACTS.fusd, data)], 600_000, "hybrid", "imbang: fUSD allowance for the vault");
  record("manager approves the vault for fUSD (MsgCrossVMCall, no window)", r, { amount: APPROVE_FUSD.toString() });
}

// 3. link
const auths = await chain.authenticators(manager.cosmos).catch(() => []); // 404 until the first link
const pkHex = Buffer.from(key.pk).toString("hex");
const mine = auths.find((a) => a.pubkeyHex.toLowerCase() === pkHex);
const sr = spendingRule();
if (mine && !mine.revoked && Number(mine.expiryUnix) > Date.now() / 1000 + 3600) {
  console.log(`agent key: linked until ${new Date(Number(mine.expiryUnix) * 1000).toISOString()}`);
  // The key stays; the rule is account-wide, so a changed rule is one MsgUpdateSpendingRules.
  const now = (await chain.spendingRules(manager.cosmos)).rules.find((r) => r.enabled);
  const same =
    !!now &&
    JSON.stringify([...now.allowedEvmCalls].sort()) === JSON.stringify([...sr.rule.allowedEvmCalls].sort()) &&
    JSON.stringify([...now.allowedDenoms].sort()) === JSON.stringify([...sr.rule.allowedDenoms].sort());
  if (!same) {
    const [update] = chain.linkMsgs(manager.cosmos, key, { permissions: sr.permissions, expiryUnix: BigInt(mine.expiryUnix), label: "imbang offset agent", rule: sr.rule });
    const r = await chain.send(manager, [update!], 400_000, "hybrid", "imbang: spending rule for vault v2");
    record("manager replaces the spending rule (vault v2: no token, vault.pay only)", r, { rule: sr.rule });
  }
} else {
  const expiryUnix = BigInt(Math.floor(Date.now() / 1000) + sr.expiryDays * 86400);
  const msgs = chain.linkMsgs(manager.cosmos, key, { permissions: sr.permissions, expiryUnix, label: "imbang offset agent", rule: sr.rule });
  const r = await chain.send(manager, msgs, 700_000, "hybrid", "imbang: link agent key with spending rule");
  record("manager links the agent's ed25519 key with the spending rule", r, { rule: sr.rule, permissions: sr.permissions, expiryUnix: expiryUnix.toString() });
}

const rules = await chain.spendingRules(manager.cosmos);
console.log(JSON.stringify(rules, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
console.log(JSON.stringify(await chain.window(agent.cosmos), (_, v) => (typeof v === "bigint" ? v.toString() : v)));
