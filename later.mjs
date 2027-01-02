// later.mjs <file> <Name,Name,…>: what the file imports by these names (dialogs and forms opened by a click) loads after
// the page has drawn (`openedLater`, lib/preloadable.tsx). The dialog must do nothing while closed, and be closed by
// `open` being false or by a prop that is null; what else the page takes from its file goes to a light one first (move.mjs).
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { ts, File } from "./codemods/lib.mjs";
const [path, list] = process.argv.slice(2);
if (!list) { console.log(readFileSync(import.meta.filename, "utf8").split("\n").slice(0, 3).join("\n")); process.exit(2); }
const names = list.split(","), f = new File(path); let t = f.text; const made = [];
for (const st of [...f.sf.statements].reverse()) {
  if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings?.elements) continue;
  const el = st.importClause.namedBindings.elements, go = el.filter((e) => names.includes(e.name.text)); if (!go.length) continue;
  const from = st.moduleSpecifier.text, keep = el.filter((e) => !go.includes(e));
  for (const e of go) made.unshift([e.name.text, from]);
  const pinned = keep.filter((e) => !e.isTypeOnly); if (pinned.length) console.log(`note: ${from} still loads with the page, for ${pinned.map((e) => e.name.text).join(", ")}`);
  t = t.slice(0, st.getStart(f.sf)) + (keep.length ? `import ${keep.every((e) => e.isTypeOnly) ? "type " : ""}{ ${keep.map((e) => (keep.every((x) => x.isTypeOnly) ? e.name.text : e.getText(f.sf))).join(", ")} } from "${from}";` : "") + t.slice(st.end);
}
for (const n of names) if (!made.some(([m]) => m === n)) { console.error(`${path} does not import ${n}`); process.exit(1); }
const all = [...t.matchAll(/^import [\s\S]*?;\n/gm)], at = all.at(-1).index + all.at(-1)[0].length;
const has = /import \{[^}]*\bopenedLater\b[^}]*\} from "@\/lib\/preloadable"/.test(t);
t = `${t.slice(0, at)}${has ? "" : 'import { openedLater } from "@/lib/preloadable";\n'}\n${made.map(([n, m]) => `const ${n} = openedLater(() =>\n  import("${m}").then((m) => m.${n}),\n);`).join("\n")}\n${t.slice(at)}`;
writeFileSync(path, t);
execFileSync("pnpm", ["exec", "biome", "check", "--write", "--unsafe", path], { stdio: "pipe" });
console.log(`${path}: ${made.map(([n]) => n).join(", ")} load later`);
