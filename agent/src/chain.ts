import {
  EthNativeSigner,
  buildPhantomExecuteEvm,
  buildRegisterPqcKeyMsg,
  closeEvmWindowMsg,
  crossvm,
  fetchAuthNonce,
  fetchAuthenticators,
  fetchEvmWindow,
  fetchPqcStatus,
  fetchSpendingRules,
  linkAuthenticatorMsgs,
  openEvmWindowMsg,
  resolveEvmAuthDigestVersion,
  resolveSignBytesVersion,
  revokeAuthenticatorMsg,
  signAuthenticatorLinkEd25519,
  signProofOfPossession,
  type UnifiedAccount,
} from "@qorechain/sdk";
import {
  createPublicClient,
  defineChain,
  http,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { AgentKey } from "./accounts.js";
import { registryWithConvert } from "./convert.js";

/**
 * Everything Imbang sends to or reads from the QoreChain testnet, over the public REST and EVM JSON-RPC endpoints.
 * Callers sign; this module never logs key material. Broadcast and receipt handling follow Mentari's lane code and
 * the workshop 2 agent (both Apache-2.0, credited in NOTICE).
 */

export interface Network {
  chainId: string;
  evmChainId: number;
  rest: string;
  evmRpc: string;
  denom: string;
  gasPriceUqor: number;
  explorerTx: string;
}

export interface Submitted {
  hash: string;
  /** `check`: refused by the node before any block; `block`: included (code 0 = success). */
  stage: "check" | "block";
  code: number;
  codespace: string;
  log: string;
  height: number | null;
  gasUsed: number | null;
  events: { type: string; attributes: { key: string; value: string }[] }[];
}

type Msg = { typeUrl: string; value: unknown };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

export class Chain {
  readonly evm: PublicClient;

  constructor(readonly net: Network) {
    const chain = defineChain({
      id: net.evmChainId,
      name: "QoreChain diana",
      nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
      rpcUrls: { default: { http: [net.evmRpc] } },
    });
    this.evm = createPublicClient({ chain, transport: http(net.evmRpc, { timeout: 30_000 }) }) as PublicClient;
  }

  async getJson(path: string): Promise<{ status: number; body: unknown }> {
    const res = await fetch(`${this.net.rest}${path}`, { headers: { accept: "application/json" } });
    const text = await res.text();
    try {
      return { status: res.status, body: JSON.parse(text) };
    } catch {
      return { status: res.status, body: undefined };
    }
  }

  async account(address: string): Promise<{ accountNumber: bigint; sequence: bigint } | undefined> {
    const { status, body } = await this.getJson(`/cosmos/auth/v1beta1/accounts/${address}`);
    if (status !== 200) return undefined;
    const a = obj(obj(body).account);
    const base = a.base_account ? obj(a.base_account) : a;
    return { accountNumber: BigInt(String(base.account_number ?? "0")), sequence: BigInt(String(base.sequence ?? "0")) };
  }

  async balance(address: string): Promise<bigint> {
    const { body } = await this.getJson(`/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${this.net.denom}`);
    return BigInt(String(obj(obj(body).balance).amount ?? "0"));
  }

  pqcStatus(address: string) {
    return fetchPqcStatus({ rest: this.net.rest, address });
  }

  window(address: string) {
    return fetchEvmWindow({ rest: this.net.rest, address });
  }

  spendingRules(address: string) {
    return fetchSpendingRules({ rest: this.net.rest, address });
  }

  authenticators(address: string) {
    return fetchAuthenticators({ rest: this.net.rest, address });
  }

  authNonce(address: string, pubkey: Uint8Array) {
    return fetchAuthNonce({ rest: this.net.rest, address, pubkey });
  }

  /** Sign hybrid (secp256k1 + ML-DSA-87) or classical (only for the first key registration) and broadcast. */
  async send(acc: UnifiedAccount, messages: Msg[], gas: number, mode: "hybrid" | "classical" = "hybrid", memo = ""): Promise<Submitted> {
    const seq = await this.account(acc.cosmos);
    if (!seq) throw new Error(`${acc.cosmos} has no funds yet`);
    const signBytesVersion = await resolveSignBytesVersion({ chainId: this.net.chainId, rest: this.net.rest });
    const signer = new EthNativeSigner(acc, { signMode: mode, signBytesVersion, registry: registryWithConvert() });
    const fee = {
      amount: [{ denom: this.net.denom, amount: String(Math.ceil(gas * this.net.gasPriceUqor)) }],
      gas: String(gas),
    };
    const { txRawBytes } = signer.sign({
      chainId: this.net.chainId,
      messages: messages as never,
      fee,
      memo,
      accountNumber: seq.accountNumber,
      sequence: seq.sequence,
    });
    return this.submit(txRawBytes);
  }

  async submit(txBytes: Uint8Array, waitMs = 90_000): Promise<Submitted> {
    const res = await fetch(`${this.net.rest}/cosmos/tx/v1beta1/txs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tx_bytes: Buffer.from(txBytes).toString("base64"), mode: "BROADCAST_MODE_SYNC" }),
    });
    const sent = obj(obj(await res.json().catch(() => undefined)).tx_response);
    const hash = sent.txhash;
    if (typeof hash !== "string") throw new Error(`broadcast: HTTP ${res.status}`);
    if (sent.code !== 0) return toSubmitted(hash, "check", sent);
    const deadline = Date.now() + waitMs;
    for (;;) {
      const { status, body } = await this.getJson(`/cosmos/tx/v1beta1/txs/${hash}`);
      if (status === 200) return toSubmitted(hash, "block", obj(obj(body).tx_response));
      if (Date.now() > deadline) throw new Error(`tx ${hash} not in a block after ${waitMs} ms`);
      await sleep(2000);
    }
  }

  /** Register the account's ML-DSA-87 key with a proof of possession, once. Classical signature by design. */
  async registerPqcKey(acc: UnifiedAccount): Promise<Submitted | "already"> {
    const st = await this.pqcStatus(acc.cosmos);
    if (st.registered) return "already";
    const pop = signProofOfPossession({ chainId: this.net.chainId, account: acc.cosmos, keypair: acc.pqc });
    const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession: pop });
    return this.send(acc, [msg as Msg], 500_000, "classical", "imbang: register ML-DSA-87 key");
  }

  /** One hybrid-signed call into an EVM contract from the Native lane (no EVM window needed). */
  crossVmCallMsg(sender: string, contract: Address, data: Hex): Msg {
    return crossvm.crossVmCall({
      sender,
      sourceVm: "cosmwasm",
      targetVm: "evm",
      targetContract: contract,
      payload: Buffer.from(data.slice(2), "hex"),
    }) as Msg;
  }

  openWindowMsg(sender: string, w: { blocks: number; maxTxs: number; maxValue: bigint; targets: Address[] }): Msg {
    return openEvmWindowMsg({
      sender,
      blocks: w.blocks,
      maxTxs: w.maxTxs,
      maxValue: w.maxValue.toString(),
      ...(w.targets.length ? { allowedTargets: w.targets } : {}),
    }) as Msg;
  }

  closeWindowMsg(sender: string): Msg {
    return closeEvmWindowMsg(sender) as Msg;
  }

  /** The manager links the agent's ed25519 key to its own account with one spending rule. */
  linkMsgs(owner: string, key: AgentKey, opts: { permissions: string[]; expiryUnix: bigint; label: string; rule: Record<string, unknown> }): Msg[] {
    const proof = signAuthenticatorLinkEd25519({ chainId: this.net.chainId, account: owner, privateKey: key.sk });
    return linkAuthenticatorMsgs({
      owner,
      chainId: this.net.chainId,
      ...proof,
      permissions: opts.permissions,
      expiryUnix: opts.expiryUnix,
      label: opts.label,
      spendingRule: opts.rule as never,
    }) as Msg[];
  }

  revokeMsg(owner: string, key: AgentKey): Msg {
    return revokeAuthenticatorMsg({ owner, scheme: "ed25519", pubkey: key.pk }) as Msg;
  }

  /**
   * The agent's linked key asks the chain to run one EVM call from the manager's account (`MsgExecuteEVM`); the
   * agent's own account relays it and pays the fee. The chain checks the account's spending rule. A refused
   * execution comes back in a code-0 transaction with `success: false` and the reason.
   */
  async executeEvm(
    relayer: UnifiedAccount,
    account: string,
    key: AgentKey,
    call: { to: Address; data: Hex; gasLimit: number },
  ): Promise<{ tx: Submitted; success: boolean; reason: string; nonce: bigint }> {
    const { nonce } = await this.authNonce(account, key.pk);
    const digestVersion = await resolveEvmAuthDigestVersion({ rest: this.net.rest });
    const msg = (await buildPhantomExecuteEvm({
      wallet: key.wallet,
      relayer: relayer.cosmos,
      chainId: this.net.chainId,
      account,
      to: call.to,
      value: "0",
      data: Buffer.from(call.data.slice(2), "hex"),
      gasLimit: call.gasLimit,
      nonce,
      digestVersion,
    })) as Msg;
    const tx = await this.send(relayer, [msg], call.gasLimit + 400_000, "hybrid", "imbang: agent payment");
    if (tx.stage === "check" || tx.code !== 0) return { tx, success: false, reason: tx.log, nonce };
    // From chain v3.2.8 a refused execution is a code-0 tx with an `abstractaccount_execution_failed` event.
    const failed = tx.events.find((e) => e.type === "abstractaccount_execution_failed");
    if (!failed) return { tx, success: true, reason: "", nonce };
    const reason = failed.attributes.find((a) => a.key === "reason")?.value ?? "execution failed";
    return { tx, success: false, reason, nonce };
  }

  /**
   * An EVM transaction signed with the account's secp256k1 key and sent over JSON-RPC. The chain admits it only
   * inside the account's open EVM window, to the window's targets. A refusal at broadcast is returned, not thrown.
   */
  async evmTx(
    acc: UnifiedAccount,
    call: { to: Address | null; data: Hex; gas: bigint },
  ): Promise<{ hash: Hex | null; refused: string | null; status: "success" | "reverted" | null; block: bigint | null; gasUsed: bigint | null; contract: Address | null }> {
    const signer = privateKeyToAccount(acc.privateKey as Hex);
    // The chain charges at least half the gas limit, so the limit follows the estimate (+25 %) when one is available.
    let gas = call.gas;
    try {
      const est = await this.evm.estimateGas({ account: signer.address, ...(call.to ? { to: call.to } : {}), data: call.data });
      const withMargin = (est * 125n) / 100n;
      if (withMargin < gas) gas = withMargin;
    } catch {
      /* keep the caller's limit: a revert will show in the receipt */
    }
    const nonce = await this.evm.getTransactionCount({ address: signer.address, blockTag: "pending" });
    const gasPrice = await this.evm.getGasPrice();
    const raw = await signer.signTransaction({
      chainId: this.net.evmChainId,
      type: "legacy",
      ...(call.to ? { to: call.to } : {}),
      data: call.data,
      gas,
      gasPrice,
      nonce,
      value: 0n,
    });
    let hash: Hex;
    try {
      hash = await this.evm.sendRawTransaction({ serializedTransaction: raw });
    } catch (e) {
      const m = e instanceof Error ? (e as { details?: string }).details ?? e.message : String(e);
      return { hash: null, refused: m, status: null, block: null, gasUsed: null, contract: null };
    }
    const r = await this.evm.waitForTransactionReceipt({ hash, timeout: 90_000 });
    return { hash, refused: null, status: r.status, block: r.blockNumber, gasUsed: r.gasUsed, contract: r.contractAddress ?? null };
  }
}

function toSubmitted(hash: string, stage: "check" | "block", r: Record<string, unknown>): Submitted {
  const events = Array.isArray(r.events) ? (r.events as Submitted["events"]) : [];
  const height = r.height !== undefined ? Number(r.height) : null;
  const gasUsed = r.gas_used !== undefined ? Number(r.gas_used) : null;
  return {
    hash,
    stage,
    code: Number(r.code ?? 0),
    codespace: String(r.codespace ?? ""),
    log: String(r.raw_log ?? ""),
    height: stage === "block" ? height : null,
    gasUsed: stage === "block" ? gasUsed : null,
    events,
  };
}
