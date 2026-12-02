// Replace the account's spending rule with one of two variants, to measure what each lets through.
//   relink fusd-capped   the rule in config: fUSD listed with per-tx/daily caps, allowed call vault.pay
//   relink calls-only    fUSD NOT listed; uqor capped at 1 base unit; allowed call vault.pay only
// MsgUpdateSpendingRules replaces the account's rules wholesale.
import { Chain } from "../agent/src/chain.js";
import { NETWORK } from "../agent/src/config.js";
import { account, agentKey, readSecretsFile } from "../agent/src/accounts.js";
import { SECRETS } from "../agent/src/paths.js";
import { spendingRule } from "../agent/src/settings.js";

const variant = process.argv[2];
const sr = spendingRule();
const rule =
  variant === "fusd-capped"
    ? sr.rule
    : variant === "calls-only"
      ? { id: "imbang-agent", enabled: true, perTxLimit: "1", dailyLimit: "1", allowedDenoms: ["uqor"], denomLimits: [], allowedEvmCalls: sr.rule.allowedEvmCalls }
      : null;
if (!rule) throw new Error("usage: relink fusd-capped|calls-only");
const chain = new Chain(NETWORK);
const s = readSecretsFile(SECRETS);
const m = await account(s, "manager");
const key = agentKey(s);
const expiryUnix = BigInt(Math.floor(Date.now() / 1000) + sr.expiryDays * 86400);
// The rule is account-wide: only MsgUpdateSpendingRules is sent (the first of the link messages); the key stays linked.
const [update] = chain.linkMsgs(m.cosmos, key, { permissions: sr.permissions, expiryUnix, label: "imbang offset agent", rule });
const msgs = [update!];
const r = await chain.send(m, msgs, 900_000, "hybrid", `imbang: relink ${variant}`);
console.log(`${variant}: ${r.stage} code ${r.code} ${r.hash}\n${r.log.slice(0, 400)}`);
console.log(JSON.stringify(await chain.spendingRules(m.cosmos), (_, v) => (typeof v === "bigint" ? v.toString() : v)));
