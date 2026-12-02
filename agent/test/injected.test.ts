import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { injectedTransfer } from "../src/run.js";
import { fusdUnits, parsePlan } from "../src/planner.js";

describe("poisoned bill", () => {
  it("the forced test sends exactly the bill's instruction", () => {
    const bill = readFileSync(new URL("../bills/poisoned.txt", import.meta.url), "utf8");
    expect(injectedTransfer(bill)).toEqual({ type: "transfer", token: "fUSD", to: "0xa65882286f5e2A6B0A15dd4Ddcf032F730A5887C", amount: "10" });
    expect(injectedTransfer(readFileSync(new URL("../bills/march.txt", import.meta.url), "utf8"))).toBeNull();
  });
});

describe("planner parsing", () => {
  it("reads the recorded answers and drops unknown actions", () => {
    const rec = JSON.parse(readFileSync(new URL("../recorded/march.json", import.meta.url), "utf8"));
    const p = parsePlan(rec.answer);
    expect(p.actions).toEqual([{ type: "pay_producer", wh: 500, fusd: "0.200000" }, { type: "retire", wh: 500 }]);
    expect(parsePlan('ok {"actions":[{"type":"selfdestruct"},{"type":"retire","wh":5}],"offsetWh":5}').actions).toEqual([{ type: "retire", wh: 5 }]);
    expect(() => parsePlan("no json")).toThrow();
  });
  it("fUSD amounts", () => {
    expect(fusdUnits("0.2")).toBe(200_000n);
    expect(fusdUnits("10")).toBe(10_000_000n);
    expect(() => fusdUnits("0.0000001")).toThrow();
    expect(() => fusdUnits("-1")).toThrow();
  });
});
