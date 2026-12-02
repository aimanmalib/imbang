// Captures the video's screens from the live site at 1920x1080. The two runs are replayed from the job records of real
// testnet runs (web/e2e/fixtures/job-*.json, taken from the site's own /api/job answers), so no new transactions are sent.
// Run from the repo root: node video/tangkap/tangkap.mjs
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
const base = process.env.IMBANG_URL ?? "https://imbang.sasateguh.com";
const out = "video/assets/shots";
const job = (k) => readFileSync(`web/e2e/fixtures/job-${k}.json`, "utf8");
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
const ids = { offset: "0296e645-fdd6-4661-8d5b-42208ec9e018", attack: "7af255c2-3761-499a-aac6-39f12c6d889a" };
for (const k of ["offset", "attack"]) await p.route(`**/api/run?kind=${k}`, (r) => r.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ id: ids[k] }) }));
await p.route("**/api/job/*", (r) => r.fulfill({ contentType: "application/json", body: job(r.request().url().includes(ids.offset) ? "offset" : "attack") }));
await p.goto(base + "/", { waitUntil: "networkidle" });
await p.addStyleTag({ content: ".top{position:static} html{font-size:18px} body{zoom:1.25}" });
await p.waitForTimeout(1500);
await p.screenshot({ path: `${out}/hero.png` });
await p.locator("#limits").scrollIntoViewIfNeeded();
await p.locator("#limits").screenshot({ path: `${out}/limits.png` });
await p.locator("#how .cards2").screenshot({ path: `${out}/mandate-bill.png` });
await p.getByRole("button", { name: "Run the agent" }).click();
await p.waitForSelector("#run-status.done"); await p.waitForTimeout(600);
await p.locator("#run").screenshot({ path: `${out}/run-offset.png` });
await p.getByRole("button", { name: "Send the poisoned bill" }).click();
await p.waitForSelector("#steps li.no >> nth=1"); await p.waitForTimeout(600);
await p.locator("#run").screenshot({ path: `${out}/run-attack.png` });
await b.close();
console.log("shots saved");
