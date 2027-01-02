// node measure.mjs [--base REF] <area or paths…>: lines of code, comments and tokens, now against REF
// (default: where this branch left origin/trim/base). With an area (areas.mjs): the whole area, in per cent.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { AREAS, filesOf } from "./areas.mjs";
import { ts } from "./codemods/lib.mjs";
const args = process.argv.slice(2);
const i = args.indexOf("--base");
const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1e9 });
const started = () => { for (const ref of ["origin/trim/base", "origin/main"]) try { return execFileSync("git", ["merge-base", "HEAD", ref], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* next */ } throw new Error("no base: git fetch origin trim/base"); };
const base = i >= 0 ? args.splice(i, 2)[1] : started();
const paths = args.length ? args : ["."];
const classify = (text, tsx) => {
  const r = { lines: 0, code: 0, comment: 0, blank: 0, tokens: 0 };
  const lines = text.split("\n"); if (lines.at(-1) === "") lines.pop();
  r.lines = lines.length;
  const has = new Uint8Array(lines.length);
  const starts = [0]; for (let k = 0; k < text.length; k++) if (text[k] === "\n") starts.push(k + 1);
  const lineOf = (p) => { let a = 0, b = starts.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (starts[m] <= p) a = m; else b = m - 1; } return a; };
  const sf = ts.createSourceFile(tsx ? "x.tsx" : "x.ts", text, ts.ScriptTarget.Latest, false, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const walk = (n) => {
    let kids = 0; ts.forEachChild(n, (c) => { kids++; walk(c); });
    if (kids === 0 && n.end > n.pos) { r.tokens++; const s = n.getStart ? n.getStart(sf) : n.pos; for (let l = lineOf(s); l <= lineOf(Math.max(s, n.end - 1)) && l < has.length; l++) has[l] = 1; }
  };
  walk(sf);
  let block = false;
  for (const [k, line] of lines.entries()) {
    const t = line.trim();
    if (t === "") r.blank++;
    else if (!has[k] && (block || /^(\/\/|\/\*|\*|\{\/\*)/.test(t))) { r.comment++; if (/\/\*/.test(t)) block = true; if (/\*\//.test(t)) block = false; }
    else r.code++;
  }
  return r;
};
if (args.length === 1 && AREAS[args[0]]) {
  process.chdir(git("rev-parse", "--show-toplevel").trim());
  const sum = (files, read) => { const t = { lines: 0, code: 0, comment: 0, blank: 0, tokens: 0 }; for (const f of files) for (const [k, v] of Object.entries(classify(read(f), f.endsWith("x")))) t[k] += v; return t; };
  const isCode = (f) => /\.(ts|tsx|mjs)$/.test(f);
  const before = sum(filesOf(args[0], ".", base).filter(isCode), (f) => git("show", `${base}:${f}`));
  const after = sum(filesOf(args[0]).filter((f) => isCode(f) && existsSync(f)), (f) => readFileSync(f, "utf8"));
  console.log(`${args[0].padEnd(24)}${["before", "now", "change", "%"].map((k) => k.padStart(10)).join("")}`);
  for (const k of ["code", "comment", "lines", "tokens"]) console.log(`${k.padEnd(24)}${[before[k], after[k], after[k] - before[k], `${((100 * (after[k] - before[k])) / before[k]).toFixed(1)}%`].map((v) => String(v).padStart(10)).join("")}`);
  process.exit(0);
}
const areas = new Map();
const add = (f, side, text) => {
  const area = f.split("/").slice(0, f.startsWith("apps/web/src") || f.startsWith("apps/server/src") ? 4 : 3).join("/").replace(/\/[^/]*\.\w+$/, "");
  const key = args.length ? area : f.split("/").slice(0, 3).join("/").replace(/\/[^/]*\.\w+$/, "");
  const row = areas.get(key) ?? areas.set(key, { a: {}, b: {} }).get(key);
  const c = classify(text, f.endsWith("x"));
  for (const [k, v] of Object.entries(c)) row[side][k] = (row[side][k] ?? 0) + v;
};
const wanted = (f) => /\.(ts|tsx|mjs)$/.test(f) && !f.endsWith("routeTree.gen.ts");
const changed = new Set(git("diff", "--name-only", "--no-renames", base, "--", ...paths).split("\n").concat(git("ls-files", "-o", "--exclude-standard", "--", ...paths).split("\n")).filter(wanted));
for (const f of changed) {
  let old; try { old = execFileSync("git", ["show", `${base}:${f}`], { encoding: "utf8", maxBuffer: 1e9, stdio: ["ignore", "pipe", "ignore"] }); } catch { /* new */ }
  if (old !== undefined) add(f, "a", old);
  if (existsSync(f)) add(f, "b", readFileSync(f, "utf8"));
}
const total = { a: {}, b: {} };
const d = (r, k) => (r.b[k] ?? 0) - (r.a[k] ?? 0);
const show = (name, r) => console.log(name.padEnd(44), ...["lines", "code", "comment", "blank", "tokens"].map((k) => `${d(r, k) > 0 ? "+" : ""}${d(r, k)}`.padStart(9)));
console.log("changed files only".padEnd(44), ...["lines", "code", "comment", "blank", "tokens"].map((k) => k.padStart(9)));
for (const [k, r] of [...areas].sort()) { show(k, r); for (const s of ["a", "b"]) for (const [m, v] of Object.entries(r[s])) total[s][m] = (total[s][m] ?? 0) + v; }
show("TOTAL", total);
