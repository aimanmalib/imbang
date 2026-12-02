import { verifyMessageWithChain } from "@qorechain/qoresign/network";
import type { MessageSignature } from "@qorechain/qoresign";
import { decodeErrorResult, encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { evmToQor, qorToEvm } from "@qorechain/sdk";
import type { Chain } from "../agent/src/chain.js";
import { CONTRACTS } from "../agent/src/config.js";
import { VAULT_ABI } from "../agent/src/abi.js";
import { mandateText, pqSignatureHex, type Terms } from "../agent/src/messages.js";

/**
 * "Be the building manager in your own QoreX": the site builds a mandate whose manager is the visitor's QoreX
 * account, QoreX signs it with `signArbitrary` (QoreSign message-signing v1, ML-DSA-87), and the server checks the
 * signature three ways, sending no transaction:
 *   1. off chain, against the key the account registered on chain (`verifyMessageWithChain`);
 *   2. the chain's `pqcVerify` precompile, over the exact bytes the vault rebuilds (`ImbangVault.mandateMessage`);
 *   3. an `eth_call` of `ImbangVault.registerMandate` itself, which shows how far the vault gets with this signature.
 * Registering it for real would also need the account's fUSD allowance for the escrow and the agent key linked to that
 * account; a site cannot ask QoreX to link a key (FAQ: key and authority messages stay in the wallet).
 */

const PQC = parseAbi([
  "function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool)",
  "function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)",
]);
const TOKEN_ERRORS = parseAbi([
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error BadSignature(address signer)",
  "error KeyNotRegistered(address account)",
  "error KeyNotProven(address account)",
  "error TransferFailed()",
]);

export interface MandateOffer {
  terms: Record<string, string>;
  text: string;
  signer: string;
}

export function offer(signerQor: string, agentEvm: Address, producer: Address, m: { maxWh: number; maxFusd: number; minutes: number; building: string }, evmChainId: number): MandateOffer {
  if (!/^qor1[0-9a-z]{38,58}$/.test(signerQor)) throw new Error("not a qor1 address");
  const manager = getAddress(qorToEvm(signerQor));
  const now = BigInt(Math.floor(Date.now() / 1000));
  const t: Terms = {
    manager,
    agent: agentEvm,
    payee: producer,
    maxWh: BigInt(m.maxWh),
    maxFusd: BigInt(m.maxFusd),
    until: now + BigInt(m.minutes * 60),
    id: BigInt(Date.now()),
    building: m.building,
  };
  const text = mandateText(t, { vault: CONTRACTS.vault!, evmChainId });
  return { terms: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, String(v)])), text, signer: evmToQor(manager) };
}

function toTerms(t: Record<string, string>): Terms {
  return {
    manager: getAddress(t.manager!),
    agent: getAddress(t.agent!),
    payee: getAddress(t.payee!),
    maxWh: BigInt(t.maxWh!),
    maxFusd: BigInt(t.maxFusd!),
    until: BigInt(t.until!),
    id: BigInt(t.id!),
    building: String(t.building),
  };
}

export interface CheckResult {
  signer: string;
  offChain: { ok: boolean; detail: string };
  precompile: { ok: boolean; detail: string };
  vault: { ok: boolean; stoppedAt: string; detail: string };
  textMatchesVault: boolean;
}

export async function check(chain: Chain, body: { terms: Record<string, string>; signature: MessageSignature; signer: string }): Promise<CheckResult> {
  const terms = toTerms(body.terms);
  if (evmToQor(terms.manager) !== body.signer) throw new Error("the signer is not the mandate's manager");
  const vault = CONTRACTS.vault!;
  const text = mandateText(terms, { vault, evmChainId: chain.net.evmChainId });
  const vaultText = (await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandateText", args: [terms] })) as string;

  const offChain = await verifyMessageWithChain({ rest: chain.net.rest, chainId: chain.net.chainId, signer: body.signer, data: text, signature: body.signature, requirePq: true })
    .then((v) => ({ ok: true, detail: `ML-DSA-87 + secp256k1 verified against the registered key (possession proven: ${v.possessionProven})` }))
    .catch((e: unknown) => ({ ok: false, detail: e instanceof Error ? e.message.slice(0, 200) : String(e) }));

  const sig = pqSignatureHex(body.signature);
  const message = (await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandateMessage", args: [terms] }).catch(() => null)) as Hex | null;
  let precompile = { ok: false, detail: "no key or message" };
  const status = (await chain.evm.readContract({ address: "0x0000000000000000000000000000000000000a02", abi: PQC, functionName: "pqcKeyStatus", args: [terms.manager] })) as readonly [boolean, number, Hex, boolean];
  if (status[0] && message) {
    const ok = (await chain.evm.readContract({ address: "0x0000000000000000000000000000000000000a01", abi: PQC, functionName: "pqcVerify", args: [status[2], sig, message] })) as boolean;
    precompile = { ok, detail: ok ? "pqcVerify (0x…0a01) returned true for the vault's own mandate bytes" : "pqcVerify returned false" };
  }

  let vaultResult = { ok: false, stoppedAt: "unknown", detail: "" };
  try {
    await chain.evm.call({ account: CONTRACTS.vault!, to: vault, data: encodeFunctionData({ abi: VAULT_ABI, functionName: "registerMandate", args: [terms, sig] }) });
    vaultResult = { ok: true, stoppedAt: "none", detail: "registerMandate would succeed" };
  } catch (e) {
    // viem nests the revert data in the error's cause chain.
    let data: Hex | undefined;
    for (let x: unknown = e; x && !data; x = (x as { cause?: unknown }).cause) {
      const d = (x as { data?: unknown }).data;
      if (typeof d === "string" && d.startsWith("0x")) data = d as Hex;
      else if (d && typeof d === "object" && typeof (d as { data?: unknown }).data === "string") data = (d as { data: Hex }).data;
    }
    let name = "unknown revert";
    try {
      if (data) name = decodeErrorResult({ abi: [...TOKEN_ERRORS, ...VAULT_ABI.filter((x) => x.type === "error")], data }).errorName;
    } catch {
      /* unknown error data */
    }
    const escrowStep = ["ERC20InsufficientAllowance", "ERC20InsufficientBalance", "TransferFailed"].includes(name);
    vaultResult = {
      ok: escrowStep,
      stoppedAt: name,
      detail: escrowStep
        ? `the vault accepted the signature and stopped at the escrow step (${name}): this QoreX account has not given the vault an fUSD allowance`
        : `the vault refused it (${name})`,
    };
  }
  return { signer: body.signer, offChain, precompile, vault: vaultResult, textMatchesVault: vaultText === text };
}
