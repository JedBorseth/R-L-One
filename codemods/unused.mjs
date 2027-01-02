// node unused.mjs <paths…>: deletes top-level types, constants and functions of a file nothing in it uses and it doesn't export.
import { File, filesUnder, format, ts } from "./lib.mjs";
const changed = []; let n = 0;
for (const path of filesUnder(process.argv.slice(2))) {
  const f = new File(path);
  for (let i = 0; i < 6; i++) {
    const uses = new Map(); f.walk((x) => { if (ts.isIdentifier(x)) uses.set(x.text, (uses.get(x.text) ?? 0) + 1); });
    for (const s of f.sf.statements) {
      if (s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      const pure = (e) => !e || ts.isArrowFunction(e) || ts.isLiteralExpression(e) || /^Schema\./.test(f.t(e));
      const name = ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s) || (ts.isFunctionDeclaration(s) && s.name) ? s.name.text : ts.isVariableStatement(s) && s.declarationList.declarations.length === 1 && ts.isIdentifier(s.declarationList.declarations[0].name) && pure(s.declarationList.declarations[0].initializer) ? s.declarationList.declarations[0].name.text : null;
      if (name && uses.get(name) === 1) { f.cut(s.getFullStart(), s.getEnd()); n++; console.log(`${path}: ${name}`); }
    }
    if (!f.edits.length) break; f.apply();
  }
  if (f.text === f.before) continue;
  f.dropUnused(); if (f.save()) changed.push(path);
}
format(changed); console.log(n, "deleted");
