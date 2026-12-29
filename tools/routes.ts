/**
 * Regenerate apps/web/src/routeTree.gen.ts from the files under apps/web/src/routes.
 *
 *   pnpm routes            write the file
 *   pnpm routes --check    exit 1 if the committed file is not what the generator writes
 *
 * The router's Vite plugin writes that file, and until now only did so while `pnpm dev` or a
 * build was running, so a new route meant starting the dev server or editing a generated file
 * by hand. This loads the web app's Vite config, which is enough to make the plugin write it,
 * and starts no server. Run it after adding, renaming or removing a route file.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const web = resolve(import.meta.dirname, "../apps/web");
const file = join(web, "src/routeTree.gen.ts");
const check = process.argv.includes("--check");

if (!existsSync(join(web, "node_modules"))) {
  console.error("Dependencies are not installed in this checkout: run `pnpm install` first.");
  process.exit(1);
}

const before = existsSync(file) ? readFileSync(file, "utf8") : "";
process.chdir(web);
const vite = (await import(
  pathToFileURL(createRequire(join(web, "package.json")).resolve("vite")).href
)) as { resolveConfig: (config: object, command: "build" | "serve") => Promise<unknown> };
await vite.resolveConfig({ logLevel: "silent" }, "build");

// The plugin writes the file as the config resolves; give a slow disk a moment to show it.
const written = (): string => (existsSync(file) ? readFileSync(file, "utf8") : "");
for (let i = 0; i < 20 && written() === ""; i++) spawnSync("sleep", ["0.25"]);
const after = written();

if (after === before) {
  console.log("apps/web/src/routeTree.gen.ts is up to date.");
  process.exit(0);
}
if (check) {
  // A check changes nothing: put back what was there.
  if (before !== "") writeFileSync(file, before);
  console.error(
    "apps/web/src/routeTree.gen.ts is not what the generator writes for the route files.\n" +
      "Run `pnpm routes` and commit the result. Never edit that file by hand.",
  );
  process.exit(1);
}
console.log("Regenerated apps/web/src/routeTree.gen.ts. Commit it with the route files.");
process.exit(0);
