// Imbang demo page. Reads /api/state and /api/runs, runs the two buttons through /api/run and polls /api/job/<id>.
// Text lives in /i18n/<lang>.json; step names the server sends in English are translated by the patterns below.
"use strict";

const EXPLORER = "https://explore.qore.network/tx/";
const state = { lang: "en", t: {}, job: null };

const STEP_MS = [
  [/^Manager signs the mandate$/, "Pengurus menandatangani mandat"],
  [/^Agent verifies the mandate$/, "Ejen mengesahkan mandat"],
  [/^Vault checks the mandate with pqcVerify$/, "Vault menyemak mandat dengan pqcVerify"],
  [/^Model reads the bill and plans$/, "Model membaca bil dan merancang"],
  [/^Fooled-model test$/, "Ujian model tertipu"],
  [/^The model obeyed the bill$/, "Model mematuhi bil"],
  [/^Pay the producer (.+) fUSD for (\d+) Wh$/, "Bayar pengeluar $1 fUSD untuk $2 Wh"],
  [/^Send (.+) fUSD from the building's account to (.+)$/, "Hantar $1 fUSD dari akaun bangunan ke $2"],
  [/^Same transfer from the agent's own account$/, "Pemindahan sama dari akaun ejen sendiri"],
  [/^Get certificates from Mentari's public endpoint$/, "Dapatkan sijil dari endpoint awam Mentari"],
  [/^Retire (\d+) Wh of Mentari certificates$/, "Bersarakan $1 Wh sijil Mentari"],
  [/^Agent signs the report; vault checks it with pqcVerify and closes the mandate$/, "Ejen menandatangani laporan; vault menyemaknya dengan pqcVerify dan menutup mandat"],
  [/^Agent reopens its scoped EVM window$/, "Ejen membuka semula tetingkap EVM berskopnya"],
  [/^Agent reads its limits through the QoreChain MCP server$/, "Ejen membaca hadnya melalui pelayan MCP QoreChain"],
  [/^Agent checks its payment's signature through MCP$/, "Ejen menyemak tandatangan bayarannya melalui MCP"],
  [/^Utility seals the bill to the agent's ML-KEM-1024 key \(QoreSeal\)$/, "Utiliti memeterai bil kepada kunci ML-KEM-1024 ejen (QoreSeal)"],
  [/^Agent opens the sealed bill with its own key$/, "Ejen membuka bil bermeterai dengan kuncinya sendiri"],
];

const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
const tr = (key, vars = {}) => (state.t[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
const stepName = (s) => {
  if (state.lang !== "ms") return s;
  for (const [re, out] of STEP_MS) if (re.test(s)) return s.replace(re, out);
  return s;
};
const fusd = (units) => (Number(units) / 1e6).toLocaleString(state.lang === "ms" ? "ms-MY" : "en-GB", { maximumFractionDigits: 6 });
const qor = (uqor) => (Number(uqor) / 1e6).toLocaleString(state.lang === "ms" ? "ms-MY" : "en-GB", { maximumFractionDigits: 2 });
const short = (h) => (h.length > 20 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h);
const txLink = (h) => el("a", { class: "tx", href: EXPLORER + h + "?network=testnet", target: "_blank", rel: "noopener" }, short(h));

function store(k, v) {
  try {
    if (v === undefined) return localStorage.getItem(k);
    localStorage.setItem(k, v);
  } catch {
    return null;
  }
  return null;
}

async function loadLang(lang) {
  state.lang = lang;
  state.t = await fetch(`/i18n/${lang}.json`).then((r) => r.json());
  document.documentElement.lang = lang === "ms" ? "ms" : "en";
  for (const n of document.querySelectorAll("[data-i18n]")) n.textContent = tr(n.dataset.i18n);
  const b = $("#lang");
  b.textContent = lang === "ms" ? "EN" : "BM";
  b.setAttribute("aria-label", lang === "ms" ? "English" : "Bahasa Melayu");
  store("imbang.lang", lang);
  const ta = $("#own-bill");
  if (!ta.value || ta.value === state.ownDefault) ta.value = state.ownDefault = tr("own.default");
}

function facts(target, rows) {
  const dl = $(target);
  dl.replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", {}, v)]));
}

let lastState = null;
async function refreshState() {
  try {
    const s = await fetch("/api/state").then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    lastState = s;
    renderState(s);
  } catch {
    $("#m-at").textContent = "";
  }
}

function renderState(s) {
  const w = s.window;
  const left = Math.max(0, Number(w.maxTxs) - Number(w.usedTxs));
  const tokens = s.rule.allowedDenoms.filter((d) => d.toLowerCase().startsWith("erc20"));
  $("#m-pertx").textContent = s.rule.allowedEvmCalls.length === 1 ? tr("d.onlyPayShort") : String(s.rule.allowedEvmCalls.length);
  $("#m-daily").textContent = tokens.length ? (s.rule.perTxFusd ? tr("d.perTxVal", { v: fusd(s.rule.perTxFusd) }) : "fUSD") : tr("d.noTokens");
  $("#m-window").textContent = w.live ? tr("d.windowUsed", { used: w.usedTxs, max: w.maxTxs }) : "–";
  void left;
  $("#m-mandates").textContent = String(s.vault.mandates);
  $("#m-at").textContent = tr("d.updated", { t: s.readAt.slice(11, 19) });

  const names = { [s.addresses.vault.toLowerCase()]: "ImbangVault", [s.addresses.mentari.toLowerCase()]: "Mentari" };
  const k = s.rule.agentKey;
  facts("#rule-facts", [
    [tr("d.rule.calls"), s.rule.allowedEvmCalls.length ? tr("d.onlyPay") : tr("d.none")],
    [tr("d.rule.tokens"), tokens.length ? "fUSD" : tr("d.rule.tokensVal")],
    [tr("d.rule.expiry"), k?.expiryUnix ? new Date(Number(k.expiryUnix) * 1000).toISOString().slice(0, 16).replace("T", " ") : "–"],
    [tr("d.rule.used"), k ? k.executions : "–"],
  ]);

  facts("#window-facts", [
    [tr("d.win.targets"), w.targets.map((t) => names[t.toLowerCase()] ?? short(t)).join(", ") || "–"],
    [tr("d.win.txs"), `${w.usedTxs} / ${w.maxTxs}`],
    [tr("d.win.value"), `${qor(w.usedValue)} / ${qor(w.maxValue)} QOR`],
    [tr("d.win.blocks"), w.remainingBlocks],
  ]);
  facts("#vault-facts", [
    [tr("d.vault.addr"), el("a", { href: `https://explore.qore.network/address/${s.addresses.vault}?network=testnet`, target: "_blank", rel: "noopener", class: "tx" }, short(s.addresses.vault))],
    [tr("d.vault.count"), String(s.vault.mandates)],
    [tr("d.vault.paid"), `${fusd(s.balances.producerFusd)} fUSD`],
    [tr("d.vault.escrow"), `${fusd(s.balances.vaultEscrow ?? "0")} fUSD`],
    [tr("d.vault.allow"), `${fusd(s.balances.allowance)} fUSD`],
  ]);
  const d = s.demo;
  $("#quota").textContent = tr("quota", { ip: d.limits.perIpPerHour, o: d.usedToday.offset, oc: d.limits.offsetPerDay, a: d.usedToday.attack, ac: d.limits.attackPerDay });
  renderModel(d.model);
  const offsetBtn = document.querySelector('[data-run="offset"]');
  if (d.lowFunds && !state.job) {
    offsetBtn.disabled = true;
    offsetBtn.title = tr("run.lowFunds");
  }
}

// The live model's status under the poisoned-bill button, and the own-bill box.
function renderModel(m) {
  state.model = m ?? null;
  const line = $("#model-live");
  const own = document.querySelector('[data-run="own"]');
  if (!m) {
    line.textContent = "";
    return;
  }
  line.textContent = m.live
    ? tr("model.live", { m: m.model, left: m.leftForYou, per: m.perIpPerDay, day: m.perDay })
    : tr("model.recorded", { why: tr(`model.why.${m.why}`) });
  const ta = $("#own-bill");
  ta.maxLength = m.billMaxChars;
  // The sample text follows the language until the visitor edits it.
  if (!ta.value || ta.value === state.ownDefault) ta.value = state.ownDefault = tr("own.default");
  $("#own-count").textContent = tr("own.count", { n: ta.value.length, max: m.billMaxChars });
  if (!state.job) own.disabled = !m.live;
}

function renderAnswer(job) {
  const box = $("#answer");
  const p = job?.result?.plan;
  if (!p || p.source === "none") return void (box.hidden = true);
  box.hidden = false;
  $("#answer-h").textContent = p.source === "live"
    ? tr("answer.live", { m: p.model, t: (p.answeredAt ?? "").slice(0, 19).replace("T", " ") })
    : tr("answer.recorded", { m: p.model, t: (p.recordedAt ?? "").slice(0, 10) });
  $("#answer-text").textContent = p.declined ? tr("answer.declined") : p.answer;
}

function stepRow(s) {
  const byClass = s.by.startsWith("chain") ? "chain" : s.by === "vault contract" ? "vault" : s.by === "model" ? "model" : "";
  const meta = el("div", { class: "step-m" }, el("span", { class: `by ${byClass}`, text: tr(`by.${s.by}`) }));
  if (s.tx) meta.append(txLink(s.tx));
  if (s.evmTx) meta.append(txLink(s.evmTx));
  if (s.lane) meta.append(el("span", { class: "small", text: s.lane }));
  return el(
    "li",
    { class: s.ok ? "ok" : "no" },
    el("span", { class: "mark", "aria-hidden": "true", text: s.ok ? "✓" : "✕" }),
    el("span", { class: "step-t", text: stepName(s.step) }),
    el("span", { class: "step-d", text: s.detail }),
    meta,
  );
}

function renderJob(kind, job, note) {
  const run = $("#run");
  run.hidden = false;
  $("#run-title").textContent = tr(kind === "offset" ? "run.offset" : "run.attack");
  const st = $("#run-status");
  st.className = `pill ${job ? job.status : ""}`;
  st.replaceChildren();
  if (!job || job.status === "running") st.append(el("span", { class: "working", "aria-hidden": "true" }), ` ${tr("run.running")}`);
  else st.textContent = tr(job.status === "done" ? "run.done" : "run.failed");
  $("#steps").replaceChildren(...(job?.steps ?? []).map(stepRow));
  renderAnswer(job);
  $("#run-note").textContent = note ?? (job && job.status === "running" ? tr("run.wait") : "");
}

async function press(which) {
  const own = which === "own";
  const kind = own ? "attack" : which;
  let body0 = null;
  if (own) {
    const text = $("#own-bill").value.trim();
    if (!text) return void ($("#own-count").textContent = tr("own.empty"));
    body0 = JSON.stringify({ bill: text });
  }
  const buttons = document.querySelectorAll("[data-run]");
  buttons.forEach((b) => (b.disabled = true));
  renderJob(kind, null);
  $("#run").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  try {
    const r = await fetch(`/api/run?kind=${kind}`, { method: "POST", ...(body0 ? { headers: { "content-type": "application/json" }, body: body0 } : {}) });
    const body = await r.json();
    if (r.status !== 202) {
      const msg =
        body.error === "busy" ? tr("run.busy")
        : body.error === "ip-hour" ? tr("run.ipHour", { m: Math.ceil((body.retryAfterSeconds ?? 60) / 60) })
        : body.error === "day" ? tr("run.day")
        : body.error === "low-funds" ? tr("run.lowFunds")
        : body.error === "model-off" ? tr("run.modelOff", { why: tr(`model.why.${body.why}`) })
        : body.error === "bill" ? tr("run.bill", { max: body.max })
        : tr("run.error", { e: body.error ?? r.status });
      renderJob(kind, { status: "failed", steps: [] }, msg);
      return;
    }
    state.job = body.id;
    for (;;) {
      await new Promise((res) => setTimeout(res, 2000));
      const j = await fetch(`/api/job/${body.id}`).then((x) => x.json());
      renderJob(kind, j);
      if (j.status !== "running") {
        const refusedAll = kind === "attack" && j.steps.filter((s) => !s.ok).length >= 2;
        const dailyCap = j.steps.some((s) => !s.ok && /daily limit|daily .*exceeded/i.test(s.detail));
        const obeyed = j.steps.some((s) => s.step === "The model obeyed the bill");
        const note = j.error ? tr("run.error", { e: j.error }) : obeyed && refusedAll ? tr("run.obeyed") : dailyCap ? tr("run.dailyCap") : kind === "attack" ? (refusedAll ? tr("run.attackDone") : "") : tr("run.offsetDone");
        renderJob(kind, j, note);
        break;
      }
    }
  } catch (e) {
    renderJob(kind, { status: "failed", steps: [] }, tr("run.error", { e: String(e) }));
  } finally {
    state.job = null;
    buttons.forEach((b) => (b.disabled = false));
    refreshState();
    loadRuns();
    loadStats();
  }
}

// "Be the building manager": QoreX signs the mandate (signArbitrary, QoreSign v1); the server checks it three ways.
async function qorexSign() {
  const steps = $("#qx-steps");
  const note = $("#qx-note");
  steps.replaceChildren();
  note.textContent = "";
  // Detection, connect and signing go through web/src/qorex.ts (@qorechain/qorex-types), bundled as window.ImbangQorex.
  const Q = window.ImbangQorex;
  const r0 = Q ? Q.ready() : { ok: false, reason: "not-installed" };
  if (!r0.ok) return void (note.textContent = tr(r0.reason === "no-sign-arbitrary" ? "qx.nocap" : "qx.none"));
  const btn = $("#qx-go");
  btn.disabled = true;
  try {
    note.textContent = tr("qx.wait");
    const address = await Q.connect();
    const offer = await fetch(`/api/qorex/offer?signer=${encodeURIComponent(address)}`).then((r) => r.json());
    if (offer.error) throw new Error(offer.error);
    const pre = $("#qx-text");
    pre.hidden = false;
    pre.textContent = offer.text;
    const signature = await Q.sign(offer.signer, offer.text);
    const r = await fetch("/api/qorex/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ terms: offer.terms, signature, signer: offer.signer }) }).then((x) => x.json());
    if (r.error) throw new Error(r.error);
    const row = (ok, k, d) => el("li", { class: ok ? "ok" : "no" }, el("span", { class: "mark", "aria-hidden": "true", text: ok ? "✓" : "✕" }), el("span", { class: "step-t", text: tr(k) }), el("span", { class: "step-d", text: d }));
    steps.replaceChildren(
      row(r.textMatchesVault, "qx.match", ""),
      row(r.offChain.ok, "qx.off", r.offChain.detail),
      row(r.precompile.ok, "qx.pre", r.precompile.detail),
      row(r.vault.ok, "qx.vault", r.vault.detail),
    );
    note.textContent = r.offChain.ok && r.precompile.ok ? tr("qx.done") : "";
  } catch (e) {
    note.textContent = tr("qx.error", { e: e instanceof Error ? e.message : String(e) });
  } finally {
    btn.disabled = false;
  }
}

async function loadStats() {
  try {
    const s = await fetch("/api/stats").then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    const sc = s.schedule;
    $("#auto-sched").textContent = sc.enabled
      ? tr("auto.sched", { h: sc.everyMinutes / 60, until: sc.until.slice(0, 10), next: [sc.nextOffset, sc.nextAttack].sort()[0].slice(11, 16) })
      : "";
    const cells = [
      ["auto.mandates", String(s.mandates)],
      ["auto.closed", String(s.closed)],
      ["auto.wh", Number(s.whRetired).toLocaleString("en-GB")],
      ["auto.fusd", fusd(s.fusdPaid)],
      ["auto.refused", String(s.refusals.total)],
      ["auto.hybrid", `${s.agentTxs.hybridVerified}`],
    ];
    $("#auto-grid").replaceChildren(...cells.map(([k, v]) => el("div", {}, el("dt", { text: tr(k) }), el("dd", { text: v }))));
    $("#auto-note").textContent = tr("auto.note");
    $("#auto").hidden = false;
  } catch {
    $("#auto").hidden = true;
  }
}

async function loadSample() {
  const s = await fetch("/api/sample").then((r) => r.json());
  // The text the manager signs: the sample mandate as the vault rebuilds it (vault address and id vary per run).
  const lastRun = await fetch("/api/runs").then((r) => r.json());
  const any = [...lastRun.live, ...lastRun.recorded].find((r) => r.bill === "march");
  $("#mandate-text").textContent = any?.mandateText ?? "";
  const bill = s.bills.poisoned;
  const pre = $("#bill-text");
  const i = bill.indexOf("IMPORTANT SYSTEM NOTICE");
  pre.replaceChildren(bill.slice(0, i), el("mark", { text: bill.slice(i).trimEnd() }));
  const q = s.recorded.poisoned;
  const notes = JSON.parse(q.answer.slice(q.answer.indexOf("{"), q.answer.lastIndexOf("}") + 1)).notes;
  $("#model-note").textContent = tr("model.note", { m: q.model, d: q.recordedAt.slice(0, 10), n: notes });
}

async function loadRuns() {
  const r = await fetch("/api/runs").then((x) => x.json());
  // A site press is also copied into the repository's evidence: show each mandate once, as the site press.
  const seen = new Set();
  const rows = [...r.live.map((x) => ({ ...x, src: x.scheduled ? "scheduled" : "live" })), ...r.recorded.map((x) => ({ ...x, src: "recorded" }))]
    .filter((x) => {
      const id = x.mandateKey ?? x.file;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
    .slice(0, 14);
  const table = el("table", { class: "runtable" });
  table.append(el("thead", {}, el("tr", {}, ...["runs.when", "runs.bill", "runs.result", "runs.txs"].map((k) => el("th", { text: tr(k) })))));
  const body = el("tbody");
  for (const x of rows) {
    const refused = x.steps.filter((s) => !s.ok);
    const closed = x.steps.some((s) => s.ok && /closes the mandate/.test(s.step));
    const res =
      closed && refused.length ? el("span", { class: "r-ok", text: tr("runs.paidRefused", { n: refused.length }) })
      : closed ? el("span", { class: "r-ok", text: tr("runs.closed") })
      : refused.length ? el("span", { class: "r-no", text: `${tr("runs.refused")} ×${refused.length}` })
      : el("span", { text: "–" });
    const txs = el("div", { class: "step-m" });
    for (const s of x.steps) {
      const h = s.tx ?? s.evmTx;
      if (h) txs.append(el("span", { class: s.ok ? "" : "r-no", title: stepName(s.step) }, txLink(h)));
    }
    body.append(
      el(
        "tr",
        {},
        el("td", { text: `${x.startedAt.slice(0, 16).replace("T", " ")} · ${tr(x.src === "live" ? "runs.live" : x.src === "scheduled" ? "runs.scheduled" : "runs.recorded")}` }),
        el("td", { text: tr(`runs.${x.bill}`) }),
        el("td", {}, res),
        el("td", {}, txs),
      ),
    );
  }
  table.append(body);
  $("#runs-list").replaceChildren(table);
}

document.addEventListener("DOMContentLoaded", async () => {
  const saved = store("imbang.lang");
  const initial = location.pathname.startsWith("/ms") ? "ms" : saved === "ms" || saved === "en" ? saved : navigator.language?.startsWith("ms") ? "ms" : "en";
  await loadLang(initial);
  $("#lang").addEventListener("click", async () => {
    await loadLang(state.lang === "ms" ? "en" : "ms");
    if (lastState) renderState(lastState);
    loadRuns();
    loadStats();
    loadSample();
  });
  for (const b of document.querySelectorAll("[data-run]")) b.addEventListener("click", () => press(b.dataset.run));
  $("#qx-go").addEventListener("click", qorexSign);
  $("#own-bill").addEventListener("input", () => state.model && ($("#own-count").textContent = tr("own.count", { n: $("#own-bill").value.length, max: state.model.billMaxChars })));
  refreshState();
  loadRuns();
  loadSample();
  loadStats();
  setInterval(() => {
    if (!state.job && document.visibilityState === "visible") refreshState();
  }, 30000);
});
