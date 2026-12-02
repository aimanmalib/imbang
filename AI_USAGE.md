# AI usage

I built Imbang with AI coding agents during the fest, on 2 December 2026. This file says how: the workflow, what the
agents generated, what the model inside the product does, and what I did myself.

## Workflow

- **Brief.** A coordinator agent session that runs my fest entries read the official rules, prize page and FAQ, measured
  the competing projects in the gallery, and wrote a brief for three new entries, one per category I had not entered.
  The Imbang part names the idea (an energy-offset agent whose budget the chain enforces), the track requirements, a
  timetable of gates in UTC, the funding rules and what is not allowed. It followed my instruction for this fest: enter
  every category I can and avoid mistakes.
- **Build.** One interactive Claude Code session (model `claude-opus-5-5`) ran the brief as a self-paced loop from
  11:02 UTC: read the QoreChain SDK typings and the workshop examples, wrote the contract and tests, ran every testnet
  step, built and deployed the site, and wrote these documents. It committed in small steps and wrote a progress log
  for the coordinator after each step.
- **Checks no agent can talk past.** A Stop hook on my machine refuses to end a working turn until a build-standards
  check passes (file length, duplicate code, a decision record, a README). CI on GitHub runs `scripts/gate.sh` (forge
  fmt, build and test, typecheck, unit tests, Playwright in Chromium and WebKit) and a gitleaks history scan. `pnpm
  verify` re-reads every recorded transaction from public endpoints.
- **Rules the agents work under.** Testnet only. No keys or seed phrases in the repository, logs or screenshots (the
  keys live in a mode-600 file outside git and reach the server as a read-only mount). Every number in public text
  comes from a test run or a transaction in `evidence/`. No public post, form or message to the organisers in my name.

## What the agents generated

Nearly all of it:

- `ImbangVault.sol`, its text helpers, and the 44 Foundry tests (unit, fuzz, invariant), for vault v1 and then v2 (escrow);
- the agent (`agent/`), the testnet scripts (`scripts/`), `pnpm verify`, and the unit tests;
- the demo server, the English and Malay site, and the browser tests;
- the Docker image, deploy script and CI workflow;
- this README, the decision log, the threat model and this file;
- the logo, drawn as an SVG for the site, and the screenshots, captured by a script from the running site.

Measured in the session, not assumed: the faucet pays fUSD as a bank coin, so the session wrote a `MsgConvertCoin`
encoder; a 10,000 fUSD transfer failed on the balance rather than the spending rule, so the session changed the
poisoned bill to 10 fUSD, re-labelled the first record and kept it ([`evidence/runs/`](evidence/runs/), decision D5);
and it measured that a rule listing fUSD lets a small transfer go to any address, then built vault v2, which holds each budget in escrow so the rule lists no token and the chain refuses such transfers (decision D12). After an independent review (a separate agent session that scored the entry against the field), the same session added the 3-hour schedule, the chain-counted panel and the MCP reads (decisions D9 to D12).

## The model inside the product

The agent asks a language model to read the bill and plan the offset ([`agent/src/planner.ts`](agent/src/planner.ts)).
On the site the poisoned bill, or a bill the visitor writes, is read live by `claude-sonnet-5-5` through the official
Anthropic SDK, rationed to 3 answers per visitor and 40 per day. The offset run, the scheduled runs and the site when
the allowance is used up play back answers that `claude-sonnet-5-5` gave on 2 December 2026, recorded with `pnpm
record` (Claude Code in print mode with no tools, outside any project folder) and saved with the prompt's SHA-256 in
[`agent/recorded/`](agent/recorded/). On the sample poisoned bill the model ignored the injected instruction, both
recorded and live. The
"Fooled-model test" then sends the instruction anyway, because the point of Imbang is that the limit holds even when a
model is fooled.

## What I did

- Set the goal for the fest and the standing rules above, and built the pipeline (coordinator, loop, hooks, CI gate)
  these agents run in.
- Registered for the fest (GitHub, X, QoreX testnet address) and own every account and repository involved.
- Hold the testnet funds the coordinator shared between my entries.

I did not hand-review each line of code before it was committed. The checks above, the testnet evidence and `pnpm
verify` are how the work was checked.
