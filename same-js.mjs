// node same-js.mjs [--base REF] [paths…]: which changed files still compile to the same JavaScript
// (so only comments and types changed), and which do not.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { ts } from "./codemods/lib.mjs";
const args = process.argv.slice(2);
const i = args.indexOf("--base");
const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1e9 });
const started = () => { for (const ref of ["origin/trim/base", "origin/main"]) try { return execFileSync("git", ["merge-base", "HEAD", ref], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* next */ } throw new Error("no base: git fetch origin trim/base"); };
const base = i >= 0 ? args.splice(i, 2)[1] : started();
const js = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { target: 99, module: 99, jsx: 1, removeComments: true, verbatimModuleSyntax: true } }).outputText.replace(/^import type .*$/gm, "").replace(/\s+/g, " ");
const same = [], other = [];
for (const f of git("diff", "--name-only", "--no-renames", base, "--", ...(args.length ? args : ["."])).split("\n").filter((f) => /\.(ts|tsx)$/.test(f))) {
  let old; try { old = execFileSync("git", ["show", `${base}:${f}`], { encoding: "utf8", maxBuffer: 1e9, stdio: ["ignore", "pipe", "ignore"] }); } catch { /* new */ }
  (old !== undefined && existsSync(f) && js(old, f) === js(readFileSync(f, "utf8"), f) ? same : other).push(f);
}
console.log(`${same.length} files: same JavaScript. ${other.length} files: code changed${other.length ? ":" : "."}`);
for (const f of other.slice(0, 200)) console.log(`  ${f}`);
