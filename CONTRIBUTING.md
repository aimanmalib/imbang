# Contributing

Thanks for helping. Imbang's contract and chain settings are what keep the agent in budget, so changes to them get
extra scrutiny.

## Set up

Node.js 22 (see `.nvmrc`), pnpm 12.9.1 and Foundry (`forge` 1.8.7).

```sh
git clone --recurse-submodules https://github.com/aimanmalib/imbang.git
cd imbang
pnpm install --frozen-lockfile
bash scripts/gate.sh            # forge fmt, build and test, typecheck, unit tests, browser tests
pnpm verify                     # re-check the testnet evidence, no keys
```

## Before you open a pull request

- Run `bash scripts/gate.sh`; CI runs the same script.
- A change to the contract needs a test that fails without it. Name fuzz tests `testFuzz_*` and invariants
  `invariant_*`, and keep `forge fmt --check` clean.
- The agent's code must not grow its own spending checks: the limits belong to the chain and the vault.
- Values that may change (addresses, limits, endpoints, demo rations) go in `config/`, not in code.
- Text on the site goes in `web/i18n/en.json` and `web/i18n/ms.json`, with the same keys in both.
- A design decision gets an entry in `docs/decisions.md`, with how to undo it.

## Reporting security issues

Please don't open a public issue. See [SECURITY.md](SECURITY.md).

By contributing you agree that your contribution is licensed under the [Apache License 2.0](LICENSE) and that you follow
the [Code of Conduct](CODE_OF_CONDUCT.md).
