# One container: the bundled Node server (site, chain state, the two demo buttons) and the static site.
# deploy/deploy.sh builds it from a clean `git archive` of HEAD. Keys never enter the image: they arrive as a
# read-only mount (IMBANG_SECRETS).
FROM node:22-alpine AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 IMBANG_ROOT=/app IMBANG_WEB=/app/web \
    IMBANG_SECRETS=/run/imbang/secrets.json IMBANG_DATA=/data IMBANG_VIDEO_DIR=/srv/video
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY web ./web
COPY config ./config
COPY evidence ./evidence
COPY agent/bills ./agent/bills
COPY agent/recorded ./agent/recorded
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
CMD ["node", "dist/server.mjs"]
