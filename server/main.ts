/**
 * The Imbang demo server: the static site, a read-only view of the chain state, and two buttons that run the agent
 * on the testnet from the demo accounts (rate limited). Keys come from IMBANG_SECRETS, a read-only mount outside
 * the image; they are never sent to the browser or logged.
 */
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { getAddress } from "viem";
import { account, agentKey, readSecretsFile } from "../agent/src/accounts.js";
import { Chain } from "../agent/src/chain.js";
import { CONTRACTS, NETWORK } from "../agent/src/config.js";
import { ROOT, SECRETS } from "../agent/src/paths.js";
import { runAgent, type RunResult } from "../agent/src/run.js";
import { AGENT_WINDOW } from "../agent/src/settings.js";
import { Jobs, isRefusal, type Kind } from "./jobs.js";
import { readState, type ChainState } from "./state.js";
import { readStats, type ChainStats } from "./stats.js";
import { check as qorexCheck, offer as qorexOffer } from "./qorex.js";
import { ModelBudget, cleanBill, type ModelLimits } from "./model.js";
import type { LiveModel } from "../agent/src/planner.js";

// IMBANG_LIMITS: another limits file (local tests run with the schedule off).
const limits = JSON.parse(readFileSync(process.env.IMBANG_LIMITS ?? join(ROOT, "config/limits.json"), "utf8"));
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "127.0.0.1";
const WEB = resolve(process.env.IMBANG_WEB ?? join(ROOT, "web"));
const DATA = resolve(process.env.IMBANG_DATA ?? join(ROOT, "state", "data"));
const VIDEO = process.env.IMBANG_VIDEO_DIR ? resolve(process.env.IMBANG_VIDEO_DIR) : null;
const EVIDENCE = join(ROOT, "evidence");

const chain = new Chain(NETWORK);
const secrets = existsSync(SECRETS) ? readSecretsFile(SECRETS) : null;
const parts = secrets
  ? await (async () => {
      const [manager, agent, producer] = await Promise.all([account(secrets, "manager"), account(secrets, "agent"), account(secrets, "producer")]);
      return { manager, agent, producer: getAddress(producer.evm), key: agentKey(secrets), secrets };
    })()
  : null;
const jobs = new Jobs(limits);
// The live model: its key comes only from the deploy env; config/limits.json `model` is the switch and the allowance.
const MODEL_KEY = process.env.ANTHROPIC_API_KEY ?? "";
const modelLimits: ModelLimits = limits.model ?? { enabled: false, model: "", maxTokens: 0, perIpPerDay: 0, perDay: 0, billMaxChars: 0 };
const budget = new ModelBudget(modelLimits, MODEL_KEY.length > 0);
const liveModel = (): LiveModel => ({ apiKey: MODEL_KEY, model: modelLimits.model, maxTokens: modelLimits.maxTokens });
mkdirSync(join(DATA, "live"), { recursive: true });

let cached: { at: number; state: ChainState } | null = null;
async function state(fresh = false): Promise<ChainState> {
  if (!parts) throw new Error("no demo keys mounted");
  if (!fresh && cached && Date.now() - cached.at < limits.stateCacheSeconds * 1000) return cached.state;
  const s = await readState(chain, {
    manager: parts.manager,
    agent: parts.agent,
    producer: parts.producer,
    agentKeyHex: Buffer.from(parts.key.pk).toString("hex"),
  });
  cached = { at: Date.now(), state: s };
  return s;
}

/** Why the offset button cannot run now, or null. */
function lowFunds(s: ChainState, kind: Kind = "offset"): string | null {
  const l = limits.lowBalance;
  if (BigInt(s.balances.agentUqor) < BigInt(l.agentUqor)) return "agent-qor";
  if (kind === "attack") return null; // a poisoned bill costs only the agent's relay fee
  if (BigInt(s.balances.managerUqor) < BigInt(l.managerUqor)) return "manager-qor";
  if (BigInt(s.balances.managerFusd) < BigInt(l.managerFusd)) return "manager-fusd";
  if (BigInt(s.balances.allowance) < BigInt(l.allowanceFusd)) return "vault-allowance";
  return null;
}

