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
for (const path of filesUnder(["apps/web/src/rpc"])) callsIn.set(path, new Set([...new File(path).text.matchAll(/\b(?:RlOneClient|rpc)\s*\.\s*(?:query|mutation|lookup)\(\s*"(\w+)"/g)].map((m) => groupOf.get(m[1])).filter(Boolean)));
const count = {}; const did = (k, n = 1) => { count[k] = (count[k] ?? 0) + n; };
const changed = [];
for (const path of filesUnder(["apps/web/src"])) {
  // The client itself, and what runs on the worker, which has the whole contract.
  if (/\/(rpc-client|lib\/paged-list)\.ts$|apps\/web\/src\/server\//.test(path)) continue;
  const f = new File(path);
  if (!/RlOneClient|callsOf|addCalls|"page[A-Z]/.test(f.text)) continue;
  // A file done before keeps its `rpc`.
  const old = f.sf.statements.find((s) => /^(const rpc = callsOf|callsOf|addCalls)\(/.test(f.t(s)));
  const brought = new Set(f.sf.statements.filter((s) => ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly && !(s.importClause?.namedBindings?.elements ?? []).every((e) => e.isTypeOnly)).flatMap((s) => [...(callsIn.get(resolve(path, s.moduleSpecifier.text)) ?? [])]));
  const groups = new Set(); let direct = old !== undefined && ts.isVariableStatement(old);
  f.walk((n) => {
    if (ts.isImportDeclaration(n)) return false;
    // `RlOneClient.query("x", …)`, and the name of a list that `lib/paged-list.ts` asks for.
    if (ts.isIdentifier(n) && n.text === "RlOneClient") { f.replace(n, "rpc"); direct = true; did("calls"); }
    if (ts.isStringLiteral(n) && groupOf.has(n.text)) {
      const c = n.parent, on = ts.isCallExpression(c) && c.arguments[0] === n ? f.t(c.expression) : "";
      if (/^(RlOneClient|rpc)\s*\.\s*(query|mutation|lookup)$/.test(on) || (/^page[A-Z]/.test(n.text) && !/^canCall$|\.canCall$/.test(on) && !ts.isTypeNode(c))) groups.add(groupOf.get(n.text));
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
  if (client) { const have = client.importClause.namedBindings.elements.map((e) => f.t(e)).filter((x) => !["RlOneClient", "callsOf", "addCalls"].includes(x)); f.replace(client, `import { ${[...have, made].join(", ")} } from "@/rpc-client";`); }
  else f.cut(f.sf.statements[0].getStart(f.sf), f.sf.statements[0].getStart(f.sf), `import { ${made} } from "@/rpc-client";\n`);
  f.apply();
  if (f.save()) { changed.push(path); did("files"); if (names.length > 1) did("files of several groups"); if (!direct) did("lists"); }
}
console.log(JSON.stringify(count));
format(changed);
