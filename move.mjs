// move.mjs <from file> <to file> <name,name,…>: moves top-level declarations, with their comments and the imports they
// need, to another file (made if it isn't there), and points every import of them at it. A helper only they use moves
// with them. Run from the checkout's root. Says what it did; then typecheck.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { ts, File, filesUnder } from "./codemods/lib.mjs";
const [from, to, list] = process.argv.slice(2);
if (!list) { console.log(readFileSync(import.meta.filename, "utf8").split("\n").slice(0, 3).join("\n")); process.exit(2); }
const names = new Set(list.split(","));
const src = new File(from), text = src.text, sf = src.sf;
const declared = (st) => ts.isVariableStatement(st) ? st.declarationList.declarations.flatMap((d) => ts.isIdentifier(d.name) ? [d.name.text] : ts.isObjectBindingPattern(d.name) ? d.name.elements.map((e) => e.name.text) : []) : st.name ? [st.name.text] : [];
const used = (node) => { const s = new Set(); const go = (n) => { if (ts.isIdentifier(n) && !(n.parent && ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) && !(n.parent && ts.isPropertyAssignment(n.parent) && n.parent.name === n) && !(n.parent && ts.isJsxAttribute(n.parent) && n.parent.name === n)) s.add(n.text); ts.forEachChild(n, go); }; go(node); return s; };
const tops = sf.statements.filter((st) => !ts.isImportDeclaration(st) && !ts.isExportDeclaration(st));
const by = new Map(tops.flatMap((st) => declared(st).map((n) => [n, st])));
for (const n of names) if (!by.has(n)) { console.error(`${from} declares no ${n}`); process.exit(1); }
const moved = new Set([...names].map((n) => by.get(n)));
// Helpers nothing else uses go along.
for (let again = true; again; ) {
  again = false;
  for (const st of [...moved]) for (const n of used(st)) {
    const d = by.get(n);
    if (!d || moved.has(d) || d.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (!tops.some((o) => o !== d && !moved.has(o) && declared(d).some((x) => used(o).has(x)))) { moved.add(d); again = true; }
  }
}
const movedNames = new Set([...moved].flatMap(declared));
const stays = tops.filter((st) => !moved.has(st)), stayUse = new Set(stays.flatMap((st) => [...used(st)]));
const startOf = (st) => { // from its own comment, not a section's above a blank line
  let start = st.getStart(sf);
  for (const c of (ts.getLeadingCommentRanges(text, st.pos) ?? []).reverse()) { if (/\n\s*\n/.test(text.slice(c.end, start))) break; start = c.pos; }
  return start;
};
const need = new Set([...moved].flatMap((st) => [...used(st)]));
const fromStays = [...need].filter((n) => by.has(n) && !movedNames.has(n));
const exported = (st) => st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const spec = (file, target, like) => { // how `file` names `target`, in the manner of the import it had
  const ext = /\.tsx?$/.test(like) ? "" : null, bare = (p) => ext === null ? p.replace(/(\/index)?\.tsx?$/, "") : p;
  if (like.startsWith("@/")) return `@/${bare(relative("apps/web/src", target))}`;
  const r = bare(relative(dirname(file), target)); return r.startsWith(".") ? r : `./${r}`;
};
const resolve = (file, s) => { const p = s.startsWith("@/") ? join("apps/web/src", s.slice(2)) : s.startsWith(".") ? normalize(join(dirname(file), s)) : null; return p && ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((e) => p + e).find((f) => existsSync(f) && /\.tsx?$/.test(f)); };
const localStyle = text.match(/from "(\.[^"]+)"/)?.[1] ?? (from.startsWith("apps/web") ? "./x" : "./x.ts");
const imports = [];
for (const st of sf.statements) if (ts.isImportDeclaration(st) && st.importClause) {
  const c = st.importClause, s = st.moduleSpecifier.text, at = s.startsWith(".") && dirname(from) !== dirname(to) ? spec(to, resolve(from, s) ?? normalize(join(dirname(from), s)), s) : s;
  const t = c.isTypeOnly ? "type " : "", out = [];
  if (c.name && need.has(c.name.text)) out.push(c.name.text);
  if (c.namedBindings && ts.isNamespaceImport(c.namedBindings) && need.has(c.namedBindings.name.text)) out.push(`* as ${c.namedBindings.name.text}`);
  if (c.namedBindings && ts.isNamedImports(c.namedBindings)) { const e = c.namedBindings.elements.filter((x) => need.has(x.name.text)); if (e.length) out.push(`{ ${e.map((x) => x.getText(sf)).join(", ")} }`); }
  if (out.length) imports.push(`import ${t}${out.join(", ")} from "${at}";`);
}
if (fromStays.length) { imports.push(`import { ${fromStays.join(", ")} } from "${spec(to, from, localStyle)}";`); console.log(`note: ${to} still takes ${fromStays.join(", ")} from ${from}`); }
const withExport = (st) => { const body = text.slice(st.getStart(sf), st.end), lead = text.slice(startOf(st), st.getStart(sf)); return lead + (!exported(st) && declared(st).some((n) => stayUse.has(n) || names.has(n)) ? `export ${body}` : body); };
const order = tops.filter((st) => moved.has(st)), body = order.map(withExport).join("\n\n");
// The file left behind.
let rest = text;
for (const st of [...order].reverse()) { let a = startOf(st), b = st.end; while (/[ \t]/.test(rest[b] ?? "")) b++; if (rest[b] === "\n") b++; if (rest[b] === "\n") b++; rest = rest.slice(0, a) + rest.slice(b); }
for (const n of fromStays) { const re = new RegExp(`^((?:async )?(?:function|const|let|class|interface|type|enum) ${n}\\b)`, "m"); rest = rest.replace(re, "export $1"); }
const back = [...movedNames].filter((n) => stayUse.has(n));
const addImport = (t, line) => { const all = [...t.matchAll(/^import [\s\S]*?;\n/gm)]; const at = all.length ? all.at(-1).index + all.at(-1)[0].length : 0; return t.slice(0, at) + line + "\n" + t.slice(at); };
if (back.length) rest = addImport(rest, `import { ${back.join(", ")} } from "${spec(from, to, localStyle)}";`);
writeFileSync(from, `${rest.trimEnd()}\n`);
let was = existsSync(to) ? readFileSync(to, "utf8") : "";
if (was) { // it no longer imports what it now holds
  const t = new File(to);
  for (const st of [...t.sf.statements].reverse()) if (ts.isImportDeclaration(st) && st.importClause?.namedBindings?.elements && resolve(to, st.moduleSpecifier.text) === from) {
    const keep = st.importClause.namedBindings.elements.filter((e) => !movedNames.has((e.propertyName ?? e.name).text));
    was = was.slice(0, st.getStart(t.sf)) + (keep.length ? `import ${st.importClause.isTypeOnly ? "type " : ""}{ ${keep.map((e) => e.getText(t.sf)).join(", ")} } from "${st.moduleSpecifier.text}";` : "") + was.slice(st.end);
  }
}
writeFileSync(to, was ? `${imports.reduce(addImport, was).trimEnd()}\n\n${body}\n` : `${imports.join("\n")}\n\n${body}\n`);
// Everyone who imported them.
const changed = new Set([from, to]);
const grep = [...movedNames].map((n) => ["-e", n]).flat();
const users = execFileSync("git", ["grep", "-lw", "--untracked", ...grep, "--", "apps", "packages", "tools", "infra", "evals"], { encoding: "utf8", maxBuffer: 1e9 }).trim().split("\n").filter((f) => /\.tsx?$/.test(f) && f !== from && f !== to);
for (const f of users) {
  const file = new File(f); let t = file.text; const add = [];
  for (const st of [...file.sf.statements].reverse()) if ((ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier && resolve(f, st.moduleSpecifier.text) === from) {
    const isImport = ts.isImportDeclaration(st), el = isImport ? st.importClause?.namedBindings?.elements : st.exportClause?.elements;
    if (!el) { if (isImport && st.importClause?.namedBindings) console.log(`look at ${f}: it imports all of ${from}`); continue; }
    const go = el.filter((e) => movedNames.has((e.propertyName ?? e.name).text)); if (!go.length) continue;
    const keep = el.filter((e) => !go.includes(e)), typ = isImport ? st.importClause.isTypeOnly : st.isTypeOnly, word = isImport ? "import" : "export";
    const line = (e, s) => `${word} ${typ ? "type " : ""}{ ${e.map((x) => x.getText(file.sf)).join(", ")} } from "${s}";`;
    add.push(line(go, spec(f, to, st.moduleSpecifier.text)));
    t = t.slice(0, st.getStart(file.sf)) + [...(keep.length ? [line(keep, st.moduleSpecifier.text)] : []), add.at(-1)].join("\n") + t.slice(st.end);
  }
  if (add.length) { writeFileSync(f, t); changed.add(f); }
}
try { execFileSync("pnpm", ["exec", "biome", "check", "--write", "--unsafe", "--only=correctness/noUnusedImports", "--formatter-enabled=true", "--assist-enabled=true", ...changed], { stdio: "pipe" }); } catch (e) { const o = `${e.stdout}${e.stderr}`; if (/error/i.test(o)) console.log(o.split("\n").filter((l) => /lint|error|×/.test(l)).slice(0, 8).join("\n")); }
console.log(`moved ${[...movedNames].join(", ")} to ${to}; ${changed.size - 2} other files follow`);