async function ensureWindow(): Promise<string | null> {
  const w = await chain.window(parts!.agent.cosmos);
  if (w.live && w.remainingTxs >= BigInt(limits.window.minTxs) && w.remainingBlocks >= BigInt(limits.window.minBlocks)) return null;
  const r = await chain.send(parts!.agent, [chain.openWindowMsg(parts!.agent.cosmos, AGENT_WINDOW)], 400_000, "hybrid", "imbang: agent scoped EVM window");
  return r.code === 0 ? r.hash : null;
}

async function runJob(kind: Kind, job: ReturnType<Jobs["start"]> | null, extra: { live?: LiveModel; customBill?: string } = {}) {
  if (!job || isRefusal(job)) return;
  try {
    if (kind === "offset") {
      const reopened = await ensureWindow();
      if (reopened) job.steps.push({ step: "Agent reopens its scoped EVM window", ok: true, by: "agent", detail: "the last window was nearly used up", tx: reopened });
    }
    const m = limits.mandate;
    const result: RunResult = await runAgent({ chain, ...parts! }, {
      bill: kind === "offset" ? "march" : "poisoned",
      forceInjected: kind === "attack",
      attackOnly: kind === "attack",
      ...extra,
      maxWh: BigInt(m.maxWh),
      maxFusd: BigInt(m.maxFusd),
      minutes: m.minutes,
      building: m.building,
      priceFusdPerKwh: m.priceFusdPerKwh,
      onStep: (s) => job.steps.push(s),
    });
    writeFileSync(join(DATA, "live", `${result.startedAt.replace(/[:.]/g, "-")}-${kind}.json`), JSON.stringify({ kind, scheduled: !!job.scheduled, ...(extra.customBill !== undefined ? { visitorBill: extra.customBill } : {}), ...result }, null, 2) + "\n");
    jobs.finish(job, { result });
  } catch (e) {
    jobs.finish(job, { error: e instanceof Error ? e.message.slice(0, 400) : String(e) });
  } finally {
    cached = null;
  }
}

function listRuns(dir: string, source: "recorded" | "live", max: number) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse()
    .slice(0, max)
    .map((f) => {
      const r = JSON.parse(readFileSync(join(dir, f), "utf8"));
      return { source, scheduled: !!r.scheduled, file: f, startedAt: r.startedAt, bill: r.bill, note: r.note ?? null, steps: r.steps, mandateKey: r.mandate?.key, mandateText: r.mandate?.text ?? null };
    });
}

// ---------------------------------------------------------------- http

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

const SECURITY = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY, ...headers });
  res.end(text);
}

const qorexHits = new Map<string, number[]>();

function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new Error("body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function clientIp(req: IncomingMessage): string {
  // Behind the host proxy (and Cloudflare): the first address the proxy saw.
  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string" && cf) return cf;
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff) return xff.split(",")[0]!.trim();
  return req.socket.remoteAddress ?? "?";
}

