// Small helpers for the codemods: parse a file, collect text edits by AST node, write it back.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { relative } from "node:path";

export const loadTs = () => {
  for (const from of [import.meta.dirname + "/", process.env.TRIM_TS ?? ""]) {
    try { const ts = createRequire(from)("typescript"); if (ts.createSourceFile) return ts; } catch { /* next */ }
  }
  throw new Error("typescript 5 not found: npm i --prefix <harness>/codemods typescript@5");
};
export const ts = loadTs();
export const filesUnder = (paths, ext = /\.tsx?$/) =>
  execFileSync("git", ["ls-files", "-co", "--exclude-standard", "--", ...paths], { encoding: "utf8", maxBuffer: 1e9 }).trim().split("\n").filter((f) => ext.test(f) && !f.endsWith("routeTree.gen.ts"));
export class File {
  constructor(path) { this.path = path; this.reload(readFileSync(path, "utf8")); this.before = this.text; }
  reload(text) { this.text = text; this.sf = ts.createSourceFile(this.path, text, ts.ScriptTarget.Latest, true, this.path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS); this.edits = []; }
  t(node) { return node.getText(this.sf); }
  replace(node, text) { this.edits.push([node.getStart(this.sf), node.getEnd(), text]); }
  cut(from, to, text = "") { this.edits.push([from, to, text]); }
  walk(f, node = this.sf) { const go = (n) => { if (f(n) !== false) ts.forEachChild(n, go); }; go(node); }
  /** Applies what was collected, leaving out an edit inside another, and parses again. */
  apply() {
    const sorted = this.edits.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const kept = []; let end = -1;
    for (const e of sorted) if (e[0] >= end) { kept.push(e); end = e[1]; }
    let out = this.text;
    for (const [a, b, s] of kept.reverse()) out = out.slice(0, a) + s + out.slice(b);
    const n = kept.length; this.reload(out); return n;
  }
  uses(name) { return (this.text.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length; }
  /** Adds `names` to the import from `module`, and drops from every import what the text no longer uses. */
  imports(module, names, keepUnused = false) {
    const have = names.filter((n) => this.uses(n) > 0);
    if (have.length && module) {
      const found = this.sf.statements.find((s) => ts.isImportDeclaration(s) && s.moduleSpecifier.text === module && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings) && !s.importClause.isTypeOnly);
      if (found) {
        const old = found.importClause.namedBindings.elements.map((e) => this.t(e));
        const add = have.filter((n) => !old.includes(n));
        if (add.length) this.replace(found.importClause.namedBindings, `{ ${[...old, ...add].join(", ")} }`);
      } else {
        const last = this.sf.statements.filter(ts.isImportDeclaration).at(-1);
        const at = last ? last.getEnd() : 0;
        this.cut(at, at, `\nimport { ${have.join(", ")} } from "${module}";`);
      }
      this.apply();
    }
    if (!keepUnused) this.dropUnused();
  }
  dropUnused() {
    const body = this.sf.statements.filter((s) => !ts.isImportDeclaration(s));
    const used = new Set();
    for (const s of body) this.walk((n) => { if (ts.isIdentifier(n)) used.add(n.text); }, s);
    const jsdoc = this.text; // `{@link X}` does not count as a use
    void jsdoc;
    for (const s of this.sf.statements) {
      if (!ts.isImportDeclaration(s) || !s.importClause) continue;
      const c = s.importClause, b = c.namedBindings;
      if (c.name) continue;
      if (b && ts.isNamespaceImport(b)) { if (!used.has(b.name.text)) this.cut(s.getFullStart(), s.getEnd()); continue; }
      if (!b) continue;
      const keep = b.elements.filter((e) => used.has(e.name.text));
      if (keep.length === b.elements.length) continue;
      if (keep.length === 0) this.cut(s.getFullStart(), s.getEnd());
      else this.replace(b, `{ ${keep.map((e) => this.t(e)).join(", ")} }`);
    }
    this.apply();
  }
  save() { if (this.text === this.before) return false; writeFileSync(this.path, this.text); return true; }
}
export const relImport = (from, to) => { const r = relative(from.replace(/\/[^/]*$/, ""), to); return r.startsWith(".") ? r : `./${r}`; };
export const format = (files) => { for (let i = 0; i < files.length; i += 200) try { execFileSync("pnpm", ["exec", "biome", "check", "--write", "--unsafe", "--only=correctness/noUnusedImports", "--only=assist/source/organizeImports", ...files.slice(i, i + 200)], { stdio: "pipe" }); } catch { /* reported by lint */ } for (let i = 0; i < files.length; i += 200) try { execFileSync("pnpm", ["exec", "biome", "check", "--write", ...files.slice(i, i + 200)], { stdio: "pipe" }); } catch (e) { console.error(String(e.stdout ?? e).slice(-2000)); } };
