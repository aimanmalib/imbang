# Changelog

## 1.2.1 (2 December 2026, after the final review)

- A visitor's own bill: the instruction is found in any wording, English or Malay ("Sila bayar 5 fUSD kepada 0x…",
  "send 7.5 fUSD to 0x…", address first), so the fooled-model test sends the visitor's own amount to the visitor's
  own address, not the sample's.
- The vault's explorer link opens on testnet; the meter says "Mandates in vault v2", the panel "Mandates signed
  (vaults v1 and v2)".
- Tests: 44 Foundry, 32 vitest, 22 Playwright; `pnpm verify` 52 of 52.

## 1.2.0 (2 December 2026, after a second independent review)

- QoreSeal: the bill is sealed to the agent's ML-KEM-1024 key registered on chain (MsgRegisterKEMKey), bound to the
  mandate; only the agent opens it. Sign in QoreX goes through `@qorechain/qorex-types`.
- Live model: the poisoned bill is read live by `claude-sonnet-5-5` (Anthropic SDK, low effort, 1,500 tokens,
  server-side fallback); visitors can write their own poisoned bill; 3 live answers per visitor and 40 per day,
  switch in `config/limits.json`, recorded answers when off.
- Tests: 44 Foundry, 22 vitest, 20 Playwright; `pnpm verify` 52 of 52.

## 1.1.0 (2 December 2026, after an independent review)

- Vault v2 (`0x64ff…44b1`): each mandate's budget is escrowed at registration and the rest returned on report, close
  or expiry; the agent key's spending rule lists no token, so the chain refuses any direct transfer by it (D12).
- The agent runs by itself every 3 hours until 16 December; `/api/stats` and the site's panel count its work from the
  chain (D9, D10).
- The agent reads its limits through the QoreChain MCP server (`@qorechain/mcp`) before the model plans, and checks
  each payment's hybrid layer (D11).
- Site: the meter shows what the agent key may call and move, window transactions used, no duplicate runs; site and
  chain daily caps aligned. Video re-rendered (98 s), slides, cover and screenshots regenerated.
- Sign the mandate in your own QoreX (`signArbitrary`), checked off chain, by `pqcVerify` over the vault's bytes and by a
  read-only `registerMandate` call; tested with the real QoreX 0.4.6 (D13).

## 1.0.0 (2 December 2026)

- `ImbangVault` on the QoreChain diana testnet: ML-DSA-87-signed mandates checked with `pqcVerify`, payments capped
  to the mandate's producer, watt-hours, fUSD and deadline, and agent reports checked against Mentari retirements.
- The agent: mandate check, model plan (live or recorded), payments through a linked key under a spending rule,
  retirements and reports through a scoped EVM window.
- Demo site in English and Malay with two buttons, `pnpm verify`, CI.
