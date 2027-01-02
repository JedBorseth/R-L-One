// kept.mjs <old ref> <dir or file>: texts, numbers, patterns and checks that each test file has fewer of than at <old ref>.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { filesUnder, ts } from "./codemods/lib.mjs";
const [ref, dir] = process.argv.slice(2);
const facts = (text, path) => {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const lit = new Map(); let expects = 0, refused = 0, matchers = 0, tests = 0;
  const add = (k) => lit.set(k, (lit.get(k) ?? 0) + 1);
  const go = (n) => {
    if (ts.isImportDeclaration(n)) return;
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) { const t = n.text.replace(/\s+/g, " ").trim(); if (t) add(`"${t}"`); }
    else if (ts.isNumericLiteral(n) || ts.isBigIntLiteral(n) || ts.isRegularExpressionLiteral(n)) add(n.getText(sf).replace(/_/g, ""));
    if (ts.isCallExpression(n)) {
      const c = n.expression.getText(sf);
      if (/^expect(\.soft|\.poll)?$/.test(c)) expects++;
      if (c === "refusedAs") refused++;
      if (ts.isPropertyAccessExpression(n.expression) && /^to[A-Z]/.test(n.expression.name.text)) matchers++;
      if (/^(it|test)(\.(effect|rolledBack|prop|each|skip|only|fail|slow))?$/.test(c) || (ts.isCallExpression(n.expression) && /^it\.(within|each|prop)/.test(n.expression.expression.getText(sf)))) tests++;
    }
    ts.forEachChild(n, go);
  };
  go(sf);
  return { lit, expects, refused, matchers, tests };
};
const lost = new Map(), rows = [];
let a = { expects: 0, refused: 0, matchers: 0, tests: 0 }, b = { expects: 0, refused: 0, matchers: 0, tests: 0 };
for (const p of filesUnder([dir])) {
  let old; try { old = execFileSync("git", ["show", `${ref}:${p}`], { encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }); } catch { continue; }
  const x = facts(old, p), y = facts(readFileSync(p, "utf8"), p);
  for (const k of Object.keys(a)) { a[k] += x[k]; b[k] += y[k]; }
  if (x.tests !== y.tests) rows.push(`${p}: ${x.tests} tests, now ${y.tests}`);
  for (const [k, n] of x.lit) { const d = n - (y.lit.get(k) ?? 0); if (d > 0) { const e = lost.get(k) ?? lost.set(k, { n: 0, gone: 0, at: [] }).get(k); e.n += d; if (!y.lit.has(k)) { e.gone += d; } e.at.push(`${p.split("/").at(-1)}${y.lit.has(k) ? "" : "*"}`); } }
}
console.log("before", a, "now", b); console.log(rows.join("\n"));
const all = [...lost].sort((p, q) => q[1].n - p[1].n);
console.log("literals fewer than before:", all.length);
for (const [k, e] of all.slice(0, Number(process.env.TOP ?? 120))) console.log(String(e.n).padStart(5), String(e.gone).padStart(4), k.slice(0, 90).padEnd(60), e.at.slice(0, 3).join(" "));
