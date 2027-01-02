// Which fields each save sends, old code against new: payloads-diff.mjs <old web/src> <new web/src>
// Collects, for every mutation atom, the field names in the payloads built for it, and prints the atoms whose names differ.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ts } from "./codemods/lib.mjs";
const all = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? all(p) : /\.tsx?$/.test(n) && !n.endsWith("routeTree.gen.ts") ? [p] : []; });
const un = (n) => { while (n && (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n) || ts.isAwaitExpression(n))) n = n.expression; return n; };
const read = (root) => {
  const files = all(root).map((p) => ({ p: relative(root, p), sf: ts.createSourceFile(p, readFileSync(p, "utf8"), ts.ScriptTarget.Latest, true, p.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) }));
  const walk = (n, f) => { f(n); ts.forEachChild(n, (c) => walk(c, f)); };
  const shared = new Map();
  const add = (name, sf, node) => (shared.get(name) ?? shared.set(name, []).get(name)).push({ sf, node });
  for (const { sf } of files) for (const s of sf.statements) { if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) add(d.name.text, sf, d.initializer); if (ts.isFunctionDeclaration(s) && s.name) add(s.name.text, sf, s); }
  const find = (node, name) => {
    for (let n = node; n; n = n.parent) {
      const list = ts.isBlock(n) || ts.isSourceFile(n) ? n.statements : undefined;
      if (list) for (const s of list) { if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) { if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return d.initializer; } if (ts.isFunctionDeclaration(s) && s.name?.text === name) return s; }
      if (ts.isFunctionLike(n)) for (const p of n.parameters) if (p.name.getText().split(/[^\w]+/).includes(name)) return null;
    }
    const g = shared.get(name); return g && (g.find((x) => x.sf === node.getSourceFile()) ?? g[0]).node;
  };
  /** The field names an expression could carry. `?` marks a part that couldn't be followed. */
  const fields = (n, into, depth = 0) => {
    n = un(n); if (!n || depth > 7) return into;
    if (ts.isObjectLiteralExpression(n)) { for (const x of n.properties) { if (ts.isSpreadAssignment(x)) fields(x.expression, into, depth + 1); else if (x.name) into.add(ts.isComputedPropertyName(x.name) ? "[computed]" : x.name.getText().replace(/["']/g, "")); } return into; }
    if (ts.isConditionalExpression(n)) { fields(n.whenTrue, into, depth + 1); fields(n.whenFalse, into, depth + 1); return into; }
    if (ts.isBinaryExpression(n)) { fields(n.left, into, depth + 1); fields(n.right, into, depth + 1); return into; }
    if (ts.isIdentifier(n)) { const d = find(n, n.text); if (d && !ts.isFunctionLike(un(d))) fields(d, into, depth + 1); else if (n.text !== "undefined") into.add("?"); return into; }
    if (ts.isCallExpression(n)) {
      const name = n.expression.getText();
      if (/^(given|onlyGiven|Object\.fromEntries|compact|trimmed|filled)$/.test(name)) { for (const a of n.arguments) fields(a, into, depth + 1); return into; }
      if (ts.isIdentifier(n.expression)) { const d = un(find(n, name)); if (d && ts.isFunctionLike(d)) { if (ts.isArrowFunction(d) && !ts.isBlock(d.body)) fields(d.body, into, depth + 1); else if (d.body) { const go = (m) => { if (ts.isFunctionLike(m)) return; if (ts.isReturnStatement(m) && m.expression) fields(m.expression, into, depth + 1); ts.forEachChild(m, go); }; ts.forEachChild(d.body, go); } return into; } }
      into.add("?"); return into;
    }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) into.add("?");
    return into;
  };
  const out = new Map();
  const note = (atom, names, where) => { const at = out.get(atom) ?? out.set(atom, { names: new Set(), where: [] }).get(atom); for (const x of names) at.names.add(x); at.where.push(where); };
  const HOOK = /^(useSave|useToldSave|useChange|useConfirmed|useSettingSave|useRowSave)$/;
  const atoms = (n) => { n = un(n); if (!n) return []; if (ts.isIdentifier(n)) { const d = find(n, n.text); if (d && !ts.isFunctionLike(un(d)) && (ts.isIdentifier(un(d)) || ts.isConditionalExpression(un(d)))) return atoms(d); return [d === null ? `param:${n.text}` : n.text]; } if (ts.isConditionalExpression(n)) return [...atoms(n.whenTrue), ...atoms(n.whenFalse)]; return [n.getText().replace(/\s+/g, "").slice(0, 80)]; };
  const savesIn = (n, name) => { const d = un(find(n, name)); if (!d || !ts.isCallExpression(d)) return; const h = d.expression.getText(); return HOOK.test(h) ? { kind: "save", atoms: atoms(d.arguments[0]) } : /useAtomSet$/.test(h) ? { kind: "set", atoms: atoms(d.arguments[0]) } : undefined; };
  for (const { p, sf } of files) walk(sf, (n) => {
    if (!ts.isCallExpression(n)) return;
    const where = `${p}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
    const e = n.expression; let hit, arg;
    if (ts.isPropertyAccessExpression(e) && e.name.text === "run" && ts.isIdentifier(e.expression)) { hit = savesIn(n, e.expression.text); arg = n.arguments[0]; }
    else if (ts.isIdentifier(e)) { hit = savesIn(n, e.text); arg = n.arguments[0]; if (hit?.kind === "set") { const o = un(arg); const pl = o && ts.isObjectLiteralExpression(o) && o.properties.find((x) => x.name?.getText(sf) === "payload"); arg = pl ? (ts.isShorthandPropertyAssignment(pl) ? pl.name : pl.initializer) : undefined; } }
    if (!hit || !arg) return;
    const names = fields(arg, new Set());
    for (const a of hit.atoms) note(a, names, where);
  });
  return out;
};
const [o, n] = process.argv.slice(2).map(read);
let same = 0, unread = 0;
for (const a of [...new Set([...o.keys(), ...n.keys()])].sort()) {
  const x = o.get(a), y = n.get(a);
  if (!x || !y) { unread++; if (process.env.ALL) console.log(`${a}: only ${x ? "before" : "now"} ${(x ?? y).where[0]}`); continue; }
  const gone = [...x.names].filter((k) => k !== "?" && !y.names.has(k)), come = [...y.names].filter((k) => k !== "?" && !x.names.has(k));
  if (!gone.length && !come.length) { same++; continue; }
  console.log(`${a}${y.names.has("?") ? " (partly read)" : ""}: ${gone.length ? `gone ${gone.join(", ")}  ` : ""}${come.length ? `new ${come.join(", ")}` : ""}\n     ${x.where[0]} -> ${y.where[0]}`);
}
console.log(`${same} saves send the same fields; ${unread} are on one side only`);
