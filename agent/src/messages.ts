import { getAddress, keccak256, encodeAbiParameters, type Address, type Hex } from "viem";
import {
  classicalKeyFromPrivate,
  messagePqSignBytes,
  signMessage,
  verifyMessage,
  fromHex,
  type MessageSignature,
} from "@qorechain/qoresign";
import type { UnifiedAccount } from "@qorechain/sdk";

/**
 * The two signed messages of Imbang, built byte for byte the way `ImbangVault.mandateText` / `reportText` build
 * them in Solidity (a test compares both against the contract). They are plain text so the QoreX wallet can show
 * every term before the manager signs, and the ML-DSA-87 key signs them in the QoreX `signArbitrary` format:
 * `"qorechain-msg-v1|" + chainId + "|" + text`.
 */

export const FUSD_DECIMALS = 6;
export const MAX_BUILDING_LENGTH = 48;

export interface Terms {
  manager: Address;
  agent: Address;
  payee: Address;
  maxWh: bigint;
  /** fUSD in base units (6 decimals). */
  maxFusd: bigint;
  /** Unix seconds. */
  until: bigint;
  id: bigint;
  building: string;
}

export interface Where {
  vault: Address;
  evmChainId: number;
}

const lower = (a: string) => getAddress(a).toLowerCase();

/** `v` with 6 fractional digits, written in full: 2500000 -> "2.500000". */
export function amount6(v: bigint): string {
  const unit = 10n ** BigInt(FUSD_DECIMALS);
  return `${v / unit}.${(v % unit).toString().padStart(FUSD_DECIMALS, "0")}`;
}

export function isPlainName(s: string): boolean {
  return s.length >= 1 && s.length <= MAX_BUILDING_LENGTH && /^[A-Za-z0-9 .,\-'/#&]+$/.test(s);
}

const where = (w: Where) => `vault: ${lower(w.vault)} on EVM chain ${w.evmChainId}`;

export function mandateText(t: Terms, w: Where): string {
  return (
    "Imbang mandate v1\n" +
    `building: ${t.building}\n` +
    `offset up to: ${t.maxWh} Wh\n` +
    `pay at most: ${amount6(t.maxFusd)} fUSD\n` +
    `to producer: ${lower(t.payee)}\n` +
    `agent: ${lower(t.agent)}\n` +
    `until: ${t.until} (unix time)\n` +
    `mandate id: ${t.id}\n` +
    where(w)
  );
}

export interface ReportFacts {
  key: Hex;
  usedWh: bigint;
  paidFusd: bigint;
  payee: Address;
  retirement: bigint;
}

export function reportText(r: ReportFacts, w: Where): string {
  return (
    "Imbang report v1\n" +
    `mandate: ${r.key.toLowerCase()}\n` +
    `offset: ${r.usedWh} Wh, Mentari retirement ${r.retirement}\n` +
    `paid: ${amount6(r.paidFusd)} fUSD to ${lower(r.payee)}\n` +
    where(w)
  );
}

/** `keccak256(abi.encode(manager, id))`, as `ImbangVault.keyOf`. */
export function mandateKey(manager: Address, id: bigint): Hex {
  return keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint64" }], [manager, id]));
}

/** The bytes the ML-DSA-87 key signs, and `pqcVerify` checks in the vault. */
export function signedBytes(chainId: string, text: string): Uint8Array {
  return messagePqSignBytes(chainId, text);
}

/** Sign `text` the way QoreX `signArbitrary` does: secp256k1 (ADR-36) plus ML-DSA-87. */
export function sign(acc: UnifiedAccount, chainId: string, text: string): MessageSignature {
  return signMessage({
    chainId,
    signer: acc.cosmos,
    data: text,
    classicalKey: classicalKeyFromPrivate(fromHex(acc.privateKey.replace(/^0x/, "")), "eth_secp256k1"),
    pqKey: { secretKey: acc.pqc.secretKey },
  });
}

/** Throws unless both halves verify; the ML-DSA-87 half against `pqPublicKey`. */
export function verifyLocal(signer: string, chainId: string, text: string, sig: MessageSignature, pqPublicKey: Uint8Array): void {
  verifyMessage({ chainId, signer, data: text, signature: sig, pqPublicKey, requirePq: true });
}

/** The ML-DSA-87 signature as `0x…` hex, the form the vault takes. */
export function pqSignatureHex(sig: MessageSignature): Hex {
  if (!sig.pq) throw new Error("signature has no ML-DSA-87 part");
  return `0x${Buffer.from(sig.pq.signature, "base64").toString("hex")}`;
}
