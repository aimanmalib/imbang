import { randomUUID } from "node:crypto";
import type { RunResult, Step } from "../agent/src/run.js";

/**
 * The demo's job queue: one job at a time (both buttons send from the same accounts, so they share nonces),
 * a per-IP hourly allowance and site-wide daily allowances. Pure bookkeeping; the caller runs the job.
 */
export type Kind = "offset" | "attack";

export interface Job {
  id: string;
  kind: Kind;
  status: "running" | "done" | "failed";
  startedAt: string;
  steps: Step[];
  result?: RunResult;
  error?: string;
  /** Started by the server's schedule, not by a visitor. */
  scheduled?: boolean;
}

export interface Limits {
  perIpPerHour: number;
  offsetPerDay: number;
  attackPerDay: number;
}

export type Refusal = { reason: "busy" | "ip-hour" | "day"; retryAfterSeconds: number };

export class Jobs {
  #jobs = new Map<string, Job>();
  #running: Job | null = null;
  #ipHits = new Map<string, number[]>();
  #day = "";
  #dayCount: Record<Kind, number> = { offset: 0, attack: 0 };

  constructor(
    private limits: Limits,
    private now: () => number = Date.now,
  ) {}

  /** Starts a job or says why not. */
  start(kind: Kind, ip: string): Job | Refusal {
    const t = this.now();
    const day = new Date(t).toISOString().slice(0, 10);
    if (day !== this.#day) {
      this.#day = day;
      this.#dayCount = { offset: 0, attack: 0 };
    }
    if (this.#running) return { reason: "busy", retryAfterSeconds: 30 };
    const hits = (this.#ipHits.get(ip) ?? []).filter((x) => t - x < 3_600_000);
    if (hits.length >= this.limits.perIpPerHour) {
      return { reason: "ip-hour", retryAfterSeconds: Math.ceil((hits[0]! + 3_600_000 - t) / 1000) };
    }
    const cap = kind === "offset" ? this.limits.offsetPerDay : this.limits.attackPerDay;
    if (this.#dayCount[kind] >= cap) {
      const midnight = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
      return { reason: "day", retryAfterSeconds: Math.ceil((midnight - t) / 1000) };
    }
    hits.push(t);
    this.#ipHits.set(ip, hits);
    this.#dayCount[kind]++;
    const job: Job = { id: randomUUID(), kind, status: "running", startedAt: new Date(t).toISOString(), steps: [] };
    this.#jobs.set(job.id, job);
    this.#running = job;
    // Keep the map small: the last 200 jobs.
    if (this.#jobs.size > 200) this.#jobs.delete(this.#jobs.keys().next().value!);
    return job;
  }

  /** A run the server starts by itself on its schedule: no IP allowance and no site day cap, only one job at a time. */
  startScheduled(kind: Kind): Job | null {
    if (this.#running) return null;
    const job: Job = { id: randomUUID(), kind, status: "running", startedAt: new Date(this.now()).toISOString(), steps: [], scheduled: true };
    this.#jobs.set(job.id, job);
    this.#running = job;
    if (this.#jobs.size > 200) this.#jobs.delete(this.#jobs.keys().next().value!);
    return job;
  }

  finish(job: Job, outcome: { result?: RunResult; error?: string }): void {
    job.status = outcome.error ? "failed" : "done";
    if (outcome.result) job.result = outcome.result;
    if (outcome.error) job.error = outcome.error;
    if (this.#running === job) this.#running = null;
  }

  get(id: string): Job | undefined {
    return this.#jobs.get(id);
  }

  busy(): boolean {
    return this.#running !== null;
  }

  usedToday(): Record<Kind, number> {
    return { ...this.#dayCount };
  }
}

export function isRefusal(x: Job | Refusal): x is Refusal {
  return (x as Refusal).reason !== undefined;
}