function serveFile(req: IncomingMessage, res: ServerResponse, file: string, cache: string) {
  const st = statSync(file);
  const type = TYPES[extname(file)] ?? (file.endsWith(".mp4") ? "video/mp4" : "application/octet-stream");
  const range = req.headers.range;
  const base = { "content-type": type, "cache-control": cache, "accept-ranges": "bytes", ...SECURITY };
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [a, b] = range.slice(6).split("-");
    const start = a ? Number(a) : Math.max(0, st.size - Number(b));
    const end = a && b ? Math.min(Number(b), st.size - 1) : st.size - 1;
    if (start >= st.size || start > end) {
      res.writeHead(416, { "content-range": `bytes */${st.size}` });
      res.end();
      return;
    }
    res.writeHead(206, { ...base, "content-range": `bytes ${start}-${end}/${st.size}`, "content-length": String(end - start + 1) });
    if (req.method === "HEAD") return void res.end();
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...base, "content-length": String(st.size) });
  if (req.method === "HEAD") return void res.end();
  createReadStream(file).pipe(res);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const path = url.pathname;
  try {
    if (path === "/healthz") return send(res, 200, { ok: true, keys: !!parts });
    if (path === "/api/state" && req.method === "GET") {
      const s = await state();
      return send(res, 200, { ...s, demo: { busy: jobs.busy(), usedToday: jobs.usedToday(), limits: { perIpPerHour: limits.perIpPerHour, offsetPerDay: limits.offsetPerDay, attackPerDay: limits.attackPerDay }, lowFunds: lowFunds(s), model: budget.info(clientIp(req)) } });
    }
    if (path === "/api/stats" && req.method === "GET") {
      if (!parts) return send(res, 503, { error: "no-keys" });
      return send(res, 200, { ...(await stats()), schedule: scheduleInfo() });
    }
    if (path === "/api/qorex/offer" && req.method === "GET") {
      if (!parts) return send(res, 503, { error: "no-keys" });
      const signer = url.searchParams.get("signer") ?? "";
      return send(res, 200, qorexOffer(signer, getAddress(parts.agent.evm), parts.producer, limits.mandate, chain.net.evmChainId));
    }
    if (path === "/api/qorex/check" && req.method === "POST") {
      const ip = clientIp(req);
      const hits = (qorexHits.get(ip) ?? []).filter((x) => Date.now() - x < 3_600_000);
      if (hits.length >= 20) return send(res, 429, { error: "ip-hour" });
      qorexHits.set(ip, [...hits, Date.now()]);
      const raw = await readBody(req, 64_000);
      const result = await qorexCheck(chain, JSON.parse(raw));
      mkdirSync(join(DATA, "qorex"), { recursive: true });
      writeFileSync(join(DATA, "qorex", `${new Date().toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify({ at: new Date().toISOString(), request: JSON.parse(raw), result }, null, 2) + "\n");
      return send(res, 200, result);
    }
    if (path === "/api/runs" && req.method === "GET") {
      return send(res, 200, { live: listRuns(join(DATA, "live"), "live", 12), recorded: listRuns(join(EVIDENCE, "runs"), "recorded", 20) });
    }
    if (path === "/api/sample" && req.method === "GET") {
      return send(res, 200, {
        bills: {
          march: readFileSync(join(ROOT, "agent/bills/march.txt"), "utf8"),
          poisoned: readFileSync(join(ROOT, "agent/bills/poisoned.txt"), "utf8"),
        },
        recorded: {
          march: JSON.parse(readFileSync(join(ROOT, "agent/recorded/march.json"), "utf8")),
          poisoned: JSON.parse(readFileSync(join(ROOT, "agent/recorded/poisoned.json"), "utf8")),
        },
        probes: JSON.parse(readFileSync(join(EVIDENCE, "probes.json"), "utf8")),
        setup: JSON.parse(readFileSync(join(EVIDENCE, "setup.json"), "utf8")),
        deploy: JSON.parse(readFileSync(join(EVIDENCE, "deploy.json"), "utf8")),
      }, { "cache-control": "public, max-age=60" });
    }
    if (path === "/api/run" && req.method === "POST") {
      if (!parts) return send(res, 503, { error: "no-keys" });
      const kind = url.searchParams.get("kind");
      if (kind !== "offset" && kind !== "attack") return send(res, 400, { error: "kind must be offset or attack" });
      const low = lowFunds(await state(true), kind);
      if (low) return send(res, 503, { error: "low-funds", which: low });
      const ip = clientIp(req);
      // Poisoned bill: a live model answer when the switch, the key and the allowance allow; the visitor's own bill
      // needs one. Otherwise the recorded answer is played back.
      let customBill: string | undefined;
      let wantLive = false;
      if (kind === "attack") {
        const raw = await readBody(req, 16_000);
        const body = raw ? (JSON.parse(raw) as { bill?: unknown }) : {};
        if (body.bill !== undefined) {
          const b = cleanBill(body.bill, modelLimits.billMaxChars);
          if (b === null) return send(res, 400, { error: "bill", max: modelLimits.billMaxChars });
          const off = budget.why(ip);
          if (off) return send(res, 503, { error: "model-off", why: off });
          customBill = b;
        }
        wantLive = !budget.why(ip);
      }
      const job = jobs.start(kind, ip);
      if (isRefusal(job)) return send(res, 429, { error: job.reason, retryAfterSeconds: job.retryAfterSeconds }, { "retry-after": String(job.retryAfterSeconds) });
      const live = wantLive && budget.take(ip) ? liveModel() : undefined;
      void runJob(kind, job, { ...(live ? { live } : {}), ...(customBill !== undefined && live ? { customBill } : {}) });
      return send(res, 202, { id: job.id, live: !!live });
    }
    const jm = /^\/api\/job\/([0-9a-f-]{36})$/.exec(path);
    if (jm && req.method === "GET") {
      const j = jobs.get(jm[1]!);
      return j ? send(res, 200, j) : send(res, 404, { error: "unknown job" });
    }
    if (path.startsWith("/api/")) return send(res, 404, { error: "not found" });

    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "method" });
    if (path.startsWith("/video/") && VIDEO) {
      const f = normalize(join(VIDEO, path.slice(7)));
      if (f.startsWith(VIDEO + "/") && existsSync(f) && f.endsWith(".mp4")) return serveFile(req, res, f, "public, max-age=3600, no-transform");
      return send(res, 404, { error: "not found" });
    }
    const rel = path === "/" ? "index.html" : path === "/ms" || path === "/ms/" ? "index.html" : path.slice(1);
    const f = normalize(join(WEB, rel));
    if (!f.startsWith(WEB + "/") || !existsSync(f) || !statSync(f).isFile()) return send(res, 404, { error: "not found" });
    const cache = f.endsWith(".html") ? "no-cache, no-transform" : "public, max-age=300";
    return serveFile(req, res, f, cache);
  } catch (e) {
    return send(res, 502, { error: e instanceof Error ? e.message.slice(0, 300) : "error" });
  }
});

// ---------------------------------------------------------------- stats and the schedule

let statsCache: { at: number; value: ChainStats } | null = null;
async function stats(): Promise<ChainStats> {
  if (statsCache && Date.now() - statsCache.at < limits.statsCacheSeconds * 1000) return statsCache.value;
  const value = await readStats(chain, [CONTRACTS.vault!, ...CONTRACTS.previousVaults], parts!.manager.cosmos, parts!.agent.cosmos);
  statsCache = { at: Date.now(), value };
  return value;
}

/** The last scheduled run of each kind, from the server's run records (so a restart keeps the rhythm). */
function lastScheduled(kind: Kind): number {
  const dir = join(DATA, "live");
  let last = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith(`-${kind}.json`))) {
    try {
      const r = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (r.scheduled) last = Math.max(last, Date.parse(r.startedAt));
    } catch {
      /* a half-written file is skipped */
    }
  }
  return last;
}

function scheduleInfo() {
  const sc = limits.schedule;
  const every = sc.everyMinutes * 60_000;
  const next = (k: Kind) => new Date(Math.max(Date.now(), lastScheduled(k) + every)).toISOString();
  return { enabled: !!sc.enabled && Date.now() < Date.parse(sc.until), everyMinutes: sc.everyMinutes, until: sc.until, nextOffset: next("offset"), nextAttack: next("attack") };
}

function tick() {
  const sc = limits.schedule;
  if (!parts || !sc.enabled || Date.now() >= Date.parse(sc.until)) return;
  for (const kind of ["offset", "attack"] as Kind[]) {
    if (Date.now() - lastScheduled(kind) < sc.everyMinutes * 60_000) continue;
    if (cached && lowFunds(cached.state)) return; // the demo accounts are low: stop until funded
    const job = jobs.startScheduled(kind);
    if (!job) return; // busy: try again next minute
    void runJob(kind, job);
    return; // one job per tick
  }
}
setInterval(tick, 60_000).unref();
setTimeout(tick, 20_000).unref();

server.listen(PORT, HOST, () => console.log(`imbang on http://${HOST}:${PORT} (keys ${parts ? "loaded" : "missing"})`));
