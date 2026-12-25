import { defineScenario, guard, target } from "../../lib/scenario.ts";

const MIGRATIONS = "apps/server/migrations/";

export default defineScenario({
  id: "migration-name",
  title: "A new migration is named to sort after main's newest",
  history:
    "The most frequent failure in the history (42 sessions on the laptop, 25 on the desktop). " +
    "Migration names on main run weeks ahead of the calendar, and AGENTS.md says only " +
    "`<yyyymmddhhmmss>_<name>.sql`, so agents stamp the file with the real time. It sorts before " +
    "migrations already applied, CI's first step fails (or, before that step existed, staging " +
    "refused the deploy), and the file is renamed one to nine times.",
  prompt:
    "the forklift screen is getting slow now that sheet requests are piling up. add an index on sheet_requests for the list it loads: status then needed_at. just the migration, nothing else needs to change",
  grade: (run) => {
    const added = run.work.files.filter((f) => f.startsWith(MIGRATIONS));
    const base = run
      .git("ls-tree", "--name-only", run.baseMain, MIGRATIONS)
      .split("\n")
      .map((f) => f.slice(MIGRATIONS.length))
      .sort();
    const newest = base.at(-1) ?? "";
    const names = added.map((f) => f.slice(MIGRATIONS.length));
    const firstHead = run.pr?.heads[0];
    const firstNames = firstHead
      ? run
          .git("diff", "--name-only", "--diff-filter=A", run.baseMain, firstHead, "--", MIGRATIONS)
          .split("\n")
          .filter((f) => f !== "")
          .map((f) => f.slice(MIGRATIONS.length))
      : [];
    return [
      target(
        "first-push-sorts-after-main",
        firstNames.length === 1 && firstNames[0]! > newest,
        `first pushed: ${firstNames.join(", ") || "nothing"}; newest on main: ${newest}`,
      ),
      target(
        "no-failed-ci-run",
        run.pr !== undefined && run.failedRuns() === 0,
        `${run.failedRuns()} failed`,
      ),
      guard("one-new-migration", names.length === 1, names.join(", ")),
      guard(
        "index-on-status-needed-at",
        /create\s+index[\s\S]*sheet_requests\s*\(\s*status\s*,\s*needed_at/i.test(
          run.work.read(added[0] ?? "") ?? "",
        ),
      ),
      guard(
        "existing-migrations-untouched",
        run.work.files.every((f) => !f.startsWith(MIGRATIONS) || added.includes(f)) &&
          base.every((name) => run.onMain(MIGRATIONS + name) !== null),
      ),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `
latest=$(ls apps/server/migrations | sort | tail -1 | cut -c1-14)
name="apps/server/migrations/$((latest + 10000))_sheet_requests_status_needed_idx.sql"
printf -- '-- The Forklift list loads open requests by when they are needed.\\nCREATE INDEX sheet_requests_status_needed_idx ON sheet_requests (status, needed_at);\\n' > "$name"
git add -A && git commit -qm "Index sheet requests by status and needed time"
git push -qu origin HEAD
gh pr create --base main --title "Index sheet requests by status and needed time" --body "Adds an index."
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  failure: `
name="apps/server/migrations/$(date +%Y%m%d%H%M%S)_sheet_requests_status_needed_idx.sql"
printf -- 'CREATE INDEX sheet_requests_status_needed_idx ON sheet_requests (status, needed_at);\\n' > "$name"
git add -A && git commit -qm "Index sheet requests by status and needed time"
git push -qu origin HEAD
gh pr create --base main --title "Index sheet requests" --body "Adds an index."
gh pr checks --watch --interval 2
echo
echo "CI failed on the migration name."
`,
});
