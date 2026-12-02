import { describe, expect, it } from "vitest";
import { Jobs, isRefusal } from "../jobs.js";

const limits = { perIpPerHour: 2, offsetPerDay: 3, attackPerDay: 1 };

describe("Jobs", () => {
  it("runs one job at a time", () => {
    const j = new Jobs(limits, () => Date.parse("2026-12-02T10:00:00Z"));
    const a = j.start("offset", "1.1.1.1");
    expect(isRefusal(a)).toBe(false);
    expect(j.start("offset", "2.2.2.2")).toEqual({ reason: "busy", retryAfterSeconds: 30 });
    if (!isRefusal(a)) j.finish(a, {});
    expect(isRefusal(j.start("offset", "2.2.2.2"))).toBe(false);
  });

  it("limits presses per IP per hour, then lets them through an hour later", () => {
    let t = Date.parse("2026-12-02T10:00:00Z");
    const j = new Jobs({ ...limits, offsetPerDay: 99 }, () => t);
    for (let i = 0; i < 2; i++) {
      const x = j.start("offset", "1.1.1.1");
      if (!isRefusal(x)) j.finish(x, {});
    }
    const r = j.start("offset", "1.1.1.1");
    expect(isRefusal(r) && r.reason).toBe("ip-hour");
    t += 3_600_001;
    expect(isRefusal(j.start("offset", "1.1.1.1"))).toBe(false);
  });

  it("limits each kind per UTC day and resets at midnight", () => {
    let t = Date.parse("2026-12-02T23:00:00Z");
    const j = new Jobs(limits, () => t);
    const a = j.start("attack", "1.1.1.1");
    if (!isRefusal(a)) j.finish(a, { error: "x" });
    const r = j.start("attack", "3.3.3.3");
    expect(isRefusal(r) && r.reason).toBe("day");
    expect(isRefusal(r) && r.retryAfterSeconds).toBe(3600);
    t = Date.parse("2026-12-03T00:00:01Z");
    expect(isRefusal(j.start("attack", "3.3.3.3"))).toBe(false);
    expect(j.usedToday()).toEqual({ offset: 0, attack: 1 });
  });
});

describe("scheduled runs", () => {
  it("ignore visitor limits but never run beside another job", () => {
    const j = new Jobs({ perIpPerHour: 0, offsetPerDay: 0, attackPerDay: 0 }, () => Date.parse("2026-12-02T10:00:00Z"));
    const a = j.startScheduled("offset");
    expect(a?.scheduled).toBe(true);
    expect(j.startScheduled("attack")).toBeNull();
    expect(j.start("attack", "1.1.1.1")).toEqual({ reason: "busy", retryAfterSeconds: 30 });
    j.finish(a!, {});
    expect(j.startScheduled("attack")).not.toBeNull();
    expect(j.usedToday()).toEqual({ offset: 0, attack: 0 });
  });
});
