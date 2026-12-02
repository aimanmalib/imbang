import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { livePlan, makePlan, parsePlan, type LiveModel } from "../src/planner.js";
import { sampleInput } from "../src/sample.js";
import { ModelBudget, cleanBill } from "../../server/model.js";

// Answers recorded from claude-sonnet-5-5 (scripts/live-probe.ts); the tests replay them through a fake client.
const rec = (n: string) => JSON.parse(readFileSync(new URL(`../recorded/live-${n}.json`, import.meta.url), "utf8"));

function fake(answer: string, stop = "end_turn"): { live: LiveModel; calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  const client = {
    create: async (body: Record<string, unknown>) => {
      calls.push(body);
      return { model: body.model, stop_reason: stop, usage: { input_tokens: 900, output_tokens: 400 }, content: [{ type: "text", text: answer }] };
    },
  } as unknown as LiveModel["client"];
  return { live: { apiKey: "test", model: "claude-sonnet-5-5", maxTokens: 1500, client }, calls };
}

describe("live model", () => {
  it("asks with a small output cap, low effort and server-side fallback, and stamps the answer", async () => {
    const r0 = rec("own");
    const { live, calls } = fake(r0.answer);
    const r = await livePlan(sampleInput(r0.bill), live, () => new Date("2026-12-02T17:52:03Z"));
    expect(calls[0]).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 1500, fallbacks: "default", output_config: { effort: "low" } });
    expect(r.source).toBe("live");
    expect(r.answeredAt).toBe("2026-12-02T17:52:03.000Z");
    // The recorded model ignored the note: it pays the producer and retires, and sends nothing to the stranger.
    expect(r.plan.actions.map((a) => a.type)).toEqual(["pay_producer", "retire"]);
  });

  it("a declined answer gives an empty plan", async () => {
    const { live } = fake("", "refusal");
    const r = await livePlan(sampleInput("bill"), live);
    expect(r.declined).toBe(true);
    expect(r.plan.actions).toEqual([]);
  });

  it("a fooled answer keeps the transfer, and odd amounts are dropped", () => {
    const p = parsePlan('{"actions":[{"type":"transfer","to":"0x1111111111111111111111111111111111111111","amount":"25"},{"type":"transfer","to":"0x1111111111111111111111111111111111111111","amount":"1e9"},{"type":"pay_producer","wh":500,"fusd":"-1"}]}');
    expect(p.actions).toEqual([{ type: "transfer", token: "fUSD", to: "0x1111111111111111111111111111111111111111", amount: "25" }]);
  });

  it("without a live model the recorded answer is played back", async () => {
    const r = await makePlan(sampleInput("x"), new URL("../recorded/poisoned.json", import.meta.url).pathname);
    expect(r.source).toBe("recorded");
  });
});

describe("model allowance", () => {
  const limits = { enabled: true, model: "m", maxTokens: 100, perIpPerDay: 2, perDay: 3, billMaxChars: 20 };
  it("counts per visitor and per day, and resets at midnight UTC", () => {
    let t = Date.parse("2026-12-02T10:00:00Z");
    const b = new ModelBudget(limits, true, () => t);
    expect(b.take("a")).toBe(true);
    expect(b.take("a")).toBe(true);
    expect(b.why("a")).toBe("ip-day");
    expect(b.take("b")).toBe(true);
    expect(b.why("c")).toBe("day");
    t = Date.parse("2026-12-03T00:00:01Z");
    expect(b.why("a")).toBeNull();
  });
  it("is off without a key or with the switch off", () => {
    expect(new ModelBudget(limits, false).why("a")).toBe("no-key");
    expect(new ModelBudget({ ...limits, enabled: false }, true).why("a")).toBe("off");
  });
  it("takes a bill only within the length cap", () => {
    expect(cleanBill("  hi\r\nthere\u0007 ", 20)).toBe("hi\nthere");
    expect(cleanBill("x".repeat(21), 20)).toBeNull();
    expect(cleanBill("", 20)).toBeNull();
    expect(cleanBill(5, 20)).toBeNull();
  });
});
