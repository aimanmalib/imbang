#!/usr/bin/env bash
# Deploy Imbang as one container behind the host's reverse proxy (pattern from Mentari's deploy/deploy.sh).
#   deploy/deploy.sh             build HEAD from a clean `git archive`, run it, install the route, verify
#   deploy/deploy.sh --rollback  run the previous image again (held by the stopped `imbang-undo` container)
#   deploy/deploy.sh --status    container, tags and the public health code
# From config/limits.json deploy.freezeAfter on, a new deploy is refused unless IMBANG_JURI_MINTA='<reason>'.
set -euo pipefail
cd "$(dirname "$0")"

freeze_check() {
  local at
  at=$(node -e 'const l=JSON.parse(require("fs").readFileSync("../config/limits.json","utf8"));const t=Date.parse(l.deploy.freezeAfter);if(!Number.isFinite(t))process.exit(3);console.log(Math.floor(t/1000))') \
    || { echo "cannot read deploy.freezeAfter: refusing"; return 1; }
  [ "$(date -u +%s)" -lt "$at" ] && return 0
  [ -n "${IMBANG_JURI_MINTA:-}" ] && { echo "freeze lifted for: $IMBANG_JURI_MINTA"; return 0; }
  echo "deploys are frozen while the entry is judged; nothing was changed."; return 1
}
[ -r hos.env ] || { echo "deploy/hos.env missing (copy deploy/hos.env.example)"; exit 1; }
# shellcheck disable=SC1091
. ./hos.env
: "${IMBANG_DOMAIN:?}" "${IMBANG_NETWORK:?}" "${IMBANG_SECRETS_DIR:?}" "${IMBANG_DATA_DIR:?}" "${IMBANG_VIDEO_DIR:?}" "${PROXY_CONTAINER:?}" "${PROXY_DYNAMIC_DIR:?}" "${CERT_RESOLVER:?}"
BUILD_CMD=${BUILD_CMD:-docker build}
export IMBANG_NETWORK IMBANG_SECRETS_DIR IMBANG_DATA_DIR IMBANG_VIDEO_DIR
# Optional env file with the live model key (never in the repository or the image).
export IMBANG_MODEL_ENV="${IMBANG_MODEL_ENV:-/dev/null}"
DC="docker compose -f compose.yaml"
URL="https://$IMBANG_DOMAIN"
HOLDER=imbang-undo
health_code() { curl -s -m 20 -o /dev/null -w '%{http_code}' "$URL/healthz" || true; }

case "${1:-}" in
  --status)
    $DC ps; echo "current $(cat CURRENT_TAG 2>/dev/null || echo -) · previous $(cat PREVIOUS_TAG 2>/dev/null || echo -)"
    echo "public /healthz $(health_code)"; exit 0 ;;
  --rollback)
    TAG=$(cat PREVIOUS_TAG 2>/dev/null) || { echo "no PREVIOUS_TAG"; exit 1; }
    if ! docker image inspect "imbang:$TAG" >/dev/null 2>&1; then
      id=$(docker inspect -f '{{.Image}}' "$HOLDER" 2>/dev/null) || { echo "image imbang:$TAG is gone"; exit 1; }
      docker tag "$id" "imbang:$TAG"
    fi
    [ -r CURRENT_TAG ] && cp CURRENT_TAG PREVIOUS_TAG ;;
  "")
    freeze_check || exit 1
    # Ask the zone's own name server: a name created minutes ago can still be cached as missing by resolvers.
    ns=$(dig +short NS "${IMBANG_DOMAIN#*.}" | head -1)
    [ -n "$(dig +short @"${ns:-1.1.1.1}" "$IMBANG_DOMAIN")" ] || { echo "$IMBANG_DOMAIN does not resolve: nothing changed"; exit 1; }
    [ -z "$(git -C .. status --porcelain)" ] || { echo "working tree not clean: commit first"; exit 1; }
    free=$(df -BG --output=avail / | tail -1 | tr -dc 0-9)
    [ "$free" -ge "${MIN_FREE_GB:-15}" ] || { echo "less than ${MIN_FREE_GB:-15} GB free on /, stopping"; exit 1; }
    TAG=$(git -C .. rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M)
    ctx=$(mktemp -d); trap 'rm -rf "$ctx"' EXIT
    git -C .. archive HEAD | tar -x -C "$ctx"
    $BUILD_CMD -t "imbang:$TAG" "$ctx"
    [ -r CURRENT_TAG ] && cp CURRENT_TAG PREVIOUS_TAG ;;
  *) echo "usage: deploy.sh [--rollback|--status]"; exit 2 ;;
esac

old_id=$(docker inspect -f '{{.Image}}' imbang 2>/dev/null || true)
install -d -m 0700 "$IMBANG_SECRETS_DIR"; install -d -m 0755 "$IMBANG_DATA_DIR" "$IMBANG_VIDEO_DIR"
IMBANG_TAG=$TAG $DC up -d --force-recreate imbang
echo "$TAG" > CURRENT_TAG
route=$(mktemp)
sed -e "s|@DOMAIN@|$IMBANG_DOMAIN|g" -e "s|@CERT_RESOLVER@|$CERT_RESOLVER|g" traefik.yaml.tmpl > "$route"
docker cp "$route" "$PROXY_CONTAINER:$PROXY_DYNAMIC_DIR/imbang.yaml"; rm -f "$route"
for _ in $(seq 30); do [ "$(docker inspect -f '{{.State.Health.Status}}' imbang)" = healthy ] && break; sleep 3; done
if [ -n "$old_id" ] && [ -r PREVIOUS_TAG ]; then
  docker rm -f "$HOLDER" >/dev/null 2>&1 || true
  docker tag "$old_id" "imbang:$(cat PREVIOUS_TAG)"
  docker create --name "$HOLDER" --network none --restart no "imbang:$(cat PREVIOUS_TAG)" >/dev/null && echo "rollback image held: imbang:$(cat PREVIOUS_TAG)"
fi
docker images imbang --format '{{.Tag}}' | grep -vxF -e "$TAG" -e "$(cat PREVIOUS_TAG 2>/dev/null || echo -)" | sed 's/^/imbang:/' | xargs -r docker rmi >/dev/null 2>&1 || true
code=000
for _ in $(seq 8); do code=$(health_code); [ "$code" = 200 ] && break; sleep 10; done
echo "tag $TAG · public /healthz $code"
[ "$code" = 200 ] || { echo "public health is not 200 yet; undo with deploy/deploy.sh --rollback"; exit 1; }
