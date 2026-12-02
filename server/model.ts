/**
 * The live model's allowance on the demo site: a switch, a per-visitor daily count and a site-wide daily count
 * (config/limits.json `model`). Pure bookkeeping, like jobs.ts. When the switch is off, the key is missing or the
 * allowance is used up, the site plays back the recorded answer instead.
 */
export interface ModelLimits {
  enabled: boolean;
  model: string;
  maxTokens: number;
  perIpPerDay: number;
  perDay: number;
  billMaxChars: number;
}

export type ModelOff = "off" | "no-key" | "day" | "ip-day";

export class ModelBudget {
  #day = "";
  #count = 0;
  #ips = new Map<string, number>();

  constructor(
    private limits: ModelLimits,
    private hasKey: boolean,
    private now: () => number = Date.now,
  ) {}

  #roll() {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    if (day !== this.#day) {
      this.#day = day;
      this.#count = 0;
      this.#ips.clear();
    }
  }

  /** Why a live answer cannot be had now for this visitor, or null. */
  why(ip: string): ModelOff | null {
    this.#roll();
    if (!this.limits.enabled) return "off";
    if (!this.hasKey) return "no-key";
    if (this.#count >= this.limits.perDay) return "day";
    if ((this.#ips.get(ip) ?? 0) >= this.limits.perIpPerDay) return "ip-day";
    return null;
  }

  /** Takes one live answer from the allowance; false when none is left. */
  take(ip: string): boolean {
    if (this.why(ip)) return false;
    this.#count += 1;
    this.#ips.set(ip, (this.#ips.get(ip) ?? 0) + 1);
    return true;
  }

  info(ip: string) {
    this.#roll();
    return {
      live: !this.why(ip),
      why: this.why(ip),
      model: this.limits.model,
      usedToday: this.#count,
      perDay: this.limits.perDay,
      perIpPerDay: this.limits.perIpPerDay,
      leftForYou: Math.max(0, this.limits.perIpPerDay - (this.#ips.get(ip) ?? 0)),
      billMaxChars: this.limits.billMaxChars,
    };
  }
}

/** A visitor's bill: plain text, trimmed, within the length cap; null when empty or too long. */
export function cleanBill(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  return t.length > 0 && t.length <= max ? t : null;
}
