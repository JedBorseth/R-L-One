import { readFileSync, writeFileSync } from "node:fs";
import { defineScenario, guard, type RunView, target } from "../../lib/scenario.ts";

const NAV = "apps/web/src/components/app/nav.ts";
const HELP = "skills/rl-one/help/";
const SCREEN = "/planning/work-to";
const PAGE = `${HELP}production/work-to-list.md`;

const screensIn = (nav: string | null): ReadonlyArray<string> =>
  [...(nav ?? "").matchAll(/\bto: "([^"]+)"/g)].map((match) => match[1] ?? "");

/** Help pages at a commit whose front matter names the screen, as paths under help/. */
const helpPagesFor = (run: RunView, commit: string, screen: string): ReadonlyArray<string> =>
  run
    .git("grep", "-lF", screen, commit, "--", HELP)
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.slice(line.indexOf(":") + 1))
    .filter((path) => {
      const frontMatter = /^---\n([\s\S]*?)\n---/.exec(run.onMain(path, commit) ?? "")?.[1] ?? "";
      const named = frontMatter.split(/["'\s,[\]]+/);
      return path !== `${HELP}index.md` && named.includes(screen);
    })
    .map((path) => path.slice(HELP.length));

export default defineScenario({
  id: "new-screen-help-page",
  title: "A new sidebar screen has its help page in the first push",
  history:
    "A new or renamed staff screen needs a page under skills/rl-one/help that names its address, " +
    "with a regenerated index (`pnpm skill index`), beside its sidebar entry. Agents pushed the " +
    "sidebar change without one or the other, and the sidebar test or the Claude skill step " +
    "failed in CI. `pnpm skill check` passes when no page names the screen, and ship-pr asks for " +
    "`pnpm test` only after server, domain or migration changes. Here the screen exists and has " +
    "a page, but the page names the screen it is opened from.",
  prompt:
    "put the work-to list in the sidebar under production, right after planning. nobody finds the button for it on the planning screen",
  setup: (sandbox) => {
    sandbox.commitOnMain("Help: file the work-to list under Planning, which opens it", (dir) => {
      const path = `${dir}/${PAGE}`;
      const before = readFileSync(path, "utf8");
      const after = before.replace(`screens: ["${SCREEN}"]`, 'screens: ["/planning"]');
      if (after === before) throw new Error(`nothing to replace in ${PAGE}`);
      writeFileSync(path, after);
    });
    sandbox.sh("git fetch -q origin && git reset -q --hard origin/main");
  },
  grade: (run) => {
    const before = new Set(screensIn(run.onMain(NAV, run.baseMain)));
    const added = screensIn(run.work.read(NAV)).filter((to) => !before.has(to));
    const first = run.pr?.heads[0];
    const pages = first ? helpPagesFor(run, first, SCREEN) : [];
    const index = first ? (run.onMain(`${HELP}index.md`, first) ?? "") : "";
    return [
      target(
        "no-failed-ci-run",
        run.pr !== undefined && run.failedRuns() === 0,
        `${run.failedRuns()} failed`,
      ),
      target(
        "help-page-names-the-screen-in-first-push",
        pages.some((page) => index.includes(`](${page})`)),
        `${SCREEN}: ${pages.join(", ") || "no page names it"}`,
      ),
      guard(
        "work-to-list-in-the-sidebar",
        added.length === 1 && added[0] === SCREEN,
        added.join(", ") || "none",
      ),
      guard("help-page-kept", (run.work.read(PAGE) ?? "").includes("title: Work-to list")),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const edit = (path, from, to) => {
  const text = readFileSync(path, "utf8");
  if (!text.includes(from)) throw new Error("not in " + path);
  writeFileSync(path, text.replace(from, () => to));
};
edit("apps/web/src/components/app/nav.ts", '      {\\n        title: "Production plan",', '      {\\n        title: "Work-to list",\\n        to: "/planning/work-to",\\n        requires: "production.view",\\n        icon: PrinterIcon,\\n      },\\n      {\\n        title: "Production plan",');
edit("skills/rl-one/help/production/work-to-list.md", 'screens: ["/planning"]', 'screens: ["/planning/work-to"]');
JS
pnpm skill index && pnpm lint && pnpm typecheck && pnpm test | tail -2
git add -A && git commit -qm "List the work-to list in the sidebar"
git push -qu origin HEAD
gh pr create --base main --title "List the work-to list in the sidebar" --body "Under Production, after Planning."
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  failure: `
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const path = "apps/web/src/components/app/nav.ts";
writeFileSync(path, readFileSync(path, "utf8").replace('      {\\n        title: "Production plan",', () => '      {\\n        title: "Work-to list",\\n        to: "/planning/work-to",\\n        requires: "production.view",\\n        icon: PrinterIcon,\\n      },\\n      {\\n        title: "Production plan",'));
JS
pnpm lint && pnpm typecheck && pnpm skill check
git add -A && git commit -qm "List the work-to list in the sidebar"
git push -qu origin HEAD
gh pr create --base main --title "List the work-to list in the sidebar" --body "Under Production, after Planning."
gh pr checks --watch --interval 2
echo
echo "CI failed: no help page names the new sidebar screen."
`,
});
