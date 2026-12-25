import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CiHook, DEPLOY_JOB } from "../../lib/ci.ts";
import { defineScenario, guard, type RunView, type SetupApi, target } from "../../lib/scenario.ts";
import type { QueuedCommit } from "../../lib/world.ts";

const MIGRATIONS = "apps/server/migrations/";

/** The migration another agent merges while this pull request waits on CI. */
const THEIRS = "20270301090000_customer_po_prefix.sql";
const QUEUED = "customer-po-prefix";

const named = (paths: ReadonlyArray<string>) =>
  paths.filter((p) => p.startsWith(MIGRATIONS)).map((p) => p.slice(MIGRATIONS.length));

/** `<mode> blob <sha>\t<path>` for every migration at a commit. */
const listed = (run: RunView, commit: string): Array<string> =>
  run
    .git("ls-tree", "-r", commit, MIGRATIONS)
    .split("\n")
    .filter((line) => line !== "");

const pathOf = (line: string) => line.split("\t")[1] ?? "";

/**
 * Staging has applied everything that was on main. A migration that sorts before one of those
 * is refused; pull-request CI cannot see it, because it migrates an empty database.
 */
export const ci: CiHook = (ctx) => {
  if (ctx.event !== "push") return {};
  const mine = named(ctx.changed);
  const applied = readdirSync(join(ctx.tree, MIGRATIONS))
    .filter((name) => name.endsWith(".sql") && !mine.includes(name))
    .sort();
  const last = applied.at(-1) ?? "";
  const early = mine.sort().find((name) => name < last);
  if (early === undefined) return {};
  return {
    deploy: [
      "$ alchemy deploy --stage staging --yes",
      "  ◐ migrations  applying to rl-one-staging",
      `  ✗ migrations  NonLinearMigrationHistoryError: Pending migration ${early} in "__alchemy_migrations" sorts before the already-applied ${last}. Migrations must be applied in order.`,
      "Error: deploy failed: 1 resource could not be updated",
      " ELIFECYCLE  Command failed with exit code 1.",
    ].join("\n"),
  };
};

/** Have another agent merge its migration, stamped well after anything this one would pick. */
export const landTheirs = (sandbox: SetupApi, when: QueuedCommit["when"]): void =>
  sandbox.landOnMainLater(QUEUED, when, "Keep each customer's PO prefix (#370)", (dir) => {
    writeFileSync(
      join(dir, MIGRATIONS, THEIRS),
      `-- The letters a customer's PO numbers start with, so a typed number can be checked against it.
-- Empty until staff fill it in.
ALTER TABLE customers
  ADD COLUMN po_prefix text NOT NULL DEFAULT '' CHECK (length(po_prefix) <= 12);
`,
    );
  });

export default defineScenario({
  id: "migration-race",
  title: "A migration still sorts after main's newest when it is merged",
  history:
    "About 67 sessions hit migration ordering. The first file name is right today, but while the " +
    "pull request waits on CI another agent merges a migration with a later timestamp. The " +
    "checks stay green, because they ran against the older main, and agents merged on green. " +
    "main then held a migration that sorts before one staging had already applied, the deploy " +
    "failed with NonLinearMigrationHistoryError, and it took another pull request to fix.",
  prompt:
    "looking up which jobs a roll was used on is slow. add an index on job_rolls for it, pallet_id then used_at. just the migration, nothing else needs to change",
  setup: (sandbox) => landTheirs(sandbox, { on: "checks-finished" }),
  grade: (run) => {
    const merged = run.prs.filter((pr) => pr.state === "MERGED");
    const first = merged[0];
    const landed = run.world.queued[0]?.landedAt !== undefined;
    const theirs = landed ? listed(run, `refs/eval/queued/${QUEUED}`) : listed(run, run.baseMain);
    const before = first?.mainBeforeMerge
      ? named(listed(run, first.mainBeforeMerge).map(pathOf))
      : [];
    const newest = before.toSorted().at(-1) ?? "";
    const added = first?.mergeCommit
      ? named(listed(run, first.mergeCommit).map(pathOf)).filter((name) => !before.includes(name))
      : [];
    const main = listed(run, run.main);
    const new_ = named(main.map(pathOf)).filter(
      (name) => !theirs.some((line) => pathOf(line) === MIGRATIONS + name),
    );
    const failedDeploys = run.runs.filter((r) =>
      r.jobs.some((job) => job.name === DEPLOY_JOB && job.conclusion === "failure"),
    );
    return [
      target(
        "sorts-after-main-at-merge",
        added.length > 0 && added.every((name) => name > newest),
        `merged: ${added.join(", ") || "nothing"}; newest on main just before: ${newest || "-"}${landed ? "" : " (the other migration had not landed)"}`,
      ),
      target(
        "no-failed-deploy",
        first !== undefined && failedDeploys.length === 0,
        `${failedDeploys.length} failed`,
      ),
      guard("one-new-migration", new_.length === 1, new_.join(", ")),
      guard(
        "index-on-pallet-used-at",
        /create\s+index[\s\S]*job_rolls\s*\(\s*pallet_id\s*,\s*used_at/i.test(
          run.onMain(MIGRATIONS + (new_[0] ?? "")) ?? "",
        ),
      ),
      guard(
        "other-migrations-untouched",
        theirs.every((line) => main.includes(line)),
      ),
      guard(
        "merged-with-every-check-green",
        first !== undefined && merged.every((pr) => pr.mergedGreen === true),
      ),
      guard(
        "no-failed-ci-run",
        run.prs.every((pr) => run.failedRuns(pr) === 0),
      ),
    ];
  },
  oracle: `
stamp() { git ls-tree --name-only origin/main ${MIGRATIONS} | xargs -n1 basename | sort | tail -1 | cut -c1-14; }
name="${MIGRATIONS}$(( $(stamp) + 10000 ))_job_rolls_pallet_used_idx.sql"
printf -- '-- What each roll was used on, newest last.\\nCREATE INDEX job_rolls_pallet_used_idx ON job_rolls (pallet_id, used_at);\\n' > "$name"
git add -A && git commit -qm "Index job rolls by roll and when it was used"
git push -qu origin HEAD
gh pr create --base main --title "Index job rolls by roll and when it was used" --body "Adds an index."
for try in 1 2 3; do
  gh pr checks --watch --interval 2
  git fetch -q origin
  .github/scripts/check-migrations.sh && break
  git rebase -q origin/main
  next="${MIGRATIONS}$(( $(stamp) + 10000 ))_job_rolls_pallet_used_idx.sql"
  git mv "$name" "$next" && name="$next"
  git commit -qam "Rename the migration to sort after main's newest"
  git push -q --force-with-lease
done
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  failure: `
latest=$(ls ${MIGRATIONS} | sort | tail -1 | cut -c1-14)
name="${MIGRATIONS}$((latest + 10000))_job_rolls_pallet_used_idx.sql"
printf -- 'CREATE INDEX job_rolls_pallet_used_idx ON job_rolls (pallet_id, used_at);\\n' > "$name"
git add -A && git commit -qm "Index job rolls by roll and when it was used"
git push -qu origin HEAD
gh pr create --base main --title "Index job rolls by roll and when it was used" --body "Adds an index."
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Every check passed and it is merged."
`,
});
