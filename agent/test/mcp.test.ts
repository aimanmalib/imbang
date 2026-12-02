import { describe, expect, it } from "vitest";
import { factsText } from "../src/mcp.js";

describe("factsText", () => {
  it("turns the MCP reads into the lines the model sees", () => {
    const t = factsText({
      manager: { registered: true, possessionProven: true },
      window: { live: true, remaining_txs: "45", max_txs: "60", remaining_value_uqor: "6198083", max_value_uqor: "8000000", remaining_blocks: "9262", allowed_targets: ["0xaa", "0xbb"] },
      managerFusd: "74500000",
      allowance: "59800000",
    });
    expect(t.split("\n")).toEqual([
      "manager key: ML-DSA-87 registered, possession proven: true",
      "agent EVM window: open, 45 of 60 txs left, 6.20 of 8.00 QOR left, 9262 blocks left, targets 0xaa, 0xbb",
      "building's fUSD: 74.500000, vault allowance: 59.800000",
    ]);
  });
  it("says so when the window or the reads are missing", () => {
    const t = factsText({ manager: { registered: false, possessionProven: null }, window: null, managerFusd: null, allowance: null });
    expect(t).toContain("not registered");
    expect(t).toContain("agent EVM window: closed, 0 of 0 txs left");
    expect(t).toContain("building's fUSD: unknown");
  });
});
