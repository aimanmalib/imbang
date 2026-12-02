# Threat model

What Imbang protects: the building's fUSD. Who could take it: whoever controls the agent (a bug, a stolen server, a
prompt injection in a bill) or anyone who forges a mandate or a report. Testnet only.

| # | Threat | What stops it | Evidence |
|---|---|---|---|
| T1 | A bill tells the model to pay someone else | The agent key's rule lists no token and one call, `ImbangVault.pay`; `pay` sends escrowed fUSD only to the mandate's producer. | v2: `7A5BAC2B…` refused "not permitted for this action"; v1: `A2252B53…` refused "spending limit exceeded" |
| T2 | The agent's own account pays someone else | Its EVM window lists only the vault and Mentari; any other recipient is refused at broadcast | the poisoned runs: "the window does not list 0x9714… as an allowed recipient" |
| T3 | A small direct fUSD transfer by the agent key to any address | Closed in v2: the rule lists no token, so the chain refuses it; the budget is in the vault's escrow, not in the manager's account. (v1 let it through within 1 fUSD per tx, 3 per day.) | v1 `FF16DBBC…` accepted 0.5 fUSD; rule without the token `7BB03EEE…` refused; v2 `7A5BAC2B…` refused |
| T4 | A forged or altered mandate (bigger budget, other payee) | `registerMandate` rebuilds the text from typed fields and checks the manager's ML-DSA-87 signature with `pqcVerify`, using the key from `pqcKeyStatus` (registered, possession-proven) | Foundry: `test_registerRefusesChangedTerms`, `testFuzz_anyChangedTermIsRefused` |
| T5 | A mandate signature replayed on another vault, chain or mandate | The vault address, EVM chain id, Cosmos chain name (QoreX prefix) and mandate id are in the signed text; `(manager, id)` can register once | `test_signatureForAnotherVaultIsRefused`, `test_registerRefusesReplay` |
| T6 | A false report (no retirement, someone else's, wrong amount, reused) | `report` needs the agent's ML-DSA-87 signature and a Mentari retirement held by the agent, no older than the mandate, of exactly the paid Wh, not used by another mandate | `test_reportRefuses*`, `invariant_closedMeansClosed` |
| T7 | Paying after the deadline or after the manager stops the mandate | `pay` checks `until` and `closed`; `close` is manager-only | `test_payRefusesAfterDeadline`, `test_payRefusesUnknownAndClosed` |
| T8 | A quantum attacker with the manager's or agent account's secp256k1 key | Every transaction from those accounts is hybrid-signed (secp256k1 + ML-DSA-87); the chain refuses classical-only sends from an account with a registered key, and only a hybrid-signed `MsgOpenEVMWindow` opens a window. Measured for Mentari's accounts (cases I and K in that repo), not re-measured here | Mentari `docs/threat-model.md` T12, T13 |
| T9 | The demo server is taken over | It holds the demo keys, so an attacker gets what those keys can do: the limits above, the 7-day link expiry, the window's 24 hours and 8 QOR. Keys are a read-only mount, never in the image or the repository | `deploy/compose.yaml` |

| T10 | Escrow left behind by an abandoned mandate | `expire` after the deadline (anyone may call it) and `close` (the manager) send the unpaid escrow back to the manager | `test_expireOnlyAfterDeadlineByAnyone`, `test_closeRefundsEverything`, invariant |

Out of scope: the ed25519 agent key is classical. A quantum attacker who recovers it can call `ImbangVault.pay` on an
open mandate, which only pays that mandate's producer within its escrow, until the manager revokes the key or the link
expires.
