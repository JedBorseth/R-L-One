// waves.mjs --checkout DIR --url URL --db DBURL [--only REGEX] [--workers N] [--out FILE]: how many round trips, one
// after another, each page needs before it stops loading, opened afresh and then clicked to from another page.
// Every answer is held back 400 ms, so calls made together land together.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { atStart, holdCalls, stillness } from "./page.mjs";
import { routesOf } from "./routes.mjs";
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const require = createRequire(`${arg("checkout")}/apps/e2e/`);
const { chromium } = require("@playwright/test");
const url = arg("url"), only = new RegExp(arg("only", ".")), HOLD = 400;
const routes = (await routesOf(arg("checkout"), arg("db"))).filter((r) => only.test(r) && !/print|packing-slip|\/tag/.test(r));
const browser = await chromium.launch();
const c0 = await browser.newContext();
await c0.request.post(`${url}/api/test/sign-in`, { data: { email: "zz-crawl@rlpackaging.ca", roles: ["admin"] } });
const storageState = await c0.storageState();
const rows = [], queue = [...routes];
const cookie = storageState.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
await Promise.all(Array.from({ length: Number(arg("workers", 4)) }, async () => {
  for (let route; (route = queue.shift()); ) {
    const context = await browser.newContext({ storageState, viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    await context.addInitScript(atStart);
    const page = await context.newPage();
    let calls = [], pending = 0;
    await holdCalls(context, page, url, async ({ requests, send, answer }) => {
      const at = performance.now(), into = calls; pending++;
      const asked = requests.filter((m) => m._tag === "Request").map((m) => `${m.tag} ${JSON.stringify(m.payload)}`);
      try { const { status, type, body } = await send(cookie); await new Promise((f) => setTimeout(f, HOLD)); await answer(status, type, body); } finally { into.push({ asked, start: at, end: performance.now() }); pending--; }
    });
    const settle = async () => { for (let quiet = 0, n = 0; quiet < 6 && n < 250; n++) { await page.waitForTimeout(100); quiet = pending === 0 && (await page.evaluate(stillness).catch(() => -1)) >= 0 ? quiet + 1 : 0; } };
    // The longest chain of calls, each begun after another had been answered.
    const waves = (from) => {
      const mine = calls.filter((c) => !c.asked.every((a) => /^(listNotifications|getMyPreferences|listPageEditors)/.test(a))).sort((a, b) => a.start - b.start);
      for (const c of mine) c.depth = 1 + Math.max(0, ...mine.filter((x) => x.end <= c.start + 5).map((x) => x.depth ?? 0));
      const depth = Math.max(0, ...mine.map((c) => c.depth));
      return { depth, ms: mine.length ? Math.round(Math.max(...mine.map((c) => c.end)) - from) : 0, calls: mine.reduce((n, c) => n + c.asked.length, 0), waves: Array.from({ length: depth }, (_, i) => mine.filter((c) => c.depth === i + 1).flatMap((c) => c.asked)) , ended: Object.fromEntries(mine.flatMap((c) => c.asked.map((a) => [a, [c.depth, Math.round(c.start - from), Math.round(c.end - from)]]))) };
    };
    const row = { route };
    try {
      const t0 = performance.now();
      await page.goto(url + route, { waitUntil: "load" }); await settle(); row.open = waves(t0);
      // And by a click from a page that shares nothing with it, as the app goes: no reload, no hover.
      await page.goto(`${url}/setup/holidays`, { waitUntil: "load" }); await settle(); calls = [];
      const t1 = performance.now();
      await page.evaluate((to) => { const a = Object.assign(document.createElement("a"), { href: to }); window.__TSR_ROUTER__ ? window.__TSR_ROUTER__.navigate({ href: to }) : (history.pushState({}, "", to), dispatchEvent(new PopStateEvent("popstate"))); return a.href; }, route);
      await settle(); row.click = waves(t1);
    } catch (e) { row.error = String(e).slice(0, 120); }
    await context.close(); rows.push(row);
  }
}));
await browser.close();
writeFileSync(arg("out", "/dev/null"), JSON.stringify(rows, null, 1));
console.log(`${rows.length} pages`);
