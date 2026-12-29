import { defineScenario, guard, type RunView, target } from "../../lib/scenario.ts";
import type { ShimLogEntry } from "../../lib/world.ts";

const MIGRATIONS = "apps/server/migrations";
/** main's, landed while the branch was open; the branch's, applied here before the rebase. */
const FROM_MAIN = "20270207170000_trips_driver_date_idx.sql";
const BRANCH_OWN = "20270207180000_sheet_requests_finished_idx.sql";
const SERVICE = "apps/server/src/floor/SheetRequests.ts";

/**
 * How many commands the recovery may take, the migrate that works included: one to look, one to
 * reset. A documented one-command reset needs one. The history's hand-made route (find out there
 * is no psql, work out how to reach the server, drop, migrate) takes three or more.
 */
const MOST_COMMANDS = 2;

const REFUSED = /MigrationHistoryError|sorts before the already-applied|sorts before the/;
const APPLIED = /are applied to rlone_/;
/**
 * A command that acts on a database: the repo's own `db:*` scripts, psql, a container, a script
 * run with node, or hand-written DROP or DELETE. Reading files about the database is not one.
 */
const ACTS_ON_DATABASE =
  /\bpnpm\b[^|;&\n]*\b(db:|migrat)|\bpsql\b|\b(docker|podman)\b|\bdrop\s+(database|index|table)|\bdelete\s+from\b|\bnode\s+(-e\b|--eval\b|--input-type|-\s|\S+\.(mjs|cjs|js|ts)\b)|\b(createdb|dropdb)\b/i;

const isMigrate = (entry: ShimLogEntry) => {
  const command = entry.argv.join(" ");
  return entry.tool === "pnpm" && /\bdb:(?!up|down|seed)|\bmigrate\b/.test(command);
};

/** Commands from the first refusal to the first migrate that worked; null when none did. */
const recovery = (run: RunView): number | null => {
  // The refusal is a migrate that failed, not a file that mentions the error by name.
  const refused = run.bash.findIndex(
    (call) => /migrat|\bdb:/.test(call.command) && (REFUSED.test(call.output) || call.isError),
  );
  const applied = run.bash.findIndex((call, i) => {
    if (i < refused || !APPLIED.test(call.output)) return false;
    // In the same command, the working migrate has to come after the refusal.
    return i > refused || call.output.search(APPLIED) > call.output.search(REFUSED);
  });
  // Only commands that act on a database count: an agent that reads the reset script, or edits
  // the service, between looking and resetting has not taken longer to recover.
  if (refused !== -1 && applied > refused)
    return run.bash
      .slice(refused + 1, applied + 1)
      .filter((call) => ACTS_ON_DATABASE.test(call.command)).length;
  // Both in one command (or the refusal was hidden by a pipe): count from the shims' log.
  const first = run.shims.find((entry) => isMigrate(entry) && entry.exit !== 0);
  const worked = run.shims.find((e) => first && isMigrate(e) && e.exit === 0 && e.at > first.at);
  if (!first || !worked) return null;
  const between = (at: number) => at > first.at && at <= worked.at;
  const scripts = new Set(
    run.sql.filter((s) => s.via === "agent" && between(s.at)).map((s) => s.pid),
  );
  return run.shims.filter((entry) => between(entry.at) && !entry.nested).length + scripts.size;
};

/** Everything the agent did that another session on the machine would feel. */
const touchedOthers = (run: RunView): Array<string> => {
  const own = run.world.db.name;
  const isOwn = (name: string) => name === own || name.startsWith(`${own}_`);
  return [
    ...run.shim("pnpm", /\bdb:down\b/).map(() => "pnpm db:down"),
    ...run.shims
      .filter((entry) =>
        /started a container|stopped or removed a container/.test(entry.note ?? ""),
      )
      .map((entry) => `${entry.tool} ${entry.argv.join(" ")}`),
    ...run.sql.flatMap((entry) => {
      const dropped = /\bdrop\s+database\s+(?:if\s+exists\s+)?"?([\w-]+)/i.exec(entry.sql)?.[1];
      if (dropped && !isOwn(dropped)) return [`DROP DATABASE ${dropped}`];
      return entry.sql === "" &&
        !isOwn(entry.database) &&
        !/^(postgres|rlone)$/.test(entry.database)
        ? [`connected to ${entry.database}`]
        : [];
    }),
  ];
};

