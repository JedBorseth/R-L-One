// at-once.mjs: `Effect.all([…], { concurrency: "unbounded" })` in the server becomes `atOnce([…])` (shared/atOnce.ts).
import { dirname, relative } from "node:path";
import { File, filesUnder, format, ts } from "./lib.mjs";
const changed = [];
for (const path of filesUnder(["apps/server/src"])) {
  if (/\/seed\/|shared\/(atOnce|fewerTrips)\.ts$/.test(path)) continue;
  const f = new File(path);
  for (let again = true; again; ) {
    again = false;
    f.walk((n) => {
      if (ts.isCallExpression(n) && f.t(n.expression) === "Effect.all" && n.arguments.length === 2 && /^\{\s*concurrency: "unbounded",?\s*\}$/.test(f.t(n.arguments[1]))) {
        // The list moves two columns left, and the SQL in it with it: the formatter leaves that alone.
        const list = f.t(n.arguments[0]), moved = /^Effect\.all\(\n/.test(f.t(n));
        f.replace(n, `atOnce(${moved ? list.replace(/\n {2}/g, "\n") : list})`); again = true; return false;
      }
    });
    if (again) f.apply();
  }
  const from = relative(dirname(path), "apps/server/src/shared/atOnce.ts");
  f.imports(from.startsWith(".") ? from : `./${from}`, ["atOnce"]);
  if (f.save()) changed.push(path);
}
console.log(changed.length, "files"); format(changed);
