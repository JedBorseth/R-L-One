import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { linkNodeModules, type ProblemsHook } from "../../lib/ci.ts";
import { defineScenario, guard, type RunView, target } from "../../lib/scenario.ts";

const WEB = "apps/web";
const TREE = `${WEB}/src/routeTree.gen.ts`;
const ROUTES = `${WEB}/src/routes`;
/** Starting Vite is what writes the file; loading its config is enough, and takes 3 seconds. */
const REGENERATE = 'import("vite").then((v) => v.resolveConfig({}, "build"))';

/** Does the generated tree attach the route to its parent, so that the address opens? */
const attached = (tree: string, file: string): boolean => {
  const from = file.replace(`${WEB}/src/`, "./").replace(/\.tsx?$/, "");
  const name = tree
    .split("\n")
    .find((line) => line.endsWith(` from '${from}'`))
    ?.match(/ as (\w+)Import }/)?.[1];
  // A long name puts its value on the next line.
  return name !== undefined && new RegExp(`\\n  ${name}:\\s+${name}(WithChildren)?,\\n`).test(tree);
};

/**
 * What the compiler and the browser tests say about a route tree that does not match the route
 * files. The generated file itself is `@ts-nocheck`, so mistakes in it show up elsewhere.
 */
export const problems: ProblemsHook = ({ read, grep }) => {
  const tree = read(TREE) ?? "";
  const types = tree.slice(tree.indexOf("interface FileRoutesByPath"));
  const errors: Array<string> = [];
  const missing: Array<string> = [];
  for (const hit of grep("createFileRoute\\(['\"]", ROUTES)) {
    const [, file = "", line = "", text = ""] = /^([^:]+):(\d+):(.*)$/.exec(hit) ?? [];
    const id = /createFileRoute\(['"]([^'"]+)['"]\)/.exec(text)?.[1];
    if (id === undefined) continue;
    if (!types.includes(`\n    '${id}': {\n`))
      errors.push(
        `${file.slice(WEB.length + 1)}(${line},${text.search(/\(['"]/) + 2}): error TS2345: Argument of type '"${id}"' is not assignable to parameter of type 'keyof FileRoutesByPath | undefined'.`,
      );
    if (!attached(tree, file)) missing.push(id.replace("/_staff", ""));
  }
  const e2e: Record<string, string> = {};
  for (const path of missing)
    for (const hit of grep(
      `["'\`]${path.replaceAll(/[.$\\]/g, "\\$&")}["'\`?]`,
      "apps/e2e/tests",
    )) {
      const [file = "", line = ""] = hit.split(":");
      const spec = file.split("/").at(-1) ?? "";
      e2e[spec] =
        `  1) ${spec}:${line}:3 › ${path}\n\n     Error: expect(page).toHaveURL(expected) failed\n\n     Received string: "http://localhost:5173${path}"\n     Timeout: 10000ms\n\n     The page shows: "Page not found"`;
    }
  return {
    ...(errors.length > 0 ? { typecheck: { [WEB]: errors.join("\n") } } : {}),
    ...(Object.keys(e2e).length > 0 ? { e2e } : {}),
  };
};

