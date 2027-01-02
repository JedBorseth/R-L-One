// diff.mjs BASE_DIR HEAD_DIR --checkout DIR [--max N] [--differs FILE]: what the two crawls show differently.
// --differs writes the pages with any difference to a file.
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const [a, b] = process.argv.slice(2);
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const max = Number(arg("max", 12)), width = Number(arg("width", 260));
const require = createRequire(`${arg("checkout")}/apps/e2e/`);
const core = require.resolve("@playwright/test");
const { PNG } = createRequire(core)("playwright-core/lib/utilsBundle");
// Only the pages the second crawl opened are compared.
const opened = existsSync(`${b}/pages.json`) ? new Set(JSON.parse(readFileSync(`${b}/pages.json`, "utf8"))) : null;
const files = (d, ext) => new Set(readdirSync(d).filter((f) => f.endsWith(ext) && (!opened || opened.has(f.endsWith(".html") || f.endsWith(".png") ? f.split("__")[0] : f.slice(0, -ext.length)))));
const A = files(a, ".html"), B = files(b, ".html");
/** The lines that differ, by longest common subsequence over a trimmed window. */
const lineDiff = (x, y) => {
  let s = 0; while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0; while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const p = x.slice(s, x.length - e), q = y.slice(s, y.length - e);
  if (p.length * q.length > 4e6) return [...p.slice(0, 30).map((l) => `- ${l}`), ...q.slice(0, 30).map((l) => `+ ${l}`)];
  const t = Array.from({ length: p.length + 1 }, () => new Uint32Array(q.length + 1));
  for (let i = p.length - 1; i >= 0; i--) for (let j = q.length - 1; j >= 0; j--) t[i][j] = p[i] === q[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const o = []; let i = 0, j = 0;
  while (i < p.length || j < q.length) {
    if (i < p.length && j < q.length && p[i] === q[j]) { i++; j++; }
    else if (j >= q.length || (i < p.length && t[i + 1][j] >= t[i][j + 1])) o.push(`- ${p[i++]}`);
    else o.push(`+ ${q[j++]}`);
  }
  return o;
};
const pixels = (f) => {
  const pa = `${a}/${f}`, pb = `${b}/${f}`;
  if (!existsSync(pa) || !existsSync(pb)) return 0;
  const ra = readFileSync(pa), rb = readFileSync(pb);
  if (ra.equals(rb)) return 0;
  const x = PNG.sync.read(ra), y = PNG.sync.read(rb);
  if (x.width !== y.width || x.height !== y.height) return -1;
  let n = 0;
  for (let i = 0; i < x.data.length; i += 4) if (Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i + 1] - y.data[i + 1]) + Math.abs(x.data[i + 2] - y.data[i + 2]) > 24) n++;
  return n;
};
const missing = [...A].filter((f) => !B.has(f)), added = [...B].filter((f) => !A.has(f));
/** Renamed classes that say the same: a table cell's padding (styles.css, `.cell`). */
const SAME = new Set(["px-(--row-px)", "first:pl-(--row-px-edge)", "last:pr-(--row-px-edge)", "cell", "condensed"]);
const plain = (html) => html.replace(/class="([^"]*)"/g, (_, c) => `class="${c.split(/\s+/).filter((w) => !SAME.has(w)).join(" ")}"`); // renamed classes
const dom = new Map(), look = [];
for (const f of [...A].filter((x) => B.has(x))) {
  const [x, y] = [a, b].map((d) => plain(readFileSync(`${d}/${f}`, "utf8")));
  const px = pixels(f.replace(/html$/, "png"));
  if (px < 0 || px > 20) look.push([f.replace(/\.html$/, ""), px]);
  if (x !== y) { const d = lineDiff(x.split("\n"), y.split("\n")).map((l) => l.replace(/^([-+]) +/, "$1 ").slice(0, width)); const key = d.slice(0, 60).join("\n"); (dom.get(key) ?? dom.set(key, []).get(key)).push([f.replace(/\.html$/, ""), px]); }
}
const rpc = [];
/** A moment of this run says nothing, and nor does an id a tab made up. */
const still = (s) => s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "id").replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, (t) => Math.abs(Date.now() - Date.parse(t)) < 7200e3 ? "now" : t);
for (const f of files(a, ".rpc.json")) {
  if (!existsSync(`${b}/${f}`)) continue;
  const [x, y] = [a, b].map((d) => Object.fromEntries(Object.entries(JSON.parse(readFileSync(`${d}/${f}`, "utf8"))).map(([k, v]) => [still(k), v])));
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (!(k in y)) rpc.push(`${f.replace(".rpc.json", "")}: no longer calls ${k.slice(0, width)}`);
    else if (!(k in x)) rpc.push(`${f.replace(".rpc.json", "")}: now also calls ${k.slice(0, width)}`);
    else if (!k.startsWith("WRITE ") && still(x[k]) !== still(y[k])) { const i = [...x[k]].findIndex((c, n) => c !== y[k][n]); rpc.push(`${f.replace(".rpc.json", "")}: another answer to ${k.slice(0, 120)}\n      was …${x[k].slice(Math.max(0, i - 60), i + 60)}\n      now …${y[k].slice(Math.max(0, i - 60), i + 60)}`); }
  }
}
const errs = [];
for (const f of files(b, ".errors.txt")) { const x = existsSync(`${a}/${f}`) ? new Set(readFileSync(`${a}/${f}`, "utf8").split("\n")) : new Set(); for (const l of readFileSync(`${b}/${f}`, "utf8").split("\n")) if (l && !x.has(l)) errs.push(`${f.replace(".errors.txt", "")}: ${l}`); }
const say = (title, list) => { if (list.length) { console.log(`\n## ${title}: ${list.length}`); for (const l of list.slice(0, max)) console.log(`  ${l}`); if (list.length > max) console.log(`  … ${list.length - max} more`); } };
say("States only the base has (a button gone, renamed, or a click that failed)", missing);
say("States only the new one has", added);
say("New errors in the browser", errs);
say("Calls to the server", rpc);
const kinds = [...dom].sort((x, y) => y[1].length - x[1].length);
console.log(`\n## Different DOM: ${kinds.reduce((n, k) => n + k[1].length, 0)} states, ${kinds.length} kinds`);
for (const [d, at] of kinds.slice(0, max)) { console.log(`\n  ${at.length}× e.g. ${at.slice(0, 3).map(([f, px]) => `${f} (${px} px)`).join(", ")}`); for (const l of d.split("\n").slice(0, 16)) console.log(`    ${l}`); }
const same = look.filter(([f]) => ![...dom.values()].some((v) => v.some(([g]) => g === f)));
say("Same DOM, other pixels", same.map(([f, px]) => `${f}: ${px} px`));
console.log(`\n${A.size} states compared. Look different: ${look.length}.`);
if (arg("differs")) {
  const pageOf = (f) => f.split(/__|: /)[0].replace(/\.html$/, "");
  writeFileSync(arg("differs"), JSON.stringify([...new Set([...missing, ...added, ...errs, ...rpc, ...same.map(([f]) => f), ...[...dom.values()].flat().map(([f]) => f)].map(pageOf))].sort()));
}
