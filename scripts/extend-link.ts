// Extend the agent key's link expiry (the demo must work until judging ends, 16 Dec 2026). Tries the link messages
// again for the same key without revoking it; prints the chain's answer. Expiry = config spendingRule.expiryDays.
import { Chain } from "../agent/src/chain.js";
import { NETWORK } from "../agent/src/config.js";
import { account, agentKey, readSecretsFile } from "../agent/src/accounts.js";
import { SECRETS } from "../agent/src/paths.js";
import { spendingRule } from "../agent/src/settings.js";

const days = Number(process.argv[2] ?? spendingRule().expiryDays);
const chain = new Chain(NETWORK);
const s = readSecretsFile(SECRETS);
const m = await account(s, "manager");
const key = agentKey(s);
const sr = spendingRule();
const expiryUnix = BigInt(Math.floor(Date.now() / 1000) + days * 86400);
const msgs = chain.linkMsgs(m.cosmos, key, { permissions: sr.permissions, expiryUnix, label: "imbang offset agent", rule: sr.rule });
const r = await chain.send(m, msgs, 800_000, "hybrid", "imbang: extend agent link to the end of judging");
console.log(`${r.stage} code ${r.code} ${r.codespace} ${r.hash}\n${r.log.slice(0, 400)}`);
const a = (await chain.authenticators(m.cosmos)).find((x) => x.pubkeyHex.toLowerCase() === Buffer.from(key.pk).toString("hex"));
console.log("expiry now", a ? new Date(Number(a.expiryUnix) * 1000).toISOString() : "none", "revoked", a?.revoked);
