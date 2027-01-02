// Words staff read that were in the old code and aren't in the new (or the other way round): words-diff.mjs <old dir> <new dir>
// Takes string literals, template pieces and JSX text of two words or more; class names, SQL and imports are left out.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ts } from "./codemods/lib.mjs";
const all = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? all(p) : /\.tsx?$/.test(n) && !n.endsWith("routeTree.gen.ts") ? [p] : []; });
const CLASS = /(^|\s)(flex|grid|text-|bg-|border|rounded|px-|py-|p-|m[trblxy]?-|gap-|size-|w-|h-|min-|max-|items-|justify-|font-|hover:|sm:|md:|lg:|space-|absolute|relative|sr-only|truncate|inline|block|hidden|shrink|grow|overflow|whitespace|tabular|underline|data-\[|\[&|animate-|cursor-|opacity-|z-|top-|left-|right-|bottom-|col-|row-|line-|break-|align-|pointer-|select-|transition|group|peer|ring|shadow|outline|sticky|fixed|print:|dark:|tracking-|leading-|object-|fill-|stroke-|ml-|mr-|mt-|mb-|pl-|pr-|pt-|pb-)/;
const read = (root) => {
  const out = new Map();
  for (const p of all(root)) {
    const text = readFileSync(p, "utf8"), sf = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true, p.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const note = (raw, n) => { const t = raw.replace(/\s+/g, " ").trim(); if (!/[A-Za-z]{2,}[^A-Za-z]+[A-Za-z]/.test(t) || !t.includes(" ") || CLASS.test(t) || /^(SELECT|FROM|WHERE|INSERT|UPDATE|M\d)/.test(t)) return; (out.get(t) ?? out.set(t, []).get(t)).push(`${relative(root, p)}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`); };
    const go = (n) => {
      if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
      if (ts.isJsxAttribute(n) && /class/i.test(n.name.getText(sf))) return;
      if (ts.isCallExpression(n) && /^(cn|cva|clsx)$/.test(n.expression.getText(sf))) return;
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) note(n.text, n);
      else if (ts.isJsxText(n)) note(n.text, n);
      else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) note(n.text, n);
      ts.forEachChild(n, go);
    };
    go(sf);
  }
  return out;
};
const [a, b] = process.argv.slice(2).map(read);
const blob = (m) => ` ${[...m.keys()].join(" | ")} `;
const A = blob(a), B = blob(b);
const show = (title, m, other) => { const list = [...m].filter(([t]) => !other.includes(t)); console.log(`\n== ${title}: ${list.length}`); for (const [t, w] of list.sort((x, y) => x[1][0].localeCompare(y[1][0]))) console.log(`${w[0]}  ${t.slice(0, 200)}`); };
show("gone", a, B); show("new", b, A);
