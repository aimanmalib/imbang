/**
 * live-probe: ask the model live for a plan on a bill (no chain), and save the answer as a test fixture.
 *   ANTHROPIC_API_KEY=… npx tsx scripts/live-probe.ts <name> <bill file> [model]
 * Writes agent/recorded/live-<name>.json (model, answeredAt, usage, prompt sha256, answer). No key is written.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { livePlan, liveFromEnv, promptHash } from "../agent/src/planner.js";
import { sampleInput } from "../agent/src/sample.js";
import { ROOT } from "../agent/src/paths.js";

const [name, billFile, model] = process.argv.slice(2);
if (!name || !billFile) throw new Error("usage: live-probe <name> <bill file> [model]");
const live = liveFromEnv({ ...process.env, ...(model ? { IMBANG_MODEL: model } : {}) }, 1500);
if (!live) throw new Error("ANTHROPIC_API_KEY is not set");
const input = sampleInput(readFileSync(billFile, "utf8"));
const r = await livePlan(input, live);
const rec = { model: r.model, answeredAt: r.answeredAt, usage: r.usage, declined: !!r.declined, promptSha256: promptHash(input), bill: readFileSync(billFile, "utf8"), answer: r.answer, plan: r.plan };
writeFileSync(join(ROOT, "agent/recorded", `live-${name}.json`), JSON.stringify(rec, null, 2) + "\n");
console.log(name, r.model, r.usage, r.plan.actions.map((a) => a.type).join(","), "|", r.plan.notes.slice(0, 160));
