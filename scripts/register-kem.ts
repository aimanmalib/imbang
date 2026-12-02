// The agent account registers its ML-KEM-1024 encryption key (MsgRegisterKEMKey, hybrid-signed), once.
import { Chain } from "../agent/src/chain.js";
import { NETWORK } from "../agent/src/config.js";
import { account, readSecretsFile } from "../agent/src/accounts.js";
import { SECRETS } from "../agent/src/paths.js";
import { kemStatus, registerKemMsg } from "../agent/src/seal.js";

const chain = new Chain(NETWORK);
const s = readSecretsFile(SECRETS);
const agent = await account(s, "agent");
const before = await kemStatus(NETWORK.rest, agent.cosmos, s);
console.log("before", JSON.stringify(before, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
if (!before.matches) {
  const r = await chain.send(agent, [registerKemMsg(agent.cosmos, s) as never], 600_000, "hybrid", "imbang: agent ML-KEM-1024 key");
  console.log(`register: ${r.stage} code ${r.code} ${r.codespace} ${r.hash}\n${r.log.slice(0, 300)}`);
  await new Promise((x) => setTimeout(x, 6000));
}
console.log("after", JSON.stringify(await kemStatus(NETWORK.rest, agent.cosmos, s), (_, v) => (typeof v === "bigint" ? v.toString() : v)));
