// crawl.mjs --checkout DIR --url URL --db DBURL --out DIR [--only REGEX] [--pages FILE] [--workers N] [--shallow] [--answers DIR]
// --answers: what an earlier crawl was told. The server is still asked, and what it says now is written down, but the
// page is given the earlier answer to the same question: so a clock or a job that moved on makes no page look different.
// --roles sales,warehouse: signed in with those, not as an admin, who may see and do everything.
// Opens every staff page (see routes.mjs) and, on each, every tab, button, menu and select it can
// reach, and writes what is on screen: a text form of the DOM, a screenshot and the RPC traffic.
// Nothing is ever saved: every write is answered with a failure before it reaches the server.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { atStart, holdCalls, stillness } from "./page.mjs";
import { routesOf } from "./routes.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : (process.argv[i + 1]?.startsWith("--") || process.argv[i + 1] === undefined ? true : process.argv[i + 1]); };
const checkout = arg("checkout"), url = arg("url"), db = arg("db"), out = arg("out");
const only = arg("only") ? new RegExp(arg("only")) : /./;
const workers = Number(arg("workers", 5)), shallow = Boolean(arg("shallow", false));
const routesFrom = arg("routes-from", checkout);
const require = createRequire(`${checkout}/apps/e2e/`);
const { chromium } = require("@playwright/test");

// What the app registers as a write never reaches the server, nor anything it does not register that isn't named as a read.
const reads = new Set(), saves = new Set();
for (const f of execFileSync("git", ["ls-files", "apps/web/src"], { cwd: checkout, encoding: "utf8", maxBuffer: 1e8 }).trim().split("\n"))
  if (/\.tsx?$/.test(f)) for (const m of readFileSync(`${checkout}/${f}`, "utf8").matchAll(/RlOneClient\s*\.(query|lookup|mutation)\(\s*"(\w+)"/g)) (m[1] === "mutation" ? saves : reads).add(m[2]);
const writes = { has: (tag) => saves.has(tag) || (!reads.has(tag) && !/^(page|list|get|search|find|count|preview|summar|latest|check)/.test(tag)) };
// A fixed moment of today (10:00 at the plant), so nothing on screen depends on when it ran.
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver" }).format(new Date());
const fixedTime = new Date(`${today}T18:00:00Z`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--disable-lcd-text", "--font-render-hinting=none", "--force-color-profile=srgb", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1"] });
const signIn = await browser.newContext();
const res = await signIn.request.post(`${url}/api/test/sign-in`, { data: { email: "zz-crawl@rlpackaging.ca", roles: String(arg("roles", "admin")).split(",") } });
if (!res.ok()) throw new Error(`sign in: ${res.status()} ${await res.text()}`);
const storageState = await signIn.storageState();
await signIn.close();
const cookie = storageState.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
/** Without the port, which differs between the two sites. */
const portless = (s) => s.replace(/(localhost|127\.0\.0\.1):\d+/g, "$1");
const ported = (s) => s.replace(/(https?:\/\/(?:localhost|127\.0\.0\.1))(?![:\w])/g, `$1:${new URL(url).port}`);
const earlier = arg("answers"), told = {};
const toldOn = (slug) => (told[slug] ??= earlier && existsSync(`${earlier}/${slug}.rpc.json`) ? JSON.parse(readFileSync(`${earlier}/${slug}.rpc.json`, "utf8")) : {});

