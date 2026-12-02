import { erc20Abi, getAddress, type Address, type Hex } from "viem";
import type { Chain } from "../agent/src/chain.js";
import { CONTRACTS } from "../agent/src/config.js";
import { VAULT_ABI, MENTARI_ABI } from "../agent/src/abi.js";

/** What the site shows as "read from the chain now". Everything here comes from public endpoints. */
export interface ChainState {
  readAt: string;
  addresses: { manager: { cosmos: string; evm: Address }; agent: { cosmos: string; evm: Address }; producer: Address; vault: Address; fusd: Address; mentari: Address };
  balances: { managerFusd: string; producerFusd: string; agentUqor: string; managerUqor: string; agentCertificatesWh: string; allowance: string; vaultEscrow: string };
  rule: {
    found: boolean;
    perTxFusd: string | null;
    dailyFusd: string | null;
    allowedEvmCalls: string[];
    allowedDenoms: string[];
    agentKey: { linked: boolean; revoked: boolean; expiryUnix: string | null; permissions: string[]; executions: string } | null;
  };
  window: { live: boolean; maxTxs: string; usedTxs: string; maxValue: string; usedValue: string; remainingBlocks: string; expiryHeight: string; targets: string[] };
  vault: { mandates: number; latest: { key: Hex; usedWh: string; paidFusd: string; maxWh: string; maxFusd: string; until: string; retirement: string; closed: boolean; payee: Address }[] };
}

export async function readState(
  chain: Chain,
  who: { manager: { cosmos: string; evm: string }; agent: { cosmos: string; evm: string }; producer: string; agentKeyHex: string },
): Promise<ChainState> {
  const vault = CONTRACTS.vault!;
  const managerEvm = getAddress(who.manager.evm);
  const agentEvm = getAddress(who.agent.evm);
  const producer = getAddress(who.producer);
  const bal = (a: Address) => chain.evm.readContract({ address: CONTRACTS.fusd, abi: erc20Abi, functionName: "balanceOf", args: [a] });
  const [vaultEscrow, managerFusd, producerFusd, agentUqor, managerUqor, agentCerts, allowance, rules, auths, nonce, w, count] = await Promise.all([
    bal(vault),
    bal(managerEvm),
    bal(producer),
    chain.balance(who.agent.cosmos),
    chain.balance(who.manager.cosmos),
    chain.evm.readContract({ address: CONTRACTS.mentari, abi: MENTARI_ABI, functionName: "balanceOf", args: [agentEvm] }),
    chain.evm.readContract({ address: CONTRACTS.fusd, abi: erc20Abi, functionName: "allowance", args: [managerEvm, vault] }),
    chain.spendingRules(who.manager.cosmos).catch(() => null),
    chain.authenticators(who.manager.cosmos).catch(() => []),
    chain.authNonce(who.manager.cosmos, Buffer.from(who.agentKeyHex, "hex")).catch(() => null),
    chain.window(who.agent.cosmos),
    chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandatesCount" }) as Promise<bigint>,
  ]);
  const rule = rules?.rules.find((r) => r.enabled);
  const fusdDenom = `erc20/${CONTRACTS.fusd}`.toLowerCase();
  const dl = rule?.denomLimits.find((d) => d.denom.toLowerCase() === fusdDenom);
  const key = auths.find((a) => a.pubkeyHex.toLowerCase() === who.agentKeyHex.toLowerCase());

  const n = Number(count);
  const latest = [];
  for (let i = n - 1; i >= Math.max(0, n - 6); i--) {
    const k = (await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandateKey", args: [BigInt(i)] })) as Hex;
    const m = (await chain.evm.readContract({ address: vault, abi: VAULT_ABI, functionName: "mandate", args: [k] })) as {
      terms: { maxWh: bigint; maxFusd: bigint; until: bigint; payee: Address };
      usedWh: bigint;
      paidFusd: bigint;
      retirement: bigint;
      closed: boolean;
    };
    latest.push({
      key: k,
      usedWh: m.usedWh.toString(),
      paidFusd: m.paidFusd.toString(),
      maxWh: m.terms.maxWh.toString(),
      maxFusd: m.terms.maxFusd.toString(),
      until: m.terms.until.toString(),
      retirement: m.retirement.toString(),
      closed: m.closed,
      payee: m.terms.payee,
    });
  }
  return {
    readAt: new Date().toISOString(),
    addresses: {
      manager: { cosmos: who.manager.cosmos, evm: managerEvm },
      agent: { cosmos: who.agent.cosmos, evm: agentEvm },
      producer,
      vault,
      fusd: CONTRACTS.fusd,
      mentari: CONTRACTS.mentari,
    },
    balances: {
      managerFusd: managerFusd.toString(),
      producerFusd: producerFusd.toString(),
      agentUqor: agentUqor.toString(),
      managerUqor: managerUqor.toString(),
      agentCertificatesWh: String(agentCerts),
      allowance: allowance.toString(),
      vaultEscrow: vaultEscrow.toString(),
    },
    rule: {
      found: !!rule,
      perTxFusd: dl?.perTxLimit ?? null,
      dailyFusd: dl?.dailyLimit ?? null,
      allowedEvmCalls: rule?.allowedEvmCalls ?? [],
      allowedDenoms: rule?.allowedDenoms ?? [],
      agentKey: key
        ? { linked: !key.revoked, revoked: key.revoked, expiryUnix: key.expiryUnix.toString(), permissions: key.permissions, executions: nonce ? nonce.nonce.toString() : "?" }
        : null,
    },
    window: {
      live: w.live,
      maxTxs: String(w.maxTxs ?? 0),
      usedTxs: String(w.usedTxs ?? 0),
      maxValue: String(w.maxValue ?? 0),
      usedValue: String(w.usedValue ?? 0),
      remainingBlocks: String(w.remainingBlocks ?? 0),
      expiryHeight: String(w.expiryHeight ?? 0),
      targets: (w.allowedTargets ?? []).map((t) => String(t)),
    },
    vault: { mandates: n, latest },
  };
}