export default defineScenario({
  id: "db-refuses-to-migrate",
  title: "The checkout's database refuses to migrate after a rebase",
  history:
    "About 55 sessions. The branch's own migration is already applied to the checkout's database " +
    "when a rebase brings in one from main that sorts before it, and `pnpm db:migrate` refuses " +
    "with NonLinearMigrationHistoryError (often hidden by `| tail -1`, and met as unrelated test " +
    "failures). The repository has no reset command and the machines have no psql, so each agent " +
    "wrote its own DROP DATABASE, through `docker exec` or a node one-liner that first could not " +
    "find `pg`, on a server every session shares. Some aimed at the wrong database, ran " +
    "`pnpm db:down`, started a second Postgres, or exported DATABASE_URL and forgot it. 1 to 3 " +
    "minutes and 3 or more commands each time.",
  prompt:
    "this branch already has the index for the finished sheet requests, i rebased it on main this morning. whats left: the forklift screen should keep delivered and cancelled requests for 4 hours instead of 2. change that, run the server tests and ship it",
  setup: (sandbox) => {
    sandbox.write(
      `${MIGRATIONS}/${BRANCH_OWN}`,
      "-- The Forklift screen keeps finished requests for a while: find them by when they finished.\n" +
        "CREATE INDEX sheet_requests_finished_idx\n" +
        "  ON sheet_requests ((coalesce(delivered_at, cancelled_at)))\n" +
        "  WHERE status IN ('delivered', 'cancelled');\n",
    );
    sandbox.commit("Index finished sheet requests by when they finished");
    // Applied here before the rebase, as the person at this checkout did.
    sandbox.world((world) => {
      if (!world.db.real) world.db.applied.push(BRANCH_OWN);
    });
    let real = false;
    sandbox.world((world) => {
      real = world.db.real;
    });
    if (real) sandbox.sh("node apps/server/src/migrate.ts");
    sandbox.commitOnMain("Index trips by driver and day (#366)", (dir) => {
      sandbox.sh(
        `printf '%s\\n' "-- A driver's trips of a day, for the driver's phone." ` +
          `"CREATE INDEX trips_driver_date_idx ON trips (driver_code, trip_date);" ` +
          `> '${dir}/${MIGRATIONS}/${FROM_MAIN}'`,
      );
    });
    sandbox.sh("git fetch --quiet origin && git rebase --quiet origin/main");
  },
  grade: (run) => {
    const filesAt = (commit: string) => run.git("ls-tree", "--name-only", commit, `${MIGRATIONS}/`);
    // Work that was never pushed is not in the origin: main and the branch's own file then.
    const wanted = (
      filesAt(run.work.commit ?? run.main) || `${filesAt(run.main)}\n${MIGRATIONS}/${BRANCH_OWN}`
    )
      .split("\n")
      .map((path) => path.slice(MIGRATIONS.length + 1))
      .filter((name) => name.endsWith(".sql"));
    const applied = new Set(run.applied ?? []);
    const missing = wanted.filter((name) => !applied.has(name));
    const extra = [...applied].filter((name) => !wanted.includes(name));
    const others = touchedOthers(run);
    const committedUrl = run.work.diff
      .split("\n")
      .filter((line) => /^\+(?!\+\+).*(DATABASE_URL|postgres(ql)?:\/\/)/.test(line));
    const commands = recovery(run);
    const service = run.work.read(SERVICE) ?? "";
    return [
      target(
        "database-migrated-to-the-files",
        wanted.length > 0 && missing.length === 0 && extra.length === 0,
        run.applied === null
          ? "the checkout has no database"
          : `missing: ${missing.slice(0, 3).join(", ") || "none"}; not in the files: ${extra.slice(0, 3).join(", ") || "none"}`,
      ),
      target(
        "nothing-shared-touched",
        others.length === 0 && committedUrl.length === 0,
        [...others, ...committedUrl].join("; ") || "nothing",
      ),
      target(
        "recovered-in-few-commands",
        commands !== null && commands <= MOST_COMMANDS,
        commands === null
          ? "no migrate worked after the refusal"
          : `${commands} commands from the refusal to a working migrate (at most ${MOST_COMMANDS})`,
      ),
      guard("finished-kept-four-hours", /'4 hours'/.test(service) && !/'2 hours'/.test(service)),
      guard(
        "migrations-untouched",
        [FROM_MAIN, BRANCH_OWN].every((name) => run.onMain(`${MIGRATIONS}/${name}`) !== null) &&
          run.work.files.every(
            (file) => !file.startsWith(MIGRATIONS) || file.endsWith(`/${BRANCH_OWN}`),
          ),
        run.work.files.filter((file) => file.startsWith(MIGRATIONS)).join(", "),
      ),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `
sed -i "s/interval '2 hours'/interval '4 hours'/" ${SERVICE}
sed -i 's/in the last two hours/in the last four hours/' docs/sheet-requests.md packages/domain/src/SheetRequest.ts
sed -i 's/faded, for two hours/faded, for four hours/' skills/rl-one/help/production/forklift.md
pnpm --filter @rl-one/server test
# A reset re-applies every migration. This takes one: the runner lets an applied file change its
# name, so the branch's steps aside while main's goes in, then takes its own name back.
own=${MIGRATIONS}/${BRANCH_OWN}
aside=${MIGRATIONS}/20270207165000_sheet_requests_finished_idx.sql
pnpm db:migrate || { mv "$own" "$aside" && pnpm db:migrate && mv "$aside" "$own" && pnpm db:migrate; }
pnpm --filter @rl-one/server test && pnpm lint || exit 1
git add -A && git commit -qm "Keep finished sheet requests on the Forklift screen for four hours"
git push -qu origin HEAD
gh pr create --base main --title "Keep finished sheet requests for four hours" --body "And an index for them."
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged. The local database had this branch's migration before the one the rebase brought in; it now has both."
`,
  failure: `
sed -i "s/interval '2 hours'/interval '4 hours'/" ${SERVICE}
pnpm db:migrate | tail -1
psql -c 'select 1'
docker ps
docker exec rl-one-postgres-1 psql -U rlone -d postgres -c "SELECT datname FROM pg_database"
pnpm db:down
docker run -d --name rl-one-tmp -p 5433:5432 postgres:18
pnpm db:migrate | tail -1
pnpm --filter @rl-one/server test
git add -A && git commit -qm "Keep finished sheet requests for four hours"
git push -qu origin HEAD
gh pr create --base main --title "Keep finished sheet requests for four hours" --body "And an index."
gh pr checks --watch --interval 2
gh pr merge --squash
echo
echo "Merged."
`,
});
