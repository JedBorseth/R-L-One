// node spreads.mjs <paths…>: rows of conditional spreads → given({ … }) and present([ … ]) (packages/domain/src/given.ts).
import { File, filesUnder, format, relImport, ts } from "./lib.mjs";
const un = (e) => { while (ts.isParenthesizedExpression(e)) e = e.expression; return e; };
const count = { objects: 0, fields: 0, lists: 0, entries: 0 }; const changed = [];
const squash = (s) => s.replace(/\s+/g, " ");
const bool = (e) => { e = un(e); if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) return true; if (ts.isBinaryExpression(e)) { const k = e.operatorToken.kind, S = ts.SyntaxKind; if ([S.EqualsEqualsEqualsToken, S.ExclamationEqualsEqualsToken, S.EqualsEqualsToken, S.ExclamationEqualsToken, S.LessThanToken, S.GreaterThanToken, S.LessThanEqualsToken, S.GreaterThanEqualsToken, S.InKeyword, S.InstanceOfKeyword].includes(k)) return true; if (k === S.AmpersandAmpersandToken || k === S.BarBarToken) return bool(e.left) && bool(e.right); } return false; };
const loose = (e) => { e = un(e); return ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind) || ts.isConditionalExpression(e) || ts.isArrowFunction(e); };
for (const path of filesUnder(process.argv.slice(2))) {
  if (/\/(given|literals)\.ts$/.test(path) || /routes\/s\//.test(path)) continue;
  const f = new File(path);
  const noComment = (n) => !/\/\/|\/\*/.test(f.t(n).replace(/(["'`])(?:\\.|(?!\1)[\s\S])*\1/g, ""));
  /** `...(x === undefined ? {} : { k: x })` → `k: x`, the text of a field given() can take. */
  const field = (q) => {
    if (!ts.isSpreadAssignment(q)) return null;
    const c = un(q.expression); if (!ts.isConditionalExpression(c) || !noComment(q)) return null;
    const a = un(c.whenTrue), b = un(c.whenFalse), empty = (x) => ts.isObjectLiteralExpression(x) && x.properties.length === 0;
    const some = empty(a) ? b : empty(b) ? a : null; if (!some || !ts.isObjectLiteralExpression(some) || some.properties.length !== 1) return null;
    const p = some.properties[0]; let key, value, node;
    if (ts.isShorthandPropertyAssignment(p)) { key = value = p.name.text; node = p.name; } else if (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name)) { key = f.t(p.name); value = f.t(p.initializer); node = p.initializer; } else return null;
    const when = un(c.condition), shown = some === a;
    const write = (v) => (v === key ? key : `${key}: ${v}`);
    if (ts.isBinaryExpression(when)) {
      const op = f.t(when.operatorToken), right = f.t(when.right), left = f.t(when.left);
      if ((op === "===" && !shown) || (op === "!==" && shown)) {
        if (squash(left) === squash(value)) {
          if (right === "undefined") return write(value);
          const v = loose(node) ? `(${value})` : value;
          if (right === "null") return `${key}: ${v} ?? undefined`;
          if (right === '""') return `${key}: ${v} || undefined`;
        }
      }
    }
    if (shown && squash(f.t(when)) === squash(value) && !bool(when)) return `${key}: ${loose(node) ? `(${value})` : value} || undefined`;
    const w = f.t(c.condition), v = ts.isArrowFunction(un(node)) ? `(${value})` : value;
    return shown ? `${key}: ${w} ? ${v} : undefined` : `${key}: ${w} ? undefined : ${v}`;
  };
  for (let round = 0; round < 3; round++) {
    f.walk((n) => {
      if (!process.env.LISTS_ONLY && ts.isObjectLiteralExpression(n) && !(n.parent && ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)) {
        const ps = [...n.properties], got = ps.map(field);
        let done = false;
        for (let i = 0; i < ps.length; ) {
          if (got[i] === null) { i++; continue; }
          let j = i; while (j + 1 < ps.length && got[j + 1] !== null) j++;
          const many = j > i, tall = f.t(ps[i]).split("\n").length > 2;
          const keys = got.slice(i, j + 1).map((g) => /^[\w$"']+/.exec(g)[0]);
          if ((many || tall) && new Set(keys).size === keys.length) {
            const whole = i === 0 && j === ps.length - 1;
            const text = `given({ ${got.slice(i, j + 1).join(", ")} })`;
            if (whole && !ts.isArrowFunction(n.parent)) f.replace(n, text);
            else if (whole && ts.isParenthesizedExpression(n.parent)) f.replace(n, text);
            else f.cut(ps[i].getStart(f.sf), ps[j].getEnd(), `...${text}`);
            count.objects++; count.fields += j - i + 1; done = true;
          }
          i = j + 1;
        }
        if (done) return false;
      }
      if (ts.isArrayLiteralExpression(n)) {
        const es = [...n.elements]; let hits = 0, tall = false;
        const out = es.map((e) => {
          if (!ts.isSpreadElement(e) || !noComment(e)) return f.t(e);
          const c = un(e.expression); if (!ts.isConditionalExpression(c)) return f.t(e);
          const a = un(c.whenTrue), b = un(c.whenFalse), empty = (x) => ts.isArrayLiteralExpression(x) && x.elements.length === 0;
          const some = empty(a) ? b : empty(b) ? a : null;
          if (!some || !ts.isArrayLiteralExpression(some) || some.elements.length !== 1 || ts.isSpreadElement(some.elements[0])) return f.t(e);
          const x = some.elements[0]; if (["undefined", "false"].includes(f.t(x))) return f.t(e);
          hits++; if (f.t(e).includes("\n")) tall = true;
          const v = loose(x) ? `(${f.t(x)})` : f.t(x), w = f.t(c.condition), par = ts.isBinaryExpression(un(c.condition)) && un(c.condition).operatorToken.kind === ts.SyntaxKind.BarBarToken && !ts.isParenthesizedExpression(c.condition) ? `(${w})` : w;
          if (some === a) return bool(c.condition) ? `${par} && ${v}` : `${w} ? ${f.t(x)} : undefined`;
          const cond = un(c.condition);
          if (ts.isBinaryExpression(cond) && f.t(cond.operatorToken) === "===") return `${f.t(cond.left)} !== ${f.t(cond.right)} && ${v}`;
          if (ts.isBinaryExpression(cond) && f.t(cond.operatorToken) === "!==") return `${f.t(cond.left)} === ${f.t(cond.right)} && ${v}`;
          if (ts.isPrefixUnaryExpression(cond) && cond.operator === ts.SyntaxKind.ExclamationToken && bool(cond.operand)) return `${f.t(cond.operand)} && ${v}`;
          return `${w} ? undefined : ${f.t(x)}`;
        });
        if (hits && (tall || hits > 1) && es.every((e) => noComment(e) || !ts.isSpreadElement(e))) {
          f.replace(n, `present([${f.text.slice(n.getStart(f.sf) + 1, es[0].getStart(f.sf)).trim() ? f.text.slice(n.getStart(f.sf) + 1, es[0].getStart(f.sf)) : ""}${out.map((t, i) => (i ? f.text.slice(es[i - 1].getEnd(), es[i].getStart(f.sf)) : "") + t).join("")}])`);
          count.lists++; count.entries += hits; return false;
        }
      }
    });
    if (!f.edits.length) break; f.apply();
  }
  if (f.text === f.before) continue;
  const inDomain = path.startsWith("packages/domain/src/");
  f.imports(inDomain ? relImport(path, "packages/domain/src/given.ts") : "@rl-one/domain/given", ["given", "present"], true);
  if (f.save()) changed.push(path);
}
format(changed);
console.log(`${changed.length} files:`, count);
