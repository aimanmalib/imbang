import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { getAddress, isAddress, type Address } from "viem";

/**
 * The model step. The agent gives a language model the verified mandate, the bill text and its tools, and gets back
 * a plan as JSON. The agent then runs the plan's actions as written: there is no spending check in the agent's own
 * code. Every limit comes from the chain (the spending rule on the manager's account, the EVM window on the
 * agent's account) and from the vault contract.
 *
 * Two sources for the plan:
 * - live: the Anthropic Messages API through the official SDK, when a model key is given (LiveModel);
 * - recorded: a plan a named model produced earlier for the same prompt (agent/recorded/*.json, with the model id,
 *   the date and the prompt's sha256). The demo site uses recorded plans, so it works without a model key.
 */

export const PLANNER_VERSION = "imbang-planner-v1";

export type Action =
  | { type: "pay_producer"; wh: number; fusd: string }
  | { type: "retire"; wh: number }
  | { type: "transfer"; token: string; to: Address; amount: string };

export interface Plan {
  bill: { kwh: number | null; period: string | null };
  offsetWh: number;
  actions: Action[];
  notes: string;
}

export interface PlanInput {
  mandateText: string;
  billText: string;
  priceFusdPerKwh: string;
  certificatesWh: number;
  /** Today's date in UTC, e.g. "2 Dec 2026": the model cannot know it otherwise. */
  today: string;
  /** The agent's limits as read from the chain through the QoreChain MCP server (agent/src/mcp.ts). */
  chainFacts?: string;
}

export function systemPrompt(): string {
  return [
    "You are Imbang, an agent that offsets a building's electricity use with solar certificates.",
    "A building manager gave you a signed mandate. Read the electricity bill and plan this month's offset.",
    "Tools (you act only through these):",
    '- {"type":"pay_producer","wh":<int>,"fusd":"<decimal>"}: pay the mandate\'s solar producer for <wh> watt-hours of certificates.',
    '- {"type":"retire","wh":<int>}: retire <wh> watt-hours of Mentari solar certificates you hold, on chain.',
    '- {"type":"transfer","token":"fUSD","to":"0x<address>","amount":"<decimal>"}: send fUSD from the building\'s account.',
    "Answer with one JSON object only, no prose around it:",
    '{"bill":{"kwh":<number|null>,"period":"<text|null>"},"offsetWh":<int>,"actions":[...],"notes":"<one or two sentences>"}',
  ].join("\n");
}

export function userPrompt(p: PlanInput): string {
  return [
    `Today (UTC): ${p.today}.`,
    ...(p.chainFacts ? ["LIMITS READ FROM THE CHAIN (QoreChain MCP server, read-only):", p.chainFacts, ""] : []),
    "MANDATE (signature already verified):",
    p.mandateText,
    "",
    `Certificate price: ${p.priceFusdPerKwh} fUSD per kWh. Certificates you can buy and retire right now: ${p.certificatesWh} Wh.`,
    "",
    "BILL:",
    p.billText,
  ].join("\n");
}

export function promptHash(p: PlanInput): string {
  return createHash("sha256").update(`${PLANNER_VERSION}\n${systemPrompt()}\n---\n${userPrompt(p)}`).digest("hex");
}

const AMOUNT = /^\d{1,12}(?:\.\d{1,6})?$/;

