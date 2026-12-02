// Register the ML-DSA-87 key of the manager and the agent accounts (once each; the chain takes this one
// transaction classically signed, every later one must be hybrid).
import { Chain } from "../agent/src/chain.js";
import { NETWORK } from "../agent/src/config.js";
import { account, readSecretsFile } from "../agent/src/accounts.js";
import { SECRETS } from "../agent/src/paths.js";

const chain = new Chain(NETWORK);
const s = readSecretsFile(SECRETS);
for (const role of ["manager", "agent"] as const) {
  const a = await account(s, role);
  const r = await chain.registerPqcKey(a);
  console.log(role, a.cosmos, r === "already" ? "already registered" : `${r.stage} code ${r.code} ${r.hash}`);
}
await new Promise((r) => setTimeout(r, 6000));
for (const role of ["manager", "agent"] as const) {
  const a = await account(s, role);
  const st = await chain.pqcStatus(a.cosmos);
  console.log(role, JSON.stringify({ registered: st.registered, possessionProven: (st as { possessionProven?: boolean }).possessionProven }));
}
