import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "@qorechain/mcp";

/**
 * The agent's read tools: the official QoreChain MCP server (`@qorechain/mcp`), started in-process and reached
 * through an MCP client over an in-memory transport, the same tool calls an MCP-capable model would make. Read-only:
 * the server never signs, holds keys or broadcasts.
 */
export interface McpTools {
  call(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

export async function openMcp(network: "testnet" | "mainnet" = "testnet"): Promise<McpTools> {
  const server = createServer({ defaultNetwork: network });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "imbang-agent", version: "1.0.0" });
  await client.connect(clientSide);
  return {
    async call(name, args) {
      const r = (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        structuredContent?: unknown;
        content?: { type: string; text?: string }[];
      };
      const text = (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
      if (r.isError) throw new Error(`${name}: ${text.slice(0, 300)}`);
      if (r.structuredContent !== undefined) return r.structuredContent;
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}

/** One line per fact, for the model's prompt and the run's log. */
export function factsText(f: ChainFacts): string {
  const w = (f.window ?? {}) as Record<string, string | boolean | string[]>;
  const qor = (u: unknown) => (Number(u ?? 0) / 1e6).toFixed(2);
  const fusd = (u: string | null) => (u === null ? "unknown" : (Number(u) / 1e6).toFixed(6));
  return [
    `manager key: ${f.manager.registered ? "ML-DSA-87 registered" : "not registered"}, possession proven: ${f.manager.possessionProven}`,
    `agent EVM window: ${w.live ? "open" : "closed"}, ${w.remaining_txs ?? 0} of ${w.max_txs ?? 0} txs left, ${qor(w.remaining_value_uqor)} of ${qor(w.max_value_uqor)} QOR left, ${w.remaining_blocks ?? 0} blocks left, targets ${(w.allowed_targets as string[] | undefined)?.join(", ") ?? "none"}`,
    `building's fUSD: ${fusd(f.managerFusd)}, vault allowance: ${fusd(f.allowance)}`,
  ].join("\n");
}

/** Whether a transaction carries one hybrid ML-DSA-87 layer that verifies, read through MCP. */
export async function txSignature(mcp: McpTools, hash: string): Promise<string> {
  const t = (await mcp.call("get_pq_status", { target: hash })) as Record<string, unknown>;
  const s = (t.transaction_status ?? {}) as Record<string, unknown>;
  const v = (s.verification ?? {}) as Record<string, unknown>;
  return `${s.tier_description ?? s.tier ?? "unknown tier"} Layer verified: ${v.verified === true} (sign bytes ${v.sign_bytes_version ?? "?"}), signer ${s.signer ?? "?"}`;
}

export interface ChainFacts {
  manager: { registered: boolean; possessionProven: boolean | null };
  window: unknown;
  managerFusd: string | null;
  allowance: string | null;
}

const field = (o: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);

/** What the agent reads through MCP before it plans: the manager's key, its own window, the budget and allowance. */
export async function readFacts(
  mcp: McpTools,
  who: { manager: string; managerEvm: string; agent: string; fusd: string; vault: string },
): Promise<{ facts: ChainFacts; raw: Record<string, unknown> }> {
  const [mgr, agt, bal, allow] = await Promise.all([
    mcp.call("get_pq_status", { target: who.manager }),
    mcp.call("get_pq_status", { target: who.agent }),
    mcp.call("read_contract", { to: who.fusd, function: "balanceOf(address)", args: [who.managerEvm], returns: ["uint256"] }),
    mcp.call("read_contract", { to: who.fusd, function: "allowance(address,address)", args: [who.managerEvm, who.vault], returns: ["uint256"] }),
  ]);
  const decoded = (x: unknown) => {
    const d = field(x, "decoded") ?? field(x, "result", "decoded");
    const first = Array.isArray(d) ? d[0] : d;
    return first === undefined || first === null ? null : String(first);
  };
  const facts: ChainFacts = {
    manager: {
      registered: field(mgr, "address_status", "registered") === true,
      possessionProven: (field(mgr, "address_status", "possession_proven") ?? null) as boolean | null,
    },
    window: field(agt, "address_status", "evm_window") ?? null,
    managerFusd: decoded(bal),
    allowance: decoded(allow),
  };
  return { facts, raw: { manager: mgr, agent: agt, balance: bal, allowance: allow } };
}
