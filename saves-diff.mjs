// Which lists each save refetches, old code against new: saves-diff.mjs <old web/src> <new web/src>
// Reads every useAtomSet/useSave/… with the keys it is given, and prints the saves whose keys differ.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ts } from "./codemods/lib.mjs";
const all = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? all(p) : /\.tsx?$/.test(n) && !n.endsWith("routeTree.gen.ts") ? [p] : []; });
const HOOKS = /^(useSave|useToldSave|useChange|useConfirmed|useSettingSave|useRowSave|useSaveInTurn)$/;
const read = (root) => {
  const files = all(root).map((p) => ({ p: relative(root, p), sf: ts.createSourceFile(p, readFileSync(p, "utf8"), ts.ScriptTarget.Latest, true, p.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) }));
  const shared = new Map(); // const name -> initializer nodes
  const walk = (n, f) => { f(n); ts.forEachChild(n, (c) => walk(c, f)); };
  for (const { sf } of files) for (const s of sf.statements) if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) (shared.get(d.name.text) ?? shared.set(d.name.text, []).get(d.name.text)).push({ sf, init: d.initializer });
  const local = (node, name) => {
    for (let n = node; n; n = n.parent) {
      const list = ts.isBlock(n) || ts.isSourceFile(n) ? n.statements : undefined;
      if (list) for (const s of list) if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return d.initializer;
      if (ts.isFunctionLike(n)) for (const p of n.parameters) if (p.name.getText().split(/[^\w]+/).includes(name)) return null;
    }
  };
  const un = (n) => { while (n && (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression?.(n) || ts.isNonNullExpression(n))) n = n.expression; return n; };
  const keysOf = (n, depth = 0) => {
    n = un(n);
    if (!n) return ["(none)"];
    if (ts.isArrayLiteralExpression(n)) return n.elements.flatMap((e) => ts.isSpreadElement(e) ? keysOf(e.expression, depth + 1) : keyText(e, depth));
    if (ts.isConditionalExpression(n)) return [`${keysOf(n.whenTrue, depth + 1).sort().join("+")} or ${keysOf(n.whenFalse, depth + 1).sort().join("+")}`];
    if (ts.isIdentifier(n) && depth < 6) { const l = local(n, n.text); if (l) return keysOf(l, depth + 1); if (l === null) return [`param ${n.text}`]; const g = shared.get(n.text); if (g) return keysOf((g.find((x) => x.sf === n.getSourceFile()) ?? g[0]).init, depth + 1); }
    return [keyText(n, depth)].flat();
  };
  const keyText = (e, depth) => {
    e = un(e);
    if (ts.isIdentifier(e) && depth < 6) { const l = local(e, e.text); const g = l === undefined ? shared.get(e.text) : undefined; const init = un(l ?? (g && (g.find((x) => x.sf === e.getSourceFile()) ?? g[0]).init)); if (init && (ts.isStringLiteral(init) || ts.isArrayLiteralExpression(init) || ts.isIdentifier(init))) return ts.isArrayLiteralExpression(init) ? `[${init.elements.map((x) => keyText(x, depth + 1)).join(",")}]` : keyText(init, depth + 1); }
    if (ts.isArrayLiteralExpression(e)) return `[${e.elements.map((x) => keyText(x, depth + 1)).join(",")}]`;
    return e.getText().replace(/\s+/g, "").replace(/!/g, "");
  };
  const saves = new Map(); const odd = [];
  const note = (atom, keys, where) => { const k = [...new Set(keys)].sort().join(" "); const at = saves.get(atom) ?? saves.set(atom, new Map()).get(atom); (at.get(k) ?? at.set(k, []).get(k)).push(where); };
  const atomName = (n) => { n = un(n); if (!n) return "?"; if (ts.isIdentifier(n)) { const l = local(n, n.text); if (l === null) return `param:${n.text}`; if (l && (ts.isIdentifier(un(l)) || ts.isConditionalExpression(un(l)))) return atomName(l); return n.text; } if (ts.isConditionalExpression(n)) return [atomName(n.whenTrue), atomName(n.whenFalse)].sort().join("|"); return n.getText().replace(/\s+/g, "").slice(0, 80); };
  for (const { p, sf } of files) walk(sf, (n) => {
    if (!ts.isCallExpression(n)) return;
    const where = `${p}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
    if (ts.isIdentifier(n.expression) && HOOKS.test(n.expression.text) && n.arguments.length >= 2) { const keys = n.arguments.find((a, i) => i > 0 && !ts.isArrowFunction(un(a)) && !ts.isStringLiteral(un(a)) && !ts.isObjectLiteralExpression(un(a))); for (const a of atomName(n.arguments[0]).split("|")) note(a, keysOf(keys), where); return; }
    // queriesOf(...keys)("tag", payload, options), or through a const made by it
    const made = un(ts.isIdentifier(n.expression) ? local(n, n.expression.text) : n.expression);
    if (made && ts.isCallExpression(made) && made.expression.getText() === "queriesOf" && n.arguments.length && !n.arguments.some((a) => ts.isObjectLiteralExpression(a) && a.properties.some((x) => x.name?.getText(sf) === "reactivityKeys"))) { note(atomName(n.arguments[0]), made.arguments.flatMap((e) => ts.isSpreadElement(e) ? keysOf(e.expression, 1) : keyText(e, 0)), where); return; }
    const arg = n.arguments.find((a) => ts.isObjectLiteralExpression(a) && a.properties.some((x) => x.name?.getText(sf) === "payload" || x.name?.getText(sf) === "reactivityKeys"));
    if (!arg) return;
    const prop = arg.properties.find((x) => x.name?.getText(sf) === "reactivityKeys");
    const keys = prop ? keysOf(ts.isShorthandPropertyAssignment(prop) ? prop.name : prop.initializer) : ["(none)"];
    let atom;
    if (ts.isIdentifier(n.expression)) { const l = local(n, n.expression.text); const c = un(l); if (c && ts.isCallExpression(c) && /useAtomSet|useAtom\b/.test(c.expression.getText(sf))) atom = atomName(c.arguments[0]); }
    if (!atom && n.arguments[0] !== arg) atom = atomName(n.arguments[0]);
    if (!atom) return odd.push(`${where} ${n.expression.getText(sf).slice(0, 50)}`);
    for (const a of atom.split("|")) note(a, keys, where);
  });
  return { saves, odd };
};
const [oldRoot, newRoot] = process.argv.slice(2);
const was = read(oldRoot), is = read(newRoot);
let same = 0; const names = [...new Set([...was.saves.keys(), ...is.saves.keys()])].sort();
for (const a of names) {
  const o = was.saves.get(a) ?? new Map(), n = is.saves.get(a) ?? new Map();
  const gone = [...o.keys()].filter((k) => !n.has(k)), come = [...n.keys()].filter((k) => !o.has(k));
  if (!gone.length && !come.length) { same++; continue; }
  console.log(`\n${a}${process.env.BRIEF_ ? "" : `  (${o.size} ways before, ${n.size} now)`}`);
  for (const k of gone) console.log(`  - ${k.slice(0, 300)}\n      ${o.get(k).slice(0, 3).join(", ")}`);
  for (const k of come) console.log(`  + ${k.slice(0, 300)}\n      ${n.get(k).slice(0, 3).join(", ")}`);
}
console.log(`\n${same} saves refetch the same, of ${names.length}`);
console.log(`calls not read: ${was.odd.length} before, ${is.odd.length} now`); if (process.env.ODD) console.log(is.odd.join("\n"));
