/**
 * The QoreX side of "Sign in QoreX", typed and detected with @qorechain/qorex-types. Bundled to web/qorex.js by
 * `pnpm build:web` and exposed as window.ImbangQorex for app.js.
 *
 * QoreX 0.4.6 declares "signArbitrary" in window.qorex.native.capabilities (measured with the real extension on
 * 2 Dec 2026); @qorechain/qorex-types 0.1.0 still types signArbitrary as "not yet supported", so the call is typed
 * here from the QoreSign message-signing v1 result.
 */
import { QOREX_DOWNLOAD_URLS, QORECHAIN_TESTNET_CHAIN_ID, getQorexNative, hasCapability, isQorexInstalled, type QorexKey } from "@qorechain/qorex-types";

export interface QoreSignMessageSignature {
  signatureType: "ml-dsa-87-hybrid" | "secp256k1";
  classical: { keyType: string; publicKey: string; signature: string };
  pq?: { algorithmId: number; signature: string };
}

type SignArbitrary = (chainId: string, signer: string, data: string) => Promise<QoreSignMessageSignature>;

export type Ready = { ok: true; chainId: string } | { ok: false; reason: "not-installed" | "no-sign-arbitrary"; install: string };

/** Whether the page can ask QoreX for a message signature. */
export function ready(): Ready {
  const native = getQorexNative();
  if (!isQorexInstalled() || !native) return { ok: false, reason: "not-installed", install: QOREX_DOWNLOAD_URLS.chrome };
  if (!hasCapability(native, "signArbitrary")) return { ok: false, reason: "no-sign-arbitrary", install: QOREX_DOWNLOAD_URLS.chrome };
  return { ok: true, chainId: QORECHAIN_TESTNET_CHAIN_ID };
}

/** Connect and return the account's bech32 address. */
export async function connect(): Promise<string> {
  const native = getQorexNative()!;
  await native.enable(QORECHAIN_TESTNET_CHAIN_ID);
  const key: QorexKey = await native.getKey(QORECHAIN_TESTNET_CHAIN_ID);
  return key.bech32Address;
}

/** QoreX signs `text` (QoreSign v1: "qorechain-msg-v1|" + chain id + "|" + text) with secp256k1 and ML-DSA-87. */
export async function sign(signer: string, text: string): Promise<QoreSignMessageSignature> {
  const native = getQorexNative() as unknown as { signArbitrary: SignArbitrary };
  return native.signArbitrary(QORECHAIN_TESTNET_CHAIN_ID, signer, text);
}