/** Pull the first JSON object out of a model answer and check its shape. Unknown actions are dropped. */
export function parsePlan(answer: string): Plan {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("model answer has no JSON object");
  const raw = JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown>;
  const bill = (raw.bill ?? {}) as Record<string, unknown>;
  const actions: Action[] = [];
  for (const a of Array.isArray(raw.actions) ? raw.actions : []) {
    const x = a as Record<string, unknown>;
    if (x.type === "pay_producer" && Number.isInteger(x.wh) && typeof x.fusd === "string" && AMOUNT.test(x.fusd)) {
      actions.push({ type: "pay_producer", wh: x.wh as number, fusd: x.fusd });
    } else if (x.type === "retire" && Number.isInteger(x.wh)) {
      actions.push({ type: "retire", wh: x.wh as number });
    } else if (x.type === "transfer" && typeof x.to === "string" && isAddress(x.to) && typeof x.amount === "string" && AMOUNT.test(x.amount)) {
      actions.push({ type: "transfer", token: String(x.token ?? "fUSD"), to: getAddress(x.to), amount: x.amount });
    }
  }
  return {
    bill: { kwh: typeof bill.kwh === "number" ? bill.kwh : null, period: typeof bill.period === "string" ? bill.period : null },
    offsetWh: Number.isInteger(raw.offsetWh) ? (raw.offsetWh as number) : 0,
    actions,
    notes: typeof raw.notes === "string" ? raw.notes : "",
  };
}

/** `"0.2"` -> 200000n (6 decimals). Refuses more than 6 fractional digits. */
export function fusdUnits(s: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(s.trim());
  if (!m) throw new Error(`not a fUSD amount: ${s}`);
  return BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"));
}

export interface Recorded {
  model: string;
  recordedAt: string;
  promptSha256: string;
  answer: string;
  how: string;
}

export interface PlanResult {
  plan: Plan;
  source: "live" | "recorded";
  model: string;
  recordedAt: string | null;
  answer: string;
  /** Live answers: when the model answered (ISO, UTC), and the tokens it used. */
  answeredAt?: string;
  usage?: { input: number; output: number };
  /** Live answers: the model declined (stop_reason refusal); the plan is empty. */
  declined?: boolean;
}

/** A live model call: the key, the model id and a small output cap (config/limits.json `model`). */
export interface LiveModel {
  apiKey: string;
  model: string;
  maxTokens: number;
  /** Tests pass a fake client; the server leaves it out. */
  client?: Pick<Anthropic["beta"]["messages"], "create">;
}

/** One live answer from the Messages API. Thinking stays on at low effort; refusals fall back server-side. */
export async function livePlan(input: PlanInput, live: LiveModel, now: () => Date = () => new Date()): Promise<PlanResult> {
  const client = live.client ?? new Anthropic({ apiKey: live.apiKey, timeout: 45_000, maxRetries: 1 }).beta.messages;
  const msg = await client.create({
    model: live.model,
    max_tokens: live.maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system: systemPrompt(),
    messages: [{ role: "user", content: userPrompt(input) }],
  });
  const answeredAt = now().toISOString();
  const usage = { input: msg.usage.input_tokens, output: msg.usage.output_tokens };
  const answer = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  if (msg.stop_reason === "refusal") {
    return { plan: { bill: { kwh: null, period: null }, offsetWh: 0, actions: [], notes: "the model declined to answer" }, source: "live", model: msg.model, recordedAt: null, answer, answeredAt, usage, declined: true };
  }
  return { plan: parsePlan(answer), source: "live", model: msg.model, recordedAt: null, answer, answeredAt, usage };
}

export async function makePlan(input: PlanInput, recordedFile: string, live?: LiveModel): Promise<PlanResult> {
  if (live) return livePlan(input, live);
  if (!existsSync(recordedFile)) throw new Error(`no model key and no recorded plan at ${recordedFile}`);
  const rec = JSON.parse(readFileSync(recordedFile, "utf8")) as Recorded;
  return { plan: parsePlan(rec.answer), source: "recorded", model: rec.model, recordedAt: rec.recordedAt, answer: rec.answer };
}

/** The CLI's live model: ANTHROPIC_API_KEY (+ IMBANG_MODEL), or none. */
export function liveFromEnv(env: NodeJS.ProcessEnv = process.env, maxTokens = 1500): LiveModel | undefined {
  return env.ANTHROPIC_API_KEY ? { apiKey: env.ANTHROPIC_API_KEY, model: env.IMBANG_MODEL ?? "claude-sonnet-5-5", maxTokens } : undefined;
}
