/**
 * keys: create the secrets file once (state/secrets.json, mode 600) and print PUBLIC addresses only.
 * The phrase, the seed and private keys are never printed or logged.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { ROLE_INDEX, account, agentKey, createSecretsFile, readSecretsFile, type Role } from "./src/accounts.js";

const root = fileURLToPath(new URL("..", import.meta.url));
export const SECRETS = process.env.IMBANG_SECRETS ?? join(root, "state", "secrets.json");

async function main(): Promise<void> {
  if (!existsSync(SECRETS)) {
    createSecretsFile(SECRETS);
    console.log("created state/secrets.json (mode 600)");
  }
  const f = readSecretsFile(SECRETS);
  for (const role of Object.keys(ROLE_INDEX) as Role[]) {
    const a = await account(f, role);
    console.log(`${ROLE_INDEX[role]}  ${role.padEnd(9)} ${a.cosmos}  ${a.evm}`);
  }
  console.log(`   agent key ed25519 ${Buffer.from(agentKey(f).pk).toString("hex")}`);
}

main().catch((e: unknown) => {
  console.error(`keys: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
