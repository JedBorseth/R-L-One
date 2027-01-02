// Top-level helpers written out the same in several files, whatever they are called: same-bodies.mjs <paths>
// Compares them with their types, their own name taken out. Prints the lines that one shared copy would save.
import { File, filesUnder, ts } from "./lib.mjs";
const groups = new Map();
for (const path of filesUnder(process.argv.slice(2), /\.tsx?$/)) {
  const f = new File(path);
  for (const s of f.sf.statements) {
    let name, node;
    if (ts.isFunctionDeclaration(s) && s.name) { name = s.name.text; node = s; }
    else if (ts.isVariableStatement(s) && s.declarationList.declarations.length === 1 && ts.isIdentifier(s.declarationList.declarations[0].name)) { name = s.declarationList.declarations[0].name.text; node = s; }
    else if ((ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s))) { name = s.name.text; node = s; }
    else continue;
    const words = []; const scan = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.JSX, f.t(node));
    f.walk((n) => { if (n.getChildCount(f.sf) === 0) { const t = f.t(n); if (t) words.push(t); } }, node);
    void scan;
    const body = words.filter((w, i) => !(w === "export" && i === 0)).map((w) => (w === name ? "§" : w)).join(" ").replace(/, ([)}\]])/g, " $1");
    if (words.length < 12) continue;
    const lines = f.sf.getLineAndCharacterOfPosition(node.getEnd()).line - f.sf.getLineAndCharacterOfPosition(node.getStart(f.sf)).line + 1;
    (groups.get(body) ?? groups.set(body, []).get(body)).push({ path, name, lines });
  }
}
const found = [...groups.entries()].filter(([, g]) => new Set(g.map((x) => x.path)).size > 1).map(([body, g]) => ({ body, g, saves: g.slice(1).reduce((n, x) => n + x.lines, 0) })).sort((a, b) => b.saves - a.saves);
console.log(`${found.length} helpers, ${found.reduce((n, x) => n + x.g.length, 0)} copies; one of each would save ${found.reduce((n, x) => n + x.saves, 0)} lines`);
for (const { g, saves, body } of found.slice(0, Number(process.env.TOP ?? 60))) console.log(`${String(saves).padStart(4)}  ${[...new Set(g.map((x) => x.name))].join("/")}  ${g.map((x) => x.path.replace(/^(apps|packages)\//, "").replace("src/", "")).join("  ")}${process.env.BODY ? `\n        ${body.slice(0, 160)}` : ""}`);
