// node server.mjs <paths…>: the server's shared helpers in place of what they stand for.
//  1. `Context.Service<X, { …signatures… }>()` with a layer → the signatures inferred from `make`
//  2. `Schema.decodeUnknownEffect(Schema.Array(…))` used as `flatMap(decode), orDie` → rowsOf / rowsAs
//  3. `new ValidationFailed({ message })` and friends → invalid(), notFound(), invalidState()
//  4. `effect.pipe(sql.withTransaction, catchTag("SqlError", die))` → atomic(sql)
import { File, filesUnder, format, relImport, ts } from "./lib.mjs";
const skip = (process.env.SKIP ?? "").split(",");
const paths = process.argv.slice(2);
const count = { services: 0, rows: 0, refusals: 0, atomic: 0 };
const changed = [];
const SHARED = "apps/server/src/shared";
for (const path of filesUnder(paths, /\.ts$/)) {
  if (path.startsWith(`${SHARED}/rows.ts`) || path.startsWith(`${SHARED}/refusals.ts`)) continue;
  const f = new File(path);
  // 1. services
  if (!skip.includes("services")) {
    f.walk((n) => {
      if (!ts.isClassDeclaration(n) || !n.name) return;
      const base = n.heritageClauses?.[0]?.types[0];
      const call = base?.expression;
      if (!call || !ts.isCallExpression(call) || call.arguments.length !== 1 || !ts.isCallExpression(call.expression)) return;
      const inner = call.expression;
      if (f.t(inner.expression) !== "Context.Service" || inner.typeArguments?.length !== 2 || !ts.isTypeLiteralNode(inner.typeArguments[1])) return;
      const name = n.name.text, shape = inner.typeArguments[1];
      const layer = n.members.find((m) => ts.isPropertyDeclaration(m) && m.name.getText(f.sf) === "layer");
      let eff = layer?.initializer;
      if (!eff) return;
      while (ts.isCallExpression(eff) && ts.isPropertyAccessExpression(eff.expression) && eff.expression.name.text === "pipe") eff = eff.expression.expression;
      if (!ts.isCallExpression(eff) || f.t(eff.expression) !== "Layer.effect" || eff.arguments.length !== 2 || f.t(eff.arguments[0]) !== name) return;
      const make = eff.arguments[1];
      if (!ts.isCallExpression(make) || f.t(make.expression) !== "Effect.gen") return;
      // `this`, or the class's own statics, would read differently from inside `make`.
      const gen = make.arguments.at(-1);
      let body = f.t(make);
      const start = make.getStart(f.sf);
      const inEdits = [];
      const returns = gen.body?.statements?.at(-1);
      if (!returns || !ts.isReturnStatement(returns) || !returns.expression) return;
      const r = returns.expression;
      let object;
      if (ts.isCallExpression(r) && f.t(r.expression) === `${name}.of` && r.arguments.length === 1) { object = r.arguments[0]; inEdits.push([r.getStart(f.sf) - start, object.getStart(f.sf) - start, ""], [object.getEnd() - start, r.getEnd() - start, ""]); }
      else if (ts.isObjectLiteralExpression(r)) object = r; else return;
      // A signature's comment goes to the implementation when that has none.
      for (const m of shape.members) {
        const docs = ts.getJSDocCommentsAndTags(m).filter((d) => ts.isJSDoc(d));
        if (!docs.length || !m.name) continue;
        const key = m.name.getText(f.sf);
        let target;
        for (const s of gen.body.statements) if (ts.isVariableStatement(s) && s.declarationList.declarations[0]?.name.getText(f.sf) === key) target = s;
        if (!target && object && ts.isObjectLiteralExpression(object)) target = object.properties.find((p) => p.name?.getText(f.sf) === key && !ts.isShorthandPropertyAssignment(p));
        if (!target) continue;
        const lead = ts.getLeadingCommentRanges(f.text, target.getFullStart()) ?? [];
        if (lead.length) continue;
        inEdits.push([target.getStart(f.sf) - start, target.getStart(f.sf) - start, `${f.text.slice(docs[0].getStart(f.sf), docs[0].getEnd())}\n`]);
      }
      for (const m of shape.members) {
        const sig = ts.isMethodSignature(m) ? m : m.type && ts.isFunctionTypeNode(m.type) ? m.type : undefined;
        if (!sig || !m.name || !object || !ts.isObjectLiteralExpression(object)) continue;
        let impl = object.properties.find((p) => p.name?.getText(f.sf) === m.name.getText(f.sf));
        if (!impl) continue;
        if (ts.isPropertyAssignment(impl)) impl = impl.initializer;
        if (ts.isCallExpression(impl)) impl = impl.arguments.find((a) => ts.isFunctionExpression(a) || ts.isArrowFunction(a)) ?? impl;
        if (!(ts.isFunctionExpression(impl) || ts.isArrowFunction(impl) || ts.isMethodDeclaration(impl))) continue;
        for (const [i, p] of impl.parameters.entries()) {
          const from = sig.parameters[i];
          if (p.type || p.initializer || !from?.type) continue;
          const bare = ts.isArrowFunction(impl) && impl.parameters.length === 1 && f.text.slice(impl.getStart(f.sf), impl.getEnd())[0] !== "(";
          const typed = `${f.t(p.name)}${from.questionToken ? "?" : ""}: ${f.t(from.type)}`;
          inEdits.push([p.getStart(f.sf) - start, p.getEnd() - start, bare ? `(${typed})` : typed]);
          count.typed = (count.typed ?? 0) + 1;
        }
      }
      for (const [a, b, s] of inEdits.sort((x, y) => y[0] - x[0])) body = body.slice(0, a) + s + body.slice(b);
      f.cut(inner.typeArguments[0].getStart(f.sf), inner.typeArguments[1].getEnd(), name);
      const close = call.getEnd() - 1;
      f.cut(close, close, `, {\n  make: ${body},\n}`);
      f.replace(make, `${name}.make`);
      count.services++;
    });
    f.apply();
  }
  // 2. rows
  if (!skip.includes("rows")) {
    const decoders = new Map();
    f.walk((n) => {
      if (!ts.isVariableDeclaration(n) || !ts.isIdentifier(n.name) || !n.initializer || !ts.isCallExpression(n.initializer)) return;
      const c = n.initializer;
      if (f.t(c.expression) !== "Schema.decodeUnknownEffect" || c.arguments.length !== 1) return;
      const arr = c.arguments[0];
      if (!ts.isCallExpression(arr) || f.t(arr.expression) !== "Schema.Array" || arr.arguments.length !== 1) return;
      decoders.set(n.name.text, { node: n, row: arr.arguments[0], uses: [], other: 0 });
    });
    f.walk((n) => {
      if (!ts.isIdentifier(n) || !decoders.has(n.text)) return;
      const d = decoders.get(n.text);
      if (d.node.name === n) return;
      const flat = n.parent, pipe = flat?.parent;
      if (ts.isCallExpression(flat) && f.t(flat.expression) === "Effect.flatMap" && flat.arguments[0] === n && flat.arguments.length === 1 && ts.isCallExpression(pipe) && ts.isPropertyAccessExpression(pipe.expression) && pipe.expression.name.text === "pipe") {
        const i = pipe.arguments.indexOf(flat), next = pipe.arguments[i + 1];
        if (i >= 0 && next && f.t(next) === "Effect.orDie") { d.uses.push([flat, next]); return; }
      }
      d.other++;
    });
    for (const [name, d] of decoders) {
      const exported = ts.isVariableStatement(d.node.parent.parent) && d.node.parent.parent.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (d.other || !d.uses.length || exported) continue;
      let read = name.replace(/^decode/, "read"); if (read === name || f.uses(read)) read = `${name}Rows`;
      if (f.uses(read)) continue;
      const row = d.row;
      const struct = ts.isCallExpression(row) && f.t(row.expression) === "Schema.Struct" && row.arguments.length === 1;
      f.replace(d.node, `${read} = ${struct ? `rowsOf(${f.t(row.arguments[0])})` : `rowsAs(${f.t(row)})`}`);
      for (const [flat, die] of d.uses) { f.cut(flat.getStart(f.sf), die.getEnd(), read); count.rows++; }
    }
    f.apply();
  }
  // 3. refusals
  if (!skip.includes("refusals")) {
    const own = new Set();
    const SAME = {
      invalid: /^(?:export )?const invalid = \((\w+): string\)(?:: ValidationFailed)? => new ValidationFailed\(\{ (?:message|message: \1) \}\)$/,
      notFound: /^(?:export )?const notFound = \((\w+): string, (\w+): string(?: \| number)?\)(?:: NotFound)? => new NotFound\(\{ (?:entity|entity: \1), (?:key|key: \2|key: String\(\2\)) \}\)$/,
      invalidState: /^(?:export )?const invalidState = \((\w+): string, (\w+): string(?: \| number)?, (\w+): string\)(?:: InvalidState)? => new InvalidState\(\{ (?:entity|entity: \1), (?:key|key: \2|key: String\(\2\)), (?:message|message: \3) \}\)$/,
    };
    f.walk((n) => {
      if (!(ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) || !n.name || !["invalid", "notFound", "invalidState"].includes(f.t(n.name))) return;
      const st = n.parent?.parent, flat = ts.isVariableStatement(st ?? n) ? f.t(st).replace(/\s+/g, " ").replace(/;$/, "").replace(/,\s*\)/g, ")").replace(/,\s*\}/g, " }") : "";
      if (SAME[f.t(n.name)].test(flat) && !/^export/.test(flat)) { f.cut(st.getFullStart(), st.getEnd()); count.ownHelpers = (count.ownHelpers ?? 0) + 1; }
      else own.add(f.t(n.name));
    });
    f.apply();
    for (let again = true; again; ) {
      again = false;
      f.walk((n) => {
        if (!ts.isNewExpression(n) || n.arguments?.length !== 1 || !ts.isObjectLiteralExpression(n.arguments[0])) return;
        const what = f.t(n.expression), o = {};
        for (const p of n.arguments[0].properties) { if (ts.isPropertyAssignment(p)) o[p.name.getText(f.sf)] = f.t(p.initializer); else if (ts.isShorthandPropertyAssignment(p)) o[p.name.text] = p.name.text; else return; }
        const keys = Object.keys(o).sort().join();
        if (/\/\/|\/\*/.test(n.arguments[0].getFullText(f.sf).replace(/(["'`]).*?\1/gs, ""))) return;
        const key = (k) => (/^String\(([^()]*(?:\([^()]*\))?[^()]*)\)$/.exec(k)?.[1] ?? k);
        let to;
        if (what === "ValidationFailed" && keys === "message") to = `invalid(${o.message})`;
        else if (what === "NotFound" && keys === "entity,key") to = `notFound(${o.entity}, ${key(o.key)})`;
        else if (what === "InvalidState" && keys === "entity,key,message") to = `invalidState(${o.entity}, ${key(o.key)}, ${o.message})`;
        if (!to || own.has(to.slice(0, to.indexOf("(")))) return;
        f.replace(n, to); count.refusals++; return false;
      });
      if (f.edits.length) { f.apply(); again = true; }
    }
  }
  // 4. transactions
  if (!skip.includes("atomic")) {
    f.walk((n) => {
      if (!ts.isArrowFunction(n) || n.parameters.length !== 1 || ts.isBlock(n.body)) return;
      const p = f.t(n.parameters[0].name), flat = f.t(n.body).replace(/\s+/g, " ").replace(/,\s*\)/g, ")").replace(/\( /g, "(");
      if (flat === `${p}.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die))`) { f.replace(n, "atomic(sql)"); count.atomic++; return false; }
    });
    f.apply();
  }
  if (f.text === f.before) continue;
  f.imports(relImport(path, `${SHARED}/rows.ts`), ["rowsOf", "rowsAs", "atomic"], true);
  f.imports(relImport(path, `${SHARED}/refusals.ts`), ["invalid", "notFound", "invalidState"]);
  if (f.save()) changed.push(path);
}
format(changed);
console.log(`${changed.length} files:`, count);