/** In the page: the DOM as one line per element or text, without what differs run to run. */
const describe = () => {
  const ids = new Map();
  const isMade = (v) => /(^|\s)(radix-|«|_r_|:r)|_[rR]_/.test(v);
  const idOf = (v) => v.split(/\s+/).map((x) => { if (!isMade(x)) return x; if (!ids.has(x)) ids.set(x, `#${ids.size + 1}`); return ids.get(x); }).join(" ");
  const lines = [];
  const skip = new Set(["SCRIPT", "STYLE", "LINK", "NOSCRIPT", "TEMPLATE"]);
  const clean = (s) => s.replace(/\/assets\/([\w.-]+?)-[\w-]{8}\./g, "/assets/$1.").replace(/(https?:\/\/localhost):\d+/g, "$1").replace(/blob:[^"\s]+/g, "blob:");
  const walk = (node, depth) => {
    if (node.nodeType === 3) { const t = node.textContent.replace(/\s+/g, " "); if (t.trim()) lines.push("  ".repeat(depth) + JSON.stringify(t)); return; }
    if (node.nodeType !== 1 || skip.has(node.tagName) || node.dataset?.slot === "scroll-area-scrollbar") return;
    if (node.hasAttribute("data-sonner-toaster")) { for (const li of node.querySelectorAll("[data-sonner-toast]")) if (!li.seen && li.dataset.removed !== "true") lines.push(`${"  ".repeat(depth)}toast ${JSON.stringify(li.innerText.replace(/\s+/g, " ").trim())}`); return; }
    const attrs = [];
    for (const a of node.attributes) {
      let v = a.value;
      if (a.name === "class") v = [...new Set(v.split(/\s+/).filter(Boolean))].sort().join(" ");
      else if (a.name === "style") v = node.style.cssText;
      else if (a.name === "data-fit") { if (!ids.has(`fit ${v}`)) ids.set(`fit ${v}`, `fit${ids.size + 1}`); v = ids.get(`fit ${v}`); }
      else if (/^(id|for|name|href|aria-(labelledby|controls|describedby|owns|activedescendant)|data-radix-.*|list)$/.test(a.name)) v = idOf(v);
      // A button that isn't for saving a form, said or not.
      if (a.name === "type" && v === "button" && node.tagName === "BUTTON") continue;
      attrs.push(`${a.name}=${JSON.stringify(clean(v))}`);
    }
    if ("value" in node && /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName) && node.value !== node.getAttribute("value")) attrs.push(`.value=${JSON.stringify(node.value)}`);
    if (node.checked) attrs.push(".checked");
    lines.push(`${"  ".repeat(depth)}<${node.tagName.toLowerCase()}${attrs.length ? ` ${attrs.sort().join(" ")}` : ""}>`);
    if (node.tagName === "CANVAS") return;
    for (const c of node.childNodes) walk(c, depth + 1);
  };
  walk(document.body, 0);
  const made = new Map();
  return lines.join("\n").replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (u) => { if (!made.has(u)) made.set(u, `uuid${made.size + 1}`); return made.get(u); });
};

/** In the page: messages that were up before something is pressed are out of the picture. */
const clearToasts = () => { for (const li of document.querySelectorAll("[data-sonner-toast]")) { li.seen = true; li.style.setProperty("display", "none", "important"); } };

