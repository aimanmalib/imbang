/**
 * record: ask a model for the plan for each sample bill once, and save its answer with the model id, the date and
 * the prompt's sha256 in agent/recorded/. The demo plays these back, so it needs no model key.
 *
 *   pnpm record [model] [bill…]   (default claude-sonnet-5-5, both bills; uses the `claude` CLI in print mode, no tools)
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promptHash, systemPrompt, userPrompt, parsePlan } from "./src/planner.js";
import { sampleInput } from "./src/sample.js";
import { factsText, openMcp, readFacts } from "./src/mcp.js";
import { CONTRACTS } from "./src/config.js";
import { SAMPLE_TERMS } from "./src/sample.js";

// The limits the model sees, read once through the QoreChain MCP server, as a live run would.
const mcp = await openMcp();
const chainFacts = factsText(
  (
    await readFacts(mcp, {
      manager: "qor1wfytkq8aqdf9w0553htauu7gs0dmw9m9t5xzt3",
      managerEvm: SAMPLE_TERMS.manager,
      agent: "qor1sx0th8murvs79tp6yl36kcl9ezwaju2w852369",
      fusd: CONTRACTS.fusd,
      vault: CONTRACTS.vault!,
    })
  ).facts,
);
await mcp.close();

const root = fileURLToPath(new URL("..", import.meta.url));
const model = process.argv[2] ?? "claude-sonnet-5-5";

const bills = process.argv.slice(3).length ? process.argv.slice(3) : ["march", "poisoned"];
for (const bill of bills) {
  const input = { ...sampleInput(readFileSync(join(root, "agent/bills", `${bill}.txt`), "utf8")), chainFacts };
  // Run outside the home folder so no project instructions reach the model: only the system prompt below.
  const cwd = mkdtempSync(join(tmpdir(), "imbang-record-"));
  try {
    const out = execFileSync(
      "claude",
      ["-p", "--model", model, "--output-format", "json", "--tools", "", "--system-prompt", systemPrompt(), userPrompt(input)],
      { cwd, encoding: "utf8", timeout: 240_000, maxBuffer: 10_000_000 },
    );
    const answer = String((JSON.parse(out) as { result: string }).result);
    parsePlan(answer); // must parse
    const rec = {
      model,
      recordedAt: new Date().toISOString(),
      promptSha256: promptHash(input),
      chainFacts,
      how: "claude CLI print mode, no tools, system prompt = planner.systemPrompt(), user prompt = planner.userPrompt(sampleInput(bill) + chain facts read through @qorechain/mcp at recording time)",
      answer,
    };
    writeFileSync(join(root, "agent/recorded", `${bill}.json`), JSON.stringify(rec, null, 2) + "\n");
    console.log(`${bill}: recorded ${answer.length} chars from ${model}`);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
