// start.mjs --checkout DIR --was URL --yours URL [--routes /,/orders] [--runs 7] [--slow 4]: how long a page takes to open, by the
// code before the trim and by yours, turn about: script and main-thread time, and when it is drawn. "first" is with nothing
// cached (the first time after a deploy), "again" is a page opened before, as a new tab or a refresh. Then, for each page,
// which files the script time of a first opening goes to. --functions format,index: of those files, by function, as a build
// that keeps names tells them (NAMES=1 remote.sh start …), and nothing else is timed. --functions fits: how often each table
// is fitted to its width while the page opens, and why.
import { createRequire } from "node:module";
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const { chromium } = createRequire(`${arg("checkout")}/apps/e2e/`)("@playwright/test");
const sites = { was: arg("was"), yours: arg("yours") }, runs = Number(arg("runs", 7)), slow = Number(arg("slow", 4));
const browser = await chromium.launch();
const med = (x) => [...x].sort((a, b) => a - b)[x.length >> 1];
const state = {};
for (const [who, url] of Object.entries(sites)) {
  const c = await browser.newContext();
  await c.request.post(`${url}/api/test/sign-in`, { data: { email: "zz-crawl@rlpackaging.ca", roles: ["admin"] } });
  state[who] = await c.storageState(); await c.close();
}
const fresh = (who) => browser.newContext({ storageState: state[who], viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
const open = async (context, who, route, rate, profile) => {
  const page = await context.newPage(), cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable"); if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  let bytes = 0, files = 0;
  cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; files++; }); await cdp.send("Network.enable");
  if (profile) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); }
  const t = performance.now();
  await page.goto(sites[who] + route, { waitUntil: "commit" });
  await page.waitForFunction(() => document.querySelector("h1") && !document.querySelector('[aria-busy="true"], [data-slot="skeleton"]'), null, { timeout: 60000, polling: 50 }).catch(() => {});
  const drawn = performance.now() - t;
  const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
  const r = { drawn, script: m.ScriptDuration * 1000, main: m.TaskDuration * 1000, kB: bytes / 1000, files };
  if (profile) r.profile = (await cdp.send("Profiler.stop")).profile;
  await page.close(); return r;
};
const turns = function* (n) { for (let i = 0; i < n; i++) for (const who of i % 2 ? ["was", "yours"] : ["yours", "was"]) yield [i, who]; };
const routes = arg("routes", "/").split(","), inFiles = arg("functions", "").split(",").filter(Boolean);
if (inFiles[0] === "fits") {
  for (const route of routes) for (const who of ["was", "yours"]) for (const how of ["first", "again"]) {
    const c = await fresh(who);
    await c.addInitScript(() => {
      window.fits = []; const remove = Element.prototype.removeAttribute, set = Element.prototype.setAttribute; let effect = "";
      const now = (box) => ({ at: Math.round(performance.now()), table: box.querySelector("table")?.getAttribute("aria-label") ?? box.querySelector("th")?.textContent, rows: box.querySelectorAll("tbody > tr").length, words: box.querySelector("tbody")?.textContent.length, heads: box.querySelectorAll("th").length, room: box.clientWidth, wide: box.scrollWidth, fonts: [...document.fonts].filter((f) => f.status === "loaded").length, name: box.dataset.fit });
      Element.prototype.removeAttribute = function (k) { if (k === "data-fit-scrolls" && this.dataset?.fit) { const w = now(this), t = performance.now(); w.t = t; window.fits.push(w); queueMicrotask(() => { w.took = Math.round(performance.now() - t); }); } return remove.call(this, k); };
    });
    if (how === "again") { const r = await open(c, who, route, 1); void r; }
    const page = await c.newPage(); await page.goto(sites[who] + route, { waitUntil: "commit" });
    await page.waitForFunction(() => document.querySelector("h1") && !document.querySelector('[aria-busy="true"], [data-slot="skeleton"]'), null, { timeout: 60000, polling: 50 }).catch(() => {}); await page.waitForTimeout(3000);
    console.log(`\n${route} ${who} ${how}:`); for (const f of await page.evaluate(() => window.fits)) console.log(`  ${String(f.at).padStart(6)} ms  ${f.name} ${String(f.table).slice(0, 30)}: ${f.rows} rows, ${f.words} letters, ${f.heads} headings, room ${f.room}, wide ${f.wide}, ${f.fonts} fonts${f.took ? `, till the next task ${f.took} ms` : ""}`);
    await c.close();
  }
  await browser.close(); process.exit(0);
}
if (inFiles.length) {
  for (const route of routes) for (const file of inFiles) {
    const sums = { was: new Map(), yours: new Map() }, whole = { was: 0, yours: 0 }, n = runs;
    for (const [i, who] of turns(n + 1)) {
      const c = await fresh(who), { profile } = await open(c, who, route, 1, true); await c.close();
      if (!i) continue;
      // A function's own time, and that of what the engine ran for it (its name in brackets), by the script that holds it.
      const of = new Map(profile.nodes.map((x) => [x.id, x.callFrame.url.split("/").pop().startsWith(`${file}-`) ? `${x.callFrame.functionName || "(no name)"}` : null]));
      profile.samples.forEach((id, k) => { const f = of.get(id); if (f) { sums[who].set(f, (sums[who].get(f) ?? 0) + profile.timeDeltas[k] / 1000 / n); whole[who] += profile.timeDeltas[k] / 1000 / n; } });
    }
    console.log(`\n${route}, ${file}: ms by function, ${whole.was.toFixed(1)} → ${whole.yours.toFixed(1)}`);
    const keys = [...new Set([...sums.was.keys(), ...sums.yours.keys()])], d = (k) => (sums.yours.get(k) ?? 0) - (sums.was.get(k) ?? 0);
    for (const [title, list] of [["the largest", keys.sort((a, b) => Math.max(sums.was.get(b) ?? 0, sums.yours.get(b) ?? 0) - Math.max(sums.was.get(a) ?? 0, sums.yours.get(a) ?? 0)).slice(0, 45)], ["changed most", [...keys].sort((a, b) => Math.abs(d(b)) - Math.abs(d(a))).slice(0, 45)]]) {
      console.log(` ${title}:`); for (const k of list) console.log(`  ${(sums.was.get(k) ?? 0).toFixed(2).padStart(7)} → ${(sums.yours.get(k) ?? 0).toFixed(2).padStart(7)}  ${k}`);
    }
  }
  await browser.close(); process.exit(0);
}
console.log(`${"page".padEnd(22)} ${"cpu".padEnd(4)} ${"".padEnd(6)}${["drawn ms", "scripts run ms", "main thread ms", "kB sent", "files"].map((x) => x.padStart(20)).join("")}   (before → now, middle of ${runs})`);
for (const route of routes) for (const rate of [1, slow]) {
  const line = (how, got) => { const cell = (k) => `${med(got.was.map((r) => r[k])).toFixed(0)} → ${med(got.yours.map((r) => r[k])).toFixed(0)}`.padStart(20); console.log(`${route.padEnd(22)} ${`${rate}x`.padEnd(4)} ${how.padEnd(6)}${["drawn", "script", "main", "kB", "files"].map(cell).join("")}`); };
  const first = { was: [], yours: [] };
  for (const [i, who] of turns(runs + 1)) { const c = await fresh(who); const r = await open(c, who, route, rate); if (i) first[who].push(r); await c.close(); }
  line("first", first);
  const again = { was: [], yours: [] }, kept = { was: await fresh("was"), yours: await fresh("yours") };
  for (const [i, who] of turns(runs + 3)) { const r = await open(kept[who], who, route, rate); if (i > 2) again[who].push(r); }
  line("again", again); await kept.was.close(); await kept.yours.close();
}
// Self time by file, a file's hash left out, and by what the engine does itself.
for (const route of routes) {
  const sums = { was: new Map(), yours: new Map() }, n = 5;
  for (const [, who] of turns(n)) {
    const c = await fresh(who), { profile } = await open(c, who, route, 1, true); await c.close();
    const of = new Map(profile.nodes.map((x) => { const u = x.callFrame.url, f = x.callFrame.functionName; return [x.id, u ? u.replace(/^.*\//, "").replace(/\?.*$/, "").replace(/-[\w-]{8}\.js$/, ".js") || "the page itself" : /^\((idle|root)\)$/.test(f) ? null : f || "(other)"]; }));
    profile.samples.forEach((id, i) => { const k = of.get(id); if (k) sums[who].set(k, (sums[who].get(k) ?? 0) + profile.timeDeltas[i] / 1000 / n); });
  }
  const total = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  console.log(`\n${route}: ms by file, ${total(sums.was).toFixed(0)} → ${total(sums.yours).toFixed(0)}`);
  for (const k of [...new Set([...sums.was.keys(), ...sums.yours.keys()])].sort((a, b) => Math.max(sums.was.get(b) ?? 0, sums.yours.get(b) ?? 0) - Math.max(sums.was.get(a) ?? 0, sums.yours.get(a) ?? 0)).slice(0, Number(arg("top", 28)))) console.log(`  ${(sums.was.get(k) ?? 0).toFixed(1).padStart(7)} → ${(sums.yours.get(k) ?? 0).toFixed(1).padStart(7)}  ${k}`);
}
await browser.close();
