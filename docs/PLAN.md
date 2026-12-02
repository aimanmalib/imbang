# Imbang — build plan

Build Before Q-Day, category **Post-Quantum AI Agents**. Written 2 Dec 2026 11:05 UTC. Deadline 2 Dec 23:59 UTC.

Tagline: *An AI agent that offsets a building's electricity with solar certificates. The chain, not the model, caps what it can spend.*

## Track requirements (official wording) and where each one is met

| Requirement | Where | Proof |
|---|---|---|
| "Scoped EVM window" | the agent's own account opens `MsgOpenEVMWindow` with `allowed_targets` = [Mentari, ImbangVault] | open-window tx; a poisoned call to the fUSD token refused at broadcast |
| "transaction, value, duration and target limits" | that window: `max_txs`, `max_value` = 0, `blocks`, `allowed_targets` | window read back from `/qorechain/...`; a call over `max_txs` refused |
| "smart-account spending rules" | the manager links the agent's ed25519 key to its account with one spending rule: fUSD per-tx and daily caps = the mandate's P, allowed EVM call = `ImbangVault.pay` only, expiry = the mandate's deadline | link tx; the 10,000 fUSD poisoned payment refused by the chain (`abstractaccount` spending limit) |
| "authenticated messaging" | mandate = ML-DSA-87 message signed by the manager in the QoreX `signArbitrary` format; the agent verifies it off chain and `ImbangVault.registerMandate` verifies it again with `pqcVerify`; the agent's report is signed with its ML-DSA-87 key and verified on chain the same way | mandate + report txs |
| FAQ: the agent must act on chain | every payment, retirement and report is a testnet transaction | tx table in README |

## Rubric map

- Works as described (25): live site, judge presses buttons without a wallet; `pnpm verify` re-reads every recorded tx.
- QoreChain tech (25): abstract-account linked key + spending rule (MsgExecuteEVM), scoped EVM window, `pqcVerify` + `pqcKeyStatus`, Mentari `retire` (cross-VM receipt), `@qorechain/sdk`, `@qorechain/qoresign`.
- Post-quantum (20): every authority message is ML-DSA-87; mandate + report checked in Solidity; accounts hybrid-signed; no classical-only path to spend.
- Originality (15): energy-offset agent; prompt-injection bill vs chain caps.
- Clarity (15): README EN + BM site, decisions with undo, AI_USAGE.md.

## Pieces

1. `contracts/` — `ImbangVault.sol`: `registerMandate` (pqcVerify manager signature), `pay` (msg.sender = manager via linked key; payee + caps + deadline from the mandate), `report` (pqcVerify agent signature). Foundry unit + fuzz + invariant (paid ≤ cap, no pay after deadline, no double report).
2. `agent/` — mandate format, bill reader, offset planner (LLM step pluggable; recorded output with model id + date when no key), chain actions.
3. `server/` + `web/` — demo site EN + BM, buttons send real testnet txs from server-held demo keys (rate limited), Playwright Chromium + WebKit iPhone 13.
4. Deploy `imbang.sasateguh.com` (Mentari's deploy pattern).

## Reused with credit

- Mentari `Pqc.sol` and accounts code (own fest project, Apache-2.0).
- Workshop 2 bill-paying agent (`qorechain/build-before-qday`, Apache-2.0): link + execute flow.

## Fallbacks (decided before building)

- If `MsgExecuteEVM` through the linked key cannot call the vault: the agent pays with a plain fUSD transfer bounded by the spending rule; the vault keeps the signed mandate and report.
- If Mentari's public grant endpoint is unavailable: retire skipped, documented in Limits.
