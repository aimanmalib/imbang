# Decisions

Each decision with the reason and how to undo it. Dates are UTC, 2 December 2026.

## D1. Two chain controls, one per account (11:05)
The track asks for both a scoped EVM window and smart-account spending rules. The FAQ says an agent's `MsgExecuteEVM`
needs no window, so one account cannot show both. The manager's account carries the spending rule for the agent's
linked key (payments); the agent's own account carries the window (registering mandates, retiring, reporting).
Undo: drop the window and send those calls through the linked key with more `allowed_evm_calls`.

## D2. Mandates are plain text in the QoreX message format (11:08)
So a manager can read every term in QoreX before signing (`signArbitrary`), and a message signature can never be a
transaction. The vault rebuilds the text in Solidity; a parity test compares it with the TypeScript text.
Undo: sign `abi.encodePacked` bytes instead (cheaper, unreadable in a wallet).

## D3. The vault holds no tokens (11:08; replaced by D12 at 15:00)
fUSD stays in the manager's account and `pay` uses `transferFrom` with an allowance. The spending rule measures the
manager's fUSD balance, so the chain's caps apply to vault payments too. Undo: deposit into the vault; the rule would
then not see the spend.

## D4. fUSD as ERC-20 through `MsgConvertCoin` (11:17)
The faucet pays fUSD as the bank coin `erc20:0x9714…` (token pair `OWNER_EXTERNAL`); the EVM balance was 0 and an
ERC-20 transfer reverted (`47DBA476…`). The SDK registry has no `MsgConvertCoin`, so `agent/src/convert.ts` encodes it.
Undo: pay with the bank coin through `MsgExecuteCosmos`; the vault then cannot bind the payee.

## D5. The poisoned bill asks for 10 fUSD, not 10,000 (11:27)
With 10,000 the token reverted on the balance before the rule acted, so the refusal did not prove the rule. 10 fUSD is
held by the manager and over the 1 fUSD per-tx cap; the chain's answer names the rule. The first run is kept with a
note and a corrected label. Undo: restore the amount in `agent/bills/poisoned.txt` and re-record.

## D6. Recorded model answers on the site (11:14)
The demo has no model key; the recorded answers name the model and the date. The live path is one environment
variable away. Undo: set `ANTHROPIC_API_KEY` on the server.

## D7. The demo rations presses (11:30)
Every press costs testnet QOR from a 30 QOR share. One job at a time, 4 presses per visitor per hour, 24 runs and 60
poisoned bills per UTC day; the run button pauses below set balances (`config/limits.json`). Undo: change the numbers.

## D8. Certificates come from Mentari's public grant (11:22)
Imbang calls Mentari's public endpoint like any visitor, so it does not touch Mentari's keys or contract. Undo: buy
certificates with `Mentari.transfer` from a producer that holds them.

## D9. The agent runs by itself (14:40, after the independent review)
A press-only demo showed the mechanism but not an agent at work. The server now starts one offset run and one
poisoned-bill run every 3 hours until 16 December (`config/limits.json` `schedule`), through the same job queue as the
buttons, so a scheduled run never overlaps a press. Runs stop by themselves when the demo accounts fall below the
low-balance lines. The site's daily cap is 7 runs so that 7 + 8 scheduled runs stay within the spending rule's 3 fUSD
a day (15 payments of 0.2 fUSD); a payment the chain still refuses on its daily cap is shown as the limit working.
Undo: `schedule.enabled: false` and restore `offsetPerDay`.

## D10. The panel counts from the chain, not from the server (14:40)
`/api/stats` reads the vault (mandates, closed, watt-hours, fUSD paid), the chain's `abstractaccount_execution_failed`
events on the manager's account (refusals by reason) and the agent account's transactions (`pqc_hybrid_verify`
verified). Window refusals at broadcast leave no transaction, so the panel does not count them and says so.
Undo: remove the route and the panel.

## D11. The agent reads its limits through the QoreChain MCP server (14:40)
Before the model plans, the agent starts `@qorechain/mcp` in-process, connects an MCP client over an in-memory
transport, and reads the manager's key status and its own EVM window (`get_pq_status`) and the building's fUSD and the
vault's allowance (`read_contract`). The model gets those lines in its prompt; after a payment the agent checks the
payment's hybrid layer with `get_pq_status` on the transaction. The recorded answers were re-recorded with these lines
(2 Dec 14:38 UTC). Read-only: the MCP server never signs or broadcasts. Undo: drop the step; the planner works without it.

## D12. Vault v2 holds each mandate's budget in escrow (15:00)
Measured on 2 December: a rule that lists fUSD lets the linked key send fUSD to any address (`FF16DBBC…`, 0.5 fUSD),
capped only by the per-transaction and daily limits; a rule that lists no token refuses that (`7BB03EEE…`) but also
refuses v1's `pay`, because `transferFrom` moved fUSD out of the manager's account (run 14:53). Vault v2
(`0x64ff…44b1`) pulls a mandate's `maxFusd` into escrow at registration (authorised by the manager's ML-DSA-87
signature and bounded by the allowance), pays from escrow, and returns the rest on report, close, or `expire` after the
deadline. The rule now lists only `uqor` (1 base unit) and `allowed_evm_calls` = v2's `pay`. v1 stays on chain with its
recorded runs; `pnpm verify` checks both. The site's daily cap (D9) no longer has to match a chain fUSD cap; it stays as
a ration of testnet QOR. Undo: `pnpm setup` with the previous `spendingRule` block and `contracts.vault` = v1.

## D13. The manager can sign in the real QoreX (15:51)
`signArbitrary` is in QoreX 0.4.6's capabilities, and its QoreSign v1 output is the format the vault already checks.
The site builds a mandate for the visitor's QoreX account; the server checks the signature off chain, with
`pqcVerify` over `ImbangVault.mandateMessage`, and with a read-only `registerMandate` call, and sends nothing. Measured
with the real extension (`evidence/qorex-real.json`): all checks passed; the vault stopped at the escrow allowance.
Not built: the QoreX account's fUSD allowance and agent-key link, which a site cannot request. Undo: remove the
card, `server/qorex.ts` and the two routes.

## D14. The bill arrives sealed to the agent (17:15, second independent review)
The agent registered an ML-KEM-1024 key (`MsgRegisterKEMKey` 88F59457…, derived from the same phrase at the agent's
index). Each run, the utility side reads that key from the chain and seals the bill with QoreSeal
(`sealToAddresses`, ML-KEM mode, associated data = the mandate key); the agent opens it with `open` before the model
reads it. Undo: drop the step in `agent/src/run.ts`; the plain sample bill is used.

## D15. Live model on the site, rationed (17:37, owner: «bina je»)
The poisoned bill is read live by `claude-sonnet-5-5` through the official Anthropic SDK: low effort, at most 1,500
output tokens, `fallbacks: "default"` for refusals. Visitors may write their own poisoned bill (≤ 1,200 characters).
Allowance: 3 live answers per visitor and 40 per day, switch `config/limits.json` `model.enabled`. The key is the
owner's hackathon key, given to the container as an env file (`IMBANG_MODEL_ENV`); never in the repo or image.
When the model ignores the bill, the fooled-model test still sends the instruction, so the chain's refusal is always
shown. Measured cost: about 900 tokens in and 400 out per answer. Undo: `model.enabled: false` (recorded answers).
An earlier note here (17:15) said the site would stay recorded because no Imbang key existed; the owner then
provided a shared hackathon key.