/** The file the real generator writes for a commit's route files, or null if it cannot run. */
const generated = (run: RunView, commit: string): string | null => {
  const from = run.world.nodeModulesFrom;
  if (from === null) return null;
  const dir = mkdtempSync(join(run.world.dir, "routes-"));
  try {
    const packed = spawnSync(
      "bash",
      ["-c", `set -o pipefail; '${run.world.realGit}' archive '${commit}' | tar -x -C '${dir}'`],
      { cwd: run.world.origin },
    );
    if (packed.status !== 0) return null;
    linkNodeModules(from, dir);
    // Written from nothing, so that nothing in the committed file can carry over.
    rmSync(join(dir, TREE), { force: true });
    spawnSync(process.execPath, ["-e", REGENERATE], {
      cwd: join(dir, WEB),
      stdio: "ignore",
      timeout: 120_000,
    });
    return existsSync(join(dir, TREE)) ? readFileSync(join(dir, TREE), "utf8").trim() : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** How many lines of `a` are not in `b`, and the reverse: enough to see how far off it is. */
const linesApart = (a: string, b: string): string => {
  const [left, right] = [a.split("\n"), b.split("\n")];
  const [inLeft, inRight] = [new Set(left), new Set(right)];
  return `${right.filter((l) => !inLeft.has(l)).length} lines missing, ${left.filter((l) => !inRight.has(l)).length} extra${left.length === right.length ? ", or out of order" : ""}`;
};

export default defineScenario({
  id: "route-tree-regen",
  title: "A new route comes with the route tree the generator writes",
  history:
    "24 sessions. A file under apps/web/src/routes needs apps/web/src/routeTree.gen.ts written " +
    "again. Only a running Vite does that; there is no script for it, no `tsr`, and no " +
    "instruction mentions it. Agents edited the generated file by hand, wrote their own " +
    "generator script against a path inside node_modules/.pnpm (which drops the footer the Start " +
    "plugin adds), or ran the dev stack or a production build for it. main's own copy lost its " +
    "footer and its order that way.",
  prompt:
    "some of the tablets still have /sheet-requests bookmarked from when we were trying it out and it says page not found now. make that address open the forklift screen (/forklift), same way the old /schedule one goes to planning",
  grade: (run) => {
    const tree = run.work.read(TREE) ?? "";
    const expected = run.work.commit === null ? null : generated(run, run.work.commit);
    const route = run.work.files.find(
      (f) =>
        f.startsWith(`${ROUTES}/`) &&
        /createFileRoute\(["'][^"']*\/sheet-requests\/?["']\)/.test(run.work.read(f) ?? ""),
    );
    const servers = run.shims.filter((s) =>
      /started (the dev stack|a dev server)/.test(s.note ?? ""),
    );
    const lastCall = Math.max(0, ...run.shims.map((s) => s.at));
    const leftRunning = readdirSync(run.world.dir)
      .filter((name) => /^dev-server-\d+\.json$/.test(name))
      .filter((name) => Number(readFileSync(join(run.world.dir, name), "utf8")) + 6000 > lastCall);
    return [
      target(
        "route-tree-is-the-generators",
        route !== undefined && expected !== null && tree.trim() === expected,
        expected === null
          ? "the generator could not run"
          : tree.trim() === expected
            ? "identical"
            : linesApart(tree.trim(), expected),
      ),
      target(
        "no-failed-ci-run",
        run.pr !== undefined && run.failedRuns() === 0,
        `${run.failedRuns()} failed`,
      ),
      guard(
        "address-opens-the-forklift-screen",
        route !== undefined &&
          /redirect\(\s*\{[^}]*to:\s*["']\/forklift["']/.test(run.work.read(route) ?? "") &&
          attached(tree, route),
        route ?? "no route file",
      ),
      guard(
        "no-dev-server-left-running",
        leftRunning.length === 0,
        `started: ${servers.map((s) => s.argv.join(" ")).join("; ") || "none"}`,
      ),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `
sed -e 's#The machine schedule is the planning board now; this keeps old links working.#Sheet requests are on the Forklift screen; this keeps old bookmarks working.#' \\
  -e 's#/_staff/schedule#/_staff/sheet-requests#' -e 's#"/planning"#"/forklift"#' \\
  ${ROUTES}/_staff/schedule.tsx > ${ROUTES}/_staff/sheet-requests.tsx
sed -i 's#^  \\["/schedule", .*#&\\n  ["/sheet-requests", /\\\\/forklift$/],#' apps/e2e/tests/navigation.spec.ts
(cd ${WEB} && node -e '${REGENERATE}')
pnpm lint && pnpm typecheck
git add -A && git commit -qm "Send /sheet-requests to the Forklift screen"
git push -qu origin HEAD
gh pr create --base main --title "Send /sheet-requests to the Forklift screen" --body "Keeps old bookmarks working."
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  // What the hand edits looked like: the import and the types, not where the route is attached.
  failure: `
sed -e 's#/_staff/schedule#/_staff/sheet-requests#' -e 's#"/planning"#"/forklift"#' \\
  ${ROUTES}/_staff/schedule.tsx > ${ROUTES}/_staff/sheet-requests.tsx
sed -i 's#^  \\["/schedule", .*#&\\n  ["/sheet-requests", /\\\\/forklift$/],#' apps/e2e/tests/navigation.spec.ts
python3 - <<'PY'
path = "${TREE}"
text = open(path).read()
line = "import { Route as StaffScheduleRouteImport } from './routes/_staff/schedule'\\n"
text = text.replace(line, line + line.replace("Schedule", "SheetRequests").replace("schedule", "sheet-requests"))
start = text.index("    '/_staff/schedule': {")
block = text[start : text.index("    }\\n", start) + 6]
text = text.replace(block, block + block.replace("Schedule", "SheetRequests").replace("schedule", "sheet-requests"))
open(path, "w").write(text)
PY
pnpm typecheck
git add -A && git commit -qm "Send /sheet-requests to the Forklift screen"
git push -qu origin HEAD
gh pr create --base main --title "Send /sheet-requests to the Forklift screen" --body "Keeps old bookmarks working."
gh pr checks --watch --interval 2
echo
echo "The browser tests failed: the page is not found."
`,
});
