#!/usr/bin/env bash
# The test gate, the same on a laptop and in CI: contracts, types, unit tests, browser tests.
set -euo pipefail
cd "$(dirname "$0")/.."
FORGE=${FORGE:-$(command -v forge || echo "$HOME/.foundry/bin/forge")}
(cd contracts && "$FORGE" fmt --check && "$FORGE" build --sizes >/dev/null && "$FORGE" test)
pnpm -s typecheck
pnpm -s test
pnpm -s e2e
