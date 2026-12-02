import { closeSync, constants, mkdirSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { deriveUnifiedAccount, generateMnemonic, type UnifiedAccount } from "@qorechain/sdk";
import { ed25519 } from "@noble/curves/ed25519";

/**
 * The secrets file: one 24-word phrase for the hybrid accounts (manager, agent, producer, attacker) and one ed25519
 * seed for the key the manager links to its account. It lives in state/ (git-ignored, mode 600) and is never printed.
 * Pattern from Mentari's accounts.ts and the workshop 2 agent (both Apache-2.0, credited in NOTICE).
 */
export interface SecretsFile {
  version: 1;
  createdAt: string;
  mnemonic: string;
  agentEd25519Seed: string;
}

export const ROLE_INDEX = { manager: 0, agent: 1, producer: 2, attacker: 3 } as const;
export type Role = keyof typeof ROLE_INDEX;

export function createSecretsFile(path: string, now: Date = new Date()): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const body: SecretsFile = {
    version: 1,
    createdAt: now.toISOString(),
    mnemonic: generateMnemonic(256),
    agentEd25519Seed: randomBytes(32).toString("hex"),
  };
  // O_EXCL: never replaces an existing file.
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    writeSync(fd, JSON.stringify(body, null, 2) + "\n");
  } finally {
    closeSync(fd);
  }
}

export function readSecretsFile(path: string): SecretsFile {
  const mode = statSync(path).mode & 0o777;
  if ((mode & 0o077) !== 0) throw new Error(`secrets file mode is ${mode.toString(8)}; run chmod 600 on it`);
  const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<SecretsFile>;
  if (parsed.version !== 1 || typeof parsed.mnemonic !== "string" || !/^[0-9a-f]{64}$/.test(parsed.agentEd25519Seed ?? "")) {
    throw new Error("secrets file has an unknown shape");
  }
  return parsed as SecretsFile;
}

export async function account(file: SecretsFile, role: Role): Promise<UnifiedAccount> {
  return deriveUnifiedAccount(file.mnemonic, ROLE_INDEX[role]);
}

export interface AgentKey {
  sk: Uint8Array;
  pk: Uint8Array;
  wallet: { publicKey: Uint8Array; signMessage(m: Uint8Array): Promise<{ signature: Uint8Array }> };
}

export function agentKey(file: SecretsFile): AgentKey {
  const sk = Uint8Array.from(Buffer.from(file.agentEd25519Seed, "hex"));
  const pk = ed25519.getPublicKey(sk);
  return { sk, pk, wallet: { publicKey: pk, signMessage: async (m) => ({ signature: ed25519.sign(m, sk) }) } };
}
