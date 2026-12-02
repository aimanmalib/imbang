import { buildRegisterKemKeyMessage, deriveSealKeys, envelopeToText, open, toHex } from "@qorechain/qoreseal";
import { fetchKemKey, sealToAddresses } from "@qorechain/qoreseal/network";
import type { SecretsFile } from "./accounts.js";
import { ROLE_INDEX } from "./accounts.js";

/**
 * The bill reaches the agent sealed with QoreSeal (ML-KEM-1024, FIPS 203) to the agent's encryption key registered on
 * chain (`MsgRegisterKEMKey`). The utility reads that key from the chain by the agent's address and seals; only the
 * agent's key opens it. The envelope is bound to the mandate (associated data = mandate key), so a bill sealed for
 * one mandate does not open under another. Pattern from the build-before-qday workshop 3 QoreSeal example.
 */
export const BILL_PURPOSE = "imbang-bill-v1";

/** The agent's ML-KEM-1024 key pair, derived from the same phrase at the agent's index. */
export function agentSealKeys(file: SecretsFile) {
  return deriveSealKeys({ mnemonic: file.mnemonic, index: ROLE_INDEX.agent });
}

export function registerKemMsg(sender: string, file: SecretsFile) {
  return buildRegisterKemKeyMessage({ sender, mlkemPublicKey: agentSealKeys(file).mlkemPublicKey });
}

export async function kemStatus(rest: string, address: string, file: SecretsFile) {
  const kem = await fetchKemKey({ rest, address });
  const mine = kem.registered && kem.publicKey ? toHex(kem.publicKey) === toHex(agentSealKeys(file).mlkemPublicKey) : false;
  return { registered: kem.registered, matches: mine, height: (kem as { registeredHeight?: unknown }).registeredHeight };
}

/** The utility's side: read the agent's key from the chain and seal the bill to it. */
export async function sealBill(rest: string, chainId: string, agentAddress: string, bill: string, aad: Uint8Array) {
  const envelope = await sealToAddresses({
    rest,
    chainId,
    purpose: BILL_PURPOSE,
    recipients: [{ address: agentAddress }],
    plaintext: new TextEncoder().encode(bill),
    aad,
    mode: "mlkem",
  });
  return { envelope, text: envelopeToText(envelope) };
}

/** The agent's side: open with its own key. Throws if the envelope was not sealed to it or was changed. */
export function openBill(chainId: string, envelope: Uint8Array, file: SecretsFile, aad: Uint8Array): string {
  return new TextDecoder().decode(open({ chainId, purpose: BILL_PURPOSE, envelope, keys: agentSealKeys(file), aad }));
}
