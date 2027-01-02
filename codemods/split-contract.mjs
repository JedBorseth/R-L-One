// split-contract.mjs: every file that calls the server names the groups it calls (`callsOf(PurchasingRpcs)`), so a page loads
// only its own part of the contract. Run from the repository; it can be run again after a merge.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { File, filesUnder, format, ts } from "./lib.mjs";
const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const domain = await import(pathToFileURL(`${top}/packages/domain/src/index.ts`).href);
const groupOf = new Map();
for (const [name, g] of Object.entries(domain)) if (/Rpcs$/.test(name) && name !== "RlOneRpcs" && g?.requests) for (const tag of g.requests.keys()) groupOf.set(tag, name);
/** The groups a file's own calls are in, for the lists of the files that import it. */
const callsIn = new Map();
const resolve = (from, to) => { const base = to.startsWith("@/") ? `apps/web/src/${to.slice(2)}` : to.startsWith(".") ? new URL(to, `file:///${from}`).pathname.slice(1) : null; return base && [`${base}.ts`, `${base}.tsx`].find((p) => callsIn.has(p)); };
/** Whether `c` is a call to the server: `RlOneClient.query("x", …)`, `queriesOf(key)("x")`, or `query("x")` after `const query = queriesOf(key)`. */
const CLIENT = /^(RlOneClient|rpc)\s*\.\s*(query|mutation|lookup)$/, OF = /^((RlOneClient|rpc)\s*\.\s*)?queriesOf\(/;
/** Also `increaseQuery(id)("x")` after `const increaseQuery = (id) => queriesOf(key, …)`. */
const callers = (f) => {
  const names = new Set(), makers = new Set();
  f.walk((n) => {
    if (!ts.isVariableDeclaration(n) || !ts.isIdentifier(n.name) || !n.initializer) return;
    const i = n.initializer;
    if (ts.isCallExpression(i) && OF.test(f.t(i)) && !ts.isCallExpression(i.expression)) names.add(n.name.text);
    if (ts.isArrowFunction(i) && ts.isCallExpression(i.body) && OF.test(f.t(i.body)) && !ts.isCallExpression(i.body.expression)) makers.add(n.name.text);
  });
  return (c) => {
    const e = c.expression, on = f.t(e);
    return CLIENT.test(on) || (ts.isCallExpression(e) && (OF.test(on) || (ts.isIdentifier(e.expression) && makers.has(e.expression.text)))) || (ts.isIdentifier(e) && names.has(on));
  };
};
for (const path of filesUnder(["apps/web/src/rpc"])) {
  const f = new File(path), calls = callers(f), groups = new Set();
  f.walk((n) => { const c = n.parent; if (ts.isStringLiteral(n) && groupOf.has(n.text) && ts.isCallExpression(c) && c.arguments[0] === n && calls(c)) groups.add(groupOf.get(n.text)); });
  callsIn.set(path, groups);
}
const count = {}; const did = (k, n = 1) => { count[k] = (count[k] ?? 0) + n; };
const changed = [];
for (const path of filesUnder(["apps/web/src"])) {
  const g = new File(path), from = g.sf.statements.find((s) => ts.isImportDeclaration(s) && s.moduleSpecifier.text === "@/rpc-client" && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings));
  const names = from?.importClause.namedBindings.elements.map((e) => g.t(e)) ?? [], moved = names.filter((x) => /^(codesQuery|editedCodesQuery)$/.test(x));
  if (!moved.length) continue;
  const kept = names.filter((x) => !moved.includes(x));
  g.replace(from, `${kept.length ? `import { ${kept.join(", ")} } from "@/rpc-client";\n` : ""}import { ${moved.join(", ")} } from "@/rpc/codes";`); g.apply(); if (g.save()) { changed.push(path); did("codes"); }
}
for (const path of filesUnder(["apps/web/src"])) {
  // The client itself, and what runs on the worker, which has the whole contract.
  if (/\/(rpc-client|lib\/paged-list)\.ts$|apps\/web\/src\/server\//.test(path)) continue;
  const f = new File(path);
  if (!/RlOneClient|callsOf|addCalls|queriesOf|odesQuery|"page[A-Z]/.test(f.text)) continue;
  const calls = callers(f);
  // A file done before keeps its `rpc`.
  const old = f.sf.statements.find((s) => /^(const rpc = callsOf|callsOf|addCalls)\(/.test(f.t(s)));
  const brought = new Set(f.sf.statements.filter((s) => ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly && !(s.importClause?.namedBindings?.elements ?? []).every((e) => e.isTypeOnly)).flatMap((s) => [...(callsIn.get(resolve(path, s.moduleSpecifier.text)) ?? [])]));
  const groups = new Set(); let direct = old !== undefined && ts.isVariableStatement(old);
  f.walk((n) => {
    if (ts.isImportDeclaration(n)) return false;
    // `RlOneClient.query("x", …)`, and the name of a list that `lib/paged-list.ts` asks for.
    if (ts.isIdentifier(n) && n.text === "RlOneClient") { f.replace(n, "rpc"); direct = true; did("calls"); }
    if (ts.isIdentifier(n) && n.text === "queriesOf" && !ts.isPropertyAccessExpression(n.parent)) { f.replace(n, "rpc.queriesOf"); direct = true; did("calls by key"); }
    if (ts.isStringLiteral(n) && groupOf.has(n.text)) {
      const c = n.parent, on = ts.isCallExpression(c) && c.arguments[0] === n ? f.t(c.expression) : "";
      if ((ts.isCallExpression(c) && c.arguments[0] === n && calls(c)) || (/^page[A-Z]/.test(n.text) && !/^canCall$|\.canCall$/.test(on) && !ts.isTypeNode(c))) groups.add(groupOf.get(n.text));
    }
  });
  // A list's group that an `rpc/` file it imports names already.
  if (!direct) for (const g of brought) groups.delete(g);
  if (!direct && groups.size === 0) { if (old) { f.cut(old.getFullStart(), old.getEnd(), ""); f.apply(); if (f.save()) { changed.push(path); did("no longer named"); } } continue; }
  const names = [...groups].sort();
  const at = f.sf.statements.filter(ts.isImportDeclaration).at(-1).getEnd();
  const text = direct ? `const rpc = callsOf(${names.join(", ")});` : `addCalls(${names.join(", ")});`;
  if (old) f.replace(old, text); else f.cut(at, at, `\n\n${text}\n`);
  f.apply();
  // The imports: the groups from the domain, `callsOf` from the client.
  const dom = f.sf.statements.find((s) => ts.isImportDeclaration(s) && s.moduleSpecifier.text === "@rl-one/domain" && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings));
  if (dom) {
    const typed = dom.importClause.isTypeOnly, have = dom.importClause.namedBindings.elements.map((e) => (typed ? `type ${f.t(e)}` : f.t(e)));
    f.replace(dom, `import { ${[...new Set([...have, ...names])].join(", ")} } from "@rl-one/domain";`);
  } else f.cut(0, 0, `import { ${names.join(", ")} } from "@rl-one/domain";\n`);
  // Applied one at a time: two edits at the top of a file would leave one out.
  f.apply();
  const made = direct ? "callsOf" : "addCalls";
  const client = f.sf.statements.find((s) => ts.isImportDeclaration(s) && s.moduleSpecifier.text === "@/rpc-client");
  if (client) { const have = client.importClause.namedBindings.elements.map((e) => f.t(e)).filter((x) => !["RlOneClient", "queriesOf", "callsOf", "addCalls"].includes(x)); f.replace(client, `import { ${[...have, made].join(", ")} } from "@/rpc-client";`); }
  else f.cut(f.sf.statements[0].getStart(f.sf), f.sf.statements[0].getStart(f.sf), `import { ${made} } from "@/rpc-client";\n`);
  f.apply();
  if (f.save()) { changed.push(path); did("files"); if (names.length > 1) did("files of several groups"); if (!direct) did("lists"); }
}
console.log(JSON.stringify(count));
format(changed);