/** In the page: what can be pressed, each once by name within its section. */
const pressables = (scope) => {
  const root = scope === "overlay"
    ? [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter((d) => d.getAttribute("data-state") !== "closed").at(-1)
    : (document.querySelector('main, [data-slot="sidebar-inset"]') ?? document.body);
  if (!root) return [];
  const seen = new Map();
  const found = [];
  let sorted = false;
  const all = [...root.querySelectorAll('button, [role="combobox"], [role="tab"], summary, [aria-haspopup]')];
  for (const [index, el] of all.entries()) {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0 || el.disabled || el.getAttribute("aria-disabled") === "true") continue;
    if (el.hasAttribute("data-corner-close") || el.closest('[aria-hidden="true"]')) continue;
    if (scope !== "overlay" && el.closest('header:not(main header)') && !el.closest("main")) continue;
    if (el.closest("th")) { if (sorted) continue; sorted = true; }
    const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
    const kind = el.getAttribute("role") === "combobox" ? "combobox" : el.getAttribute("role") === "tab" ? "tab" : el.getAttribute("aria-haspopup") === "menu" ? "menu" : "button";
    if (/^(sign out|print|sort by|toggle sidebar|close)\b/i.test(name)) continue;
    // On every page alike: the home page's are enough.
    if (location.pathname !== "/" && /^(jump to|notifications)\b/i.test(name)) continue;
    const label = kind === "combobox" ? (el.getAttribute("aria-label") ?? (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent) ?? name) : name;
    const section = el.closest("section, [role=region], fieldset, [data-slot=card]")?.querySelector("h1,h2,h3,legend")?.textContent?.trim() ?? "";
    // A table's rows repeat their buttons: the first of each is enough. Numbers and codes vary by row.
    const key = `${kind}|${section}|${label.replace(/[A-Z]{2,}[\w-]*\d[\w-]*|\d[\d,.]*/g, "#").slice(0, 60)}`;
    const inRow = Boolean(el.closest("td, li"));
    const rowKey = inRow ? `${kind}|${section}|row|${el.closest("td")?.cellIndex ?? ""}|${[...(el.closest("td, li")?.querySelectorAll("button") ?? [])].indexOf(el)}` : key;
    if (seen.has(key) || seen.has(rowKey)) continue;
    seen.set(key, 1); seen.set(rowKey, 1);
    found.push({ index, kind, key: key.replace(/[^\w#|]+/g, "-") });
  }
  return found.slice(0, 40);
};
const SELECTOR = 'button, [role="combobox"], [role="tab"], summary, [aria-haspopup]';

const slugOf = (route) => route.replace(/^\//, "").replace(/[^\w]+/g, "-") || "home";
const pages = arg("pages") ? new Set(JSON.parse(readFileSync(arg("pages"), "utf8"))) : null;
const routes = (await routesOf(routesFrom, db)).filter((r) => only.test(r) && (!pages || pages.has(slugOf(r))));
const [part, parts] = String(arg("shard", "1/1")).split("/").map(Number);
const queue = routes.filter((_, i) => i % parts === part - 1).map((route) => ({ route }));
let busy = 0;
const summary = [], names = {}, callsOf = {}, errorsOf = {};
let states = 0, opens = 0; const spent = {}; const timed = async (k, f) => { const t = performance.now(); try { return await f(); } finally { spent[k] = (spent[k] ?? 0) + performance.now() - t; } };

async function worker() {
  const context = await browser.newContext({ storageState, viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", timezoneId: "America/Vancouver", locale: "en-CA", acceptDownloads: true, serviceWorkers: "block", baseURL: url });
  await context.addInitScript(atStart);
  for (;;) {
    const unit = queue.shift();
    if (unit === undefined) { if (busy === 0) break; await new Promise((r) => setTimeout(r, 100)); continue; }
    busy++;
    const { route } = unit;
    const slug = slugOf(route);
    const page = await context.newPage();
    // Nothing here is worth the half minute Playwright waits by itself: a menu that didn't come back cost 90 s an item.
    page.setDefaultTimeout(5000); page.setDefaultNavigationTimeout(30000);
    const errors = (errorsOf[slug] ??= []), calls = (callsOf[slug] ??= new Map());
    let pending = 0, traffic = 0, files = 0;
    const isFile = (r) => /^\/assets\//.test(new URL(r.url()).pathname);
    page.on("request", (r) => { if (isFile(r)) files++; });
    for (const over of ["requestfinished", "requestfailed"]) page.on(over, (r) => { if (isFile(r)) files--; });
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 300)));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(m.text())) errors.push(m.text().slice(0, 300)); });
    page.on("dialog", (d) => d.accept().catch(() => {}));
    await page.clock.setFixedTime(fixedTime);
    // What the browser remembers (the floor's last machine, a sort) is from this page alone, not from whichever came before.
    // What a page remembers (figures hidden, columns kept) must not reach the next opening: a button pressed in one
    // of the two and not in the other would turn every later state of that page inside out.
    await page.addInitScript(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* no storage here */ } });
    let sink = calls;
    await holdCalls(context, page, url, async ({ raw, requests, send, answer }) => {
      pending++; traffic++; const into = sink;
      try {
        const blocked = requests.filter((m) => m._tag === "Request" && writes.has(m.tag));
        const rest = requests.filter((m) => !(m._tag === "Request" && writes.has(m.tag)));
        for (const m of blocked) { const k = portless(`WRITE ${m.tag} ${JSON.stringify(m.payload)}`); into.set(k, (into.get(k) ?? 0) + 1); }
        const fake = blocked.map((m) => JSON.stringify({ _tag: "Exit", requestId: m.id, exit: { _tag: "Failure", cause: [{ _tag: "Die", defect: { name: "Error", message: "Something went wrong on the server." } }] } }));
        if (!rest.some((m) => m._tag === "Request")) return await answer(200, "application/ndjson", `${fake.join("\n")}\n`);
        const { status, type, body } = await send(cookie, rest.length === 1 && !raw.includes("\n") ? raw : `${rest.map((m) => JSON.stringify(m)).join("\n")}\n`);
        const byId = new Map(rest.filter((m) => m._tag === "Request").map((m) => [String(m.id), m]));
        const isList = body.trim().startsWith("["), lines = isList ? JSON.parse(body) : body.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
        let swapped = false;
        for (const m of lines) {
          const q = byId.get(String(m.requestId));
          if (!q || m._tag !== "Exit") continue;
          const key = portless(`${q.tag} ${JSON.stringify(q.payload)}`), before = toldOn(slug)[key];
          into.set(key, portless(JSON.stringify(m.exit)));
          if (typeof before === "string" && before !== into.get(key)) { m.exit = JSON.parse(ported(before)); swapped = true; }
        }
        const give = !swapped ? body : isList ? JSON.stringify(lines) : `${lines.map((m) => JSON.stringify(m)).join("\n")}\n`;
        await answer(status, type, fake.length ? `${give.trimEnd()}\n${fake.join("\n")}\n` : give);
      } finally { pending--; }
    });
    const settle = async (max = 25000) => {
      const end = Date.now() + max;
      let quiet = 0, last = -1;
      while (Date.now() < end) {
        const size = await page.evaluate(stillness).catch(() => -1);
        if (pending === 0 && files <= 0 && size >= 0 && size === last) { if (++quiet >= 2) return; } else quiet = 0;
        last = size;
        await page.waitForTimeout(50);
      }
    };
    const open = (tab) => timed("open", async () => { opens++;
      // Cookies too: "Hide figures" and a column left out are kept in one.
      await context.clearCookies(); await context.addCookies(storageState.cookies);
      await page.goto(route, { waitUntil: "load" });
      await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}" });
      await page.locator("h1, [data-slot=sidebar-inset]").first().waitFor({ timeout: 10000 }).catch(() => {});
      await settle();
      // What the page fetches once it has nothing better to do (dialogs) comes in before anything is pressed.
      await page.evaluate(() => new Promise((done) => requestIdleCallback(() => setTimeout(done, 30), { timeout: 3000 }))).catch(() => {});
      await settle(5000);
      if (tab !== undefined) { await page.locator(SELECTOR).nth(0).waitFor(); await press(tab); }
    });
    const main = () => page.locator('main, [data-slot="sidebar-inset"]').first();
    /** Does something and waits. What the page then asked for counts as this page's, unless it went to another. */
    const act = async (does, max) => {
      await page.evaluate(clearToasts);
      const from = new URL(page.url()).pathname, asked = (sink = new Map());
      try { await does(); await settle(max); } finally {
        sink = calls;
        if (new URL(page.url()).pathname === from) for (const [k, v] of asked) calls.set(k, typeof v === "number" ? (calls.get(k) ?? 0) + v : v);
      }
    };
    const press = (p) => timed("press", () => act(() => main().locator(SELECTOR).nth(p.index).click({ timeout: 2500 }), 8000));
    const taken = (names[slug] ??= new Set());
    const snap = (state) => timed("snap", async () => {
      let name = `${slug}__${state}`.replace(/[^\w#|]+/g, "-").replace(/[#|]+/g, "_").slice(0, 180);
      while (taken.has(name)) name += "+";
      taken.add(name); states++;
      writeFileSync(`${out}/${name}.html`, await page.evaluate(describe));
      if (!shallow || state === "page") writeFileSync(`${out}/${name}.png`, await page.screenshot({ animations: "disabled", caret: "hide" }));
    });
    const overlay = () => page.evaluate(() => [...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]')].some((d) => d.getAttribute("data-state") !== "closed"));
    const closeAll = () => timed("close", async () => {
      for (let i = 0; i < 4 && (await overlay()); i++) {
        await page.keyboard.press("Escape"); await page.waitForTimeout(60);
        const discard = page.getByRole("button", { name: "Discard", exact: true });
        if (await discard.count()) await discard.first().click({ timeout: 1000 }).catch(() => {});
        await page.waitForTimeout(40);
      }
      return !(await overlay());
    });
    /** Inside an open dialog: each select's choices, then the save button with nothing filled in. */
    const inDialog = (state) => timed("dialog", async () => {
      const box = page.locator('[role="dialog"]:not([data-state=closed]),[role="alertdialog"]:not([data-state=closed])').last();
      if (!(await box.count())) return;
      for (const p of (await page.evaluate(pressables, "overlay")).filter((x) => x.kind === "combobox").slice(0, 8)) {
        try { await act(() => box.locator(SELECTOR).nth(p.index).click({ timeout: 1200 }), 1200); await snap(`${state}__${p.key}`); await page.keyboard.press("Escape"); await page.waitForTimeout(50); } catch { errors.push(`could not open ${state} ${p.key}`); }
      }
      const save = box.locator('button[type="submit"]:not([disabled]), [data-slot$="-footer"] button[data-variant="default"]:not([disabled]), [data-slot$="-footer"] button[data-variant="destructive"]:not([disabled])').last();
      if (await save.count()) { try { await act(() => save.click({ timeout: 1200 }), 2500); await snap(`${state}__saved`); } catch { /* covered by something */ } }
    });
    try {
      if (unit.list === undefined) {
        await open(unit.tab);
        await snap(unit.tab ? unit.tab.key : "page");
        if (!shallow) {
          const all = await page.evaluate(pressables, "main");
          if (unit.tab === undefined) for (const tab of all.filter((p) => p.kind === "tab")) queue.unshift({ route, tab });
          const list = all.filter((p) => p.kind !== "tab");
          for (let i = 0; i < list.length; i += 5) queue.unshift({ route, tab: unit.tab, list: list.slice(i, i + 5), part: i / 5 });
        }
      } else {
        const tab = unit.tab, tabName = tab === undefined ? "" : `${tab.key}__`;
        await open(tab);
        const rest = await page.evaluate(() => document.body.innerText.length);
        for (const p of unit.list) {
          const before = page.url();
          try { await press(p); } catch { continue; }
          const state = `${tabName}${p.key}`;
          if (new URL(page.url()).pathname !== new URL(before).pathname) { await snap(`${state}__went`); if (p !== unit.list.at(-1)) await open(tab); continue; }
          await snap(state);
          if (p.kind === "menu") {
            const menu = page.getByRole("menuitem"), items = await menu.count();
            for (let i = 0; i < Math.min(items, 20); i++) {
              // What the last item did may have closed the menu, or moved its button: press again, else open the page again.
              if ((await menu.count()) <= i) { await closeAll(); await press(p).catch(() => {}); }
              if ((await menu.count()) <= i) { await open(tab); await press(p).catch(() => {}); }
              if ((await menu.count()) <= i) continue;
              const item = menu.nth(i);
              const [text, off, href] = await item.evaluate((el) => [el.textContent, el.getAttribute("aria-disabled"), el.getAttribute("href")], null, { timeout: 1000 }).catch(() => ["", "true", null]);
              const label = (text ?? "").trim().slice(0, 40);
              // A link says where it goes in the menu's own picture, and that page is opened on its own.
              if (/sign out|print/i.test(label) || off === "true" || href?.startsWith("/")) continue;
              try { await timed("item", () => act(() => item.click({ timeout: 1200 }), 3000)); } catch { continue; }
              await snap(`${state}__${label}`);
              if (new URL(page.url()).pathname !== new URL(before).pathname) await open(tab);
              else { await inDialog(`${state}__${label}`); if (!(await closeAll())) await open(tab); }
              if (i + 1 < items) await press(p).catch(() => {});
            }
          } else if (p.kind !== "combobox") await inDialog(state);
          const clean = (await closeAll()) && page.url() === before && (await page.evaluate(() => document.body.innerText.length)) === rest;
          if (!clean && p !== unit.list.at(-1)) await open(tab);
        }
      }
    } catch (e) { errors.push(`CRAWL ${String(e.message).split("\n")[0]}`); }
    busy--;
    await page.close();
  }
  await context.close();
}
const started = Date.now();
await Promise.all(Array.from({ length: workers }, worker));
await browser.close();
writeFileSync(`${out}/pages.json`, JSON.stringify(routes.map(slugOf)));
for (const [slug, calls] of Object.entries(callsOf)) writeFileSync(`${out}/${slug}.rpc.json`, JSON.stringify(Object.fromEntries([...calls].sort()), null, 1));
for (const [slug, errors] of Object.entries(errorsOf)) writeFileSync(`${out}/${slug}.errors.txt`, [...new Set(errors)].sort().join("\n"));
console.log(`${routes.length} pages, ${states} states, ${((Date.now() - started) / 1000).toFixed(0)} s, ${Object.values(errorsOf).filter((e) => e.length).length} pages with errors logged; ${opens} opens; ${Object.entries(spent).map(([k, v]) => `${k} ${(v / 1000).toFixed(0)}s`).join(", ")}`);
