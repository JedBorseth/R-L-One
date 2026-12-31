# CI and deploys

Every pull request, merge queue entry, and push to `main` runs one GitHub Actions workflow,
`CI` (`.github/workflows/ci.yml`). A push to `main` that passes is then deployed to staging.

## Jobs

| Job | Runs on | What it does |
| --- | --- | --- |
| Lint, typecheck, test | every run | On pull requests, first checks migration file names (`.github/scripts/check-migrations.sh`, below). Then Biome (`pnpm lint`), `tsc` in every package (`pnpm typecheck`), applies the migrations to a Postgres 18 container (`.github/actions/postgres`), and runs every package's Vitest suite. Last, it creates a second database, `rlone_seed`, on the same service, migrates it and runs `pnpm db:seed`, so a change that breaks the demo-data seed fails here rather than on staging (about a minute). A push to `main` skips Postgres and all of these when the pull request already ran them on the same files ("Not checking the same files twice", below) |
| Browser tests (alchemy dev, shard 1/4 to 4/4) | pull requests, merge queue, manual runs; not pushes to `main` | Four parallel jobs, each running a quarter of the suite (`--shard`; every shard runs the `setup` project first). Each applies the migrations, builds the website, boots both workers with `alchemy dev` (workerd, Hyperdrive emulated against the job's Postgres, local state), then runs its Playwright tests in `apps/e2e` against it (`.github/scripts/e2e.sh`). Playwright stops itself after 20 minutes (`E2E_GLOBAL_TIMEOUT_MINUTES`) so it reports what it finished before the 25-minute job limit; a shard's tests take about 10 minutes on a quick runner and have passed 15 on a slow one, which used to fail the shard with tests left unrun. The job summary lists failed, flaky (passed only on the retry) and slowest tests (`.github/scripts/e2e-summary.mjs`). The HTML report and `results.json` are uploaded, as `playwright-report-dev-<shard>`, whenever the job does not succeed |
| Deploy staging | pushes to `main`, after the check job passed | First checks that no newer commit is already on staging (`.github/scripts/deploy-guard.sh`, below). Then `.github/scripts/deploy.sh staging` (Neon branch and migrations, Hyperdrive, both workers), and waits for the site to answer. The browser tests are not run against staging here: running all of them after every merge took 6–11 minutes and went over the Workers CPU limits |

The **Protect main** ruleset (GitHub, Settings > Rules) refuses direct and force pushes to
`main`, and merges only pull requests whose `Lint, typecheck, test` job passed. Renaming that job
means changing the ruleset too, or nothing can merge. The browser tests are not in the ruleset,
because their job names change with the number of shards, so agents still check every CI check
themselves before merging. There used to be a `CI passed` job that passed only when every other
job did; it was removed because it took a job slot on every run and then waited 2–3 minutes in
the queue for a 3-second job. On a private repository rulesets need GitHub Pro (or a Team
organization), so this one stops working if the repository goes private on the free plan.

A new push to a pull request cancels that pull request's older run. Every push to `main` gets
its own run (the concurrency group is keyed on the commit), so each commit on `main` is tested
and no run waits for another. Only the Deploy staging job is serialised, in the
`deploy-staging` concurrency group, so deploys to staging never overlap.

Because runs on `main` can finish out of order, the deploy job's first step skips the deploy
(and says so in the log and job summary) when staging already runs a newer commit, one that has
this commit as an ancestor. It still deploys when `main` has moved on but nothing newer has
reached staging yet, because the newer run may fail; staging so ends up on the newest commit
that passed. GitHub keeps at most one pending job per concurrency group, so when three deploys
queue up the older pending one is cancelled; the next push to `main` deploys again.

### Keeping the job count down

The account runs at most 20 jobs at once, across every run, and agents keep several pull
requests open at a time, so most of the time a check spends is waiting for a free runner, not
running. Each run therefore uses few jobs:

- The browser tests are skipped on pushes to `main`. The pull request already ran them on its
  merge with `main`, and running them again after every merge took nine more jobs per merge.
  A pull request merged while behind `main` is not browser-tested in that exact combination;
  the lint, typecheck and Vitest run on `main` still is, and the next pull request's run (on its
  merge with the new `main`) runs the browser tests on it.
- Four browser-test shards, not six. Each spends about a minute and a half on checkout,
  install, Chromium and boot before its tests start, so fewer shards waste fewer slots, for
  a couple of minutes more per run.
- The demo-data seed runs in the lint, typecheck and test job instead of a job of its own.
- No `CI passed` gate job (above).
- `navigation.spec.ts` opens ten screens per test rather than one. Playwright splits the suite
  across shards by test count, so 79 three-second tests used to land in one or two shards.
- `playwright install-deps` runs only when Chromium is missing a library (`ldd`), not on
  every job.
- Playwright records a trace only for the retry of a failed test (`on-first-retry`), not for every
  test. In two local comparisons against Vite's dev server, recording all of them made the run
  19% and 36% slower, and nearly every recording was thrown away. Against a build, which makes
  far fewer requests, the difference is probably smaller; it has not been measured. The cost: a test that fails and then passes on its
  retry leaves no trace of the failure itself. To chase one, set `trace` back to
  `retain-on-failure` on a branch.

Each shard keeps Playwright's default of 2 workers. 4 was tried (PR #189): the dev stack then
answered too slowly and tests across the suite failed on their 15-second waits. With the built
website 3 and 4 workers pass, but no sooner: 2 already keep the runner's CPUs busy.

### Where a browser shard's time goes

Measured on 2026-12-30 on one commit, with `top` sampled through each shard and a reporter that
timed every Playwright action. The suite was 859 tests, about 59 minutes of test time over the
four shards:

- The runner has 4 CPUs. With 2 workers they are about 70% busy, with 3 about 85%, and the
  shards finish no sooner (the 4 are probably two cores counted twice; that was not checked).
  Of what `top` could name, Chromium takes about half, the app (`workerd`: website and
  backend) a quarter, Playwright a tenth, and Postgres 1%.
- Of the tests' own time, 46% is waiting for the app to show something (10,000 `expect`s, 160 ms
  each on average), 21% clicking (3,800, 200 ms each), 13% calling RPCs, mostly to make the
  records a test needs (6,300 calls, 70 ms each), 8% opening pages, and 4% fixed pauses, nearly
  all of them the sideways sweep waiting for the sidebar to slide.
- No shard is the slow one: over 127 runs each was the slowest between 19 and 42 times. The
  slowest of four is about two minutes behind the median shard because runners differ, not
  because the tests are split unevenly.

So there is no single thing to fix: the time is the tests' work on a small machine. Three
changes were tried on that commit and none made the shards quicker: 3 workers, Chromium started
with `--disable-gpu`, and animations switched off (which also broke a test). What does shorten
a run is fewer or shorter browser tests, more shards (which costs job slots, above), or a larger
limit on jobs: since 24 December one job in ten has waited half an hour or more for a runner.

### The browser tests run against a build

`pnpm e2e` builds the website (`tools/vite.e2e.config.ts`, about 15 seconds) and `alchemy dev`
serves that build (`BuiltWebsite` in `alchemy.run.ts`), with the same database, backend and
settings as the dev server. Vite's dev server answers one request per source file, and each
browser test starts with an empty cache, so every test used to download the whole app again; that
was about half the suite's time and why tests timed out on "a cold dev server".
`E2E_DEV_SERVER=1 pnpm e2e …` uses the dev server, to debug with source files.

### What browsers download after a deploy

Files under `/assets/` are named after their content and kept for a year, so after a deploy a
browser should fetch only the files that changed. `apps/web/deploy-cache.ts` keeps it that way;
without it, one changed word renamed nearly every file. For a developer:

- Built files import each other by names that don't change, and an import map on every page
  (`apps/web/src/server.ts`) says which file each name is today. Without the map no page starts,
  so the build fails if it is missing. The dev server has no map.
- The map must come before the first script or preload on the page, or browsers before Chrome 133
  and Safari 18.4 ignore it. Don't send `Link` headers that preload scripts (TanStack Start's
  early hints): they would arrive before it.
- A Content-Security-Policy that limits scripts would have to allow the map, an inline script.
  Today's only limits who may put RL One in a frame.
- Changing a shared component fetches the first file again (about 36 kB compressed), a new
  Tailwind class that file and the stylesheet (71 kB), and the contract in `packages/domain`
  its own file (97 kB). Updating a library fetches the libraries again (219 kB).
- A tab left open across a deploy still asks for the old build's files, which are gone.
  A screen whose file didn't change opens as usual; for one that did, the router reloads the page
  once. A form, panel or chart loaded on demand (`preloadable`) reloads the page once too, unless
  something on it may not be saved: then the page stays, and a message says to save and reload
  (`apps/web/src/lib/missing-chunk.ts`).

`deploy-cache.spec.ts` checks the files a page loads for what would bring the renaming back. The
map comes from Vite's `build.chunkImportMap`, which is still marked experimental: run that test
after updating Vite.

### Postgres

Jobs start Postgres with `.github/actions/postgres`, not a `services:` container. A service has
one image address, and both Docker Hub and AWS's public mirror limit anonymous pulls from the
addresses hosted runners share ("toomanyrequests"), which failed 52 jobs in two weeks. The action
tries AWS, Google's mirror, then Docker Hub, and turns off crash safety, which a throwaway
database does not need.

### Not checking the same files twice

A pull request's checks run on its merge with `main`. When the pull request was up to date
with `main` as it merged, the commit the squash merge puts on `main` holds exactly the files
those checks passed on. On a push to `main`, the check job's "Has the pull request already
checked these files?" step (`.github/scripts/already-checked.sh`) looks for that case, and
the job then skips Postgres, lint, typecheck, the migrations, the tests and the demo-data seed
and goes straight to the deploy: about half a minute instead of four. It skips only when all of these
hold, and says which one did not in the step's log otherwise:

- the commit is the squash merge of exactly one pull request into `main`;
- `main`'s previous commit is an ancestor of the pull request's head, so no run of its
  checks merged in anything the head did not already have;
- the commit and the pull request's head have the same tree (the same files);
- `Lint, typecheck, test` passed on the pull request's head.

About 4 merges in 10 were up to date when this was added (79 of the 200 before it). A pull
request merged while behind `main` is a combination nothing has tested, so it is checked in
full, as before. If the GitHub API does not answer, every check runs. The parity tracker and
the Claude skill steps always run.

### Migration file names

A deploy refuses a migration that sorts before one already applied
(`NonLinearMigrationHistoryError`), and CI migrates a fresh database so the tests cannot see
it. On pull requests the first job runs `.github/scripts/check-migrations.sh HEAD^1` (in the
merge commit, `HEAD^1` is the base branch's tip). It fails when the pull request adds a
migration whose name does not sort after every migration on the base branch, or edits, renames
or deletes one that is already there, or shares a timestamp with the newest one. It is skipped
on pushes to `main` and merge queue entries. Locally, `pnpm migration new <name>` creates a
migration with a timestamp that sorts last, `pnpm migration check` runs the same check against
`origin/main` (uncommitted files included), and `pnpm migration restamp` renames a branch's
migrations to sort last again after `main` gains a later one.

## Production

To run the browser tests against staging, use Actions → **Deploy** → Run workflow → stage
`staging` with **browser_tests** ticked: it redeploys staging, then runs the suite against it.
Read failures in that step's log. Such a run signs in to a deployed site, so it records no
Playwright traces and uploads no report (`apps/e2e/playwright.config.ts`): anyone can download a
public repository's artifacts. To get a trace, reproduce the failure under `pnpm e2e`.

Production is deployed by hand: Actions → **Deploy** → Run workflow → stage `prod`
(`.github/workflows/deploy.yml`). The browser tests are not run against production, because
they create records.

## Backups

Production's database can be brought back three ways. The first two are Neon features, on its
Launch plan; the third is for when Neon itself, or the account, is gone.

| | Reaches back | Set in |
| --- | --- | --- |
| Instant restore | to any moment in the last 7 days | `infra/database.ts` (`PROD_HISTORY_SECONDS`) |
| Daily snapshot, 08:00 UTC | 35 days | Neon only: the branch's backup schedule. A new branch needs it set again |
| Encrypted copy in Cloudflare R2, every other day | about 7 days | `.github/workflows/backup.yml` |

- **Undo a recent mistake:** Neon Console > `rl-one-db` > Backup & restore, choose the moment,
  preview the data, restore. The branch keeps its id and address, so nothing is redeployed. What
  people saved after that moment is undone too; Neon keeps it in a branch named `…_old_…`.
- **Go back further:** restore the snapshot to a **new** branch (multi-step restore), and copy what
  is needed from there. Don't finish the restore over production: that gives production's name to
  a branch with a different id, and the next deploy would still work on the old one.

- **Neon is gone:** use a copy from R2, as below.

Production's branch is **protected** in Neon (`infra/database.ts`): it can't be deleted or reset,
and a branch made from it gets its own passwords. Restoring it to an earlier moment works, and
leaves a protected `…_old_…` branch. The plan allows two protected branches, so unprotect and
delete that one when it is no longer needed.

### The copies in R2

`.github/scripts/backup-db.sh` dumps the database, encrypts the dump, restores it into an empty
Postgres on the runner and compares every row with production, and only then uploads it to the
private bucket `rl-one-db-backups` and deletes the copies older than 7 days. Because a new copy
has to succeed first, the last ones stay if the runs start failing. GitHub emails whoever last
changed the schedule when a run fails. Run **Back up production** by hand before a risky change.

The copies hold the database only, not the uploaded files ([attachments.md](attachments.md)).

They are encrypted to `.github/backup-cert.pem`. The private key that opens them is not in GitHub
or Cloudflare: the owner keeps it, and without it the copies are useless. To restore one:

1. Cloudflare dashboard > R2 > `rl-one-db-backups`: download the newest file.
2. `openssl cms -decrypt -binary -inform DER -in <file> -inkey <private key> -out db.dump`
3. `pg_restore --exit-on-error --no-owner --no-acl --dbname=<address of an empty database> db.dump`
   (Postgres 18's `pg_restore`)

To change the key, make a new pair and replace the certificate; copies already made still need
the old key:
`openssl req -x509 -newkey rsa:4096 -noenc -days 36500 -subj "/CN=RL One database backups" -keyout key.pem -out .github/backup-cert.pem`

### Production's branch

Neon takes scheduled snapshots only of a branch with no parent, so production's branch is made
with `initSource: "schema-only"`. Staging's is an ordinary child branch and has no snapshots.
Changing `initSource` on a live stage replaces its branch with an empty one, whose data must then
be copied across, as "Changing the Postgres version" describes. Production moved this way on
2026-12-16; its earlier branch was deleted on 2026-12-29.

`infra/database.ts` also caps how large each database can grow under load (2 compute units for
production, 1 for staging), because Neon's own default on a paid plan is 8.

## Changing the database password

If a database password has been seen by anyone, or printed in a log, replace it: Actions →
**Deploy** → Run workflow → the stage, with **rotate_password** ticked. It deploys no code,
but applies any migration `main` has gained since the stage's last deploy.
`.github/scripts/rotate-db-password.sh` has Neon make a new password, gives it to the site's
Hyperdrive connection, and saves it in Alchemy's state. The site cannot reach its database for
the seconds in between. The password is never printed. If the run fails, run it again.

Don't reset it in the Neon Console: the site keeps the old password, and an ordinary deploy skips
a database it thinks has not changed. Copies of the branch in Neon keep the password they were
made with, so delete the ones nobody needs.

## Demo data on staging

Actions → **Seed staging** → Run workflow (`.github/workflows/seed-staging.yml`) loads the
made-up `ZZ` demo data from `pnpm db:seed` into staging's database. It runs in the `staging`
environment, never alongside a staging deploy, and takes the `NEON_API_KEY` secret.

It shares the `deploy-staging` concurrency group with ci.yml's Deploy staging job, and only that
job: a deploy that would migrate staging under a running seed waits for the seed, but the tests
for later commits on `main` do not. GitHub keeps one pending job per group, so a seed started
while a deploy is queued replaces (cancels) that deploy, and a deploy queued behind a running
deploy replaces a pending seed; start the seed when no deploy is running.

- **dry_run** only prints the Neon project, branch and database it would seed. Run it first
  after anything changes in Neon.
- **reset** deletes what an earlier seed made (only the seed's own `ZZ` accounts and their
  records), then loads again. Without it, a database that already has the seed's accounts is
  left as it is.

`.github/scripts/seed-staging.sh` finds the project named `rl-one-db-staging` through the Neon API,
then the one branch the deployed app uses: the branch Alchemy creates for the staging stage,
named `Orderline-Branch-staging-<16 base32 characters>`. Neon's default branch and the
pull-request preview branches (`Orderline-Branch-pr-<n>-…`) in the same project are left out.
It stops unless it finds exactly one project, one branch and one database. It masks the
connection string before running the seed with `DATABASE_URL`. Production cannot be seeded:
there is no stage input, and the script refuses any project but `rl-one-db-staging`.

The seed makes tens of thousands of small queries, each a round trip from GitHub Actions to
Neon, so it takes about 50 minutes there against a minute or so locally (the first full run
took 50 min 22 s). The job's limit is 120 minutes.

## Changing the Postgres version

Local development, CI, staging and production all run the same Postgres major version. It is
set in `infra/database.ts` (`PG_VERSION`), `docker-compose.yml`, `tools/db-up.sh` and the
service containers in `ci.yml`.

Neon cannot upgrade a project in place, so a new version means a new, empty project.
`infra/database.ts` gives it a new name, so Alchemy creates it before it lets go of the old
one, and marks the project and branch `retain`, so the old database stays in Neon. Nothing
copies the data on its own: after the deploy the site runs on an empty, migrated database
until its data has been copied across.

**The move from 17 to 18** (both stages, 2026-12-15) used a one-off workflow, since removed:
`.github/workflows/copy-database.yml` and `.github/scripts/copy-database.sh` in commit
`25b34ef0` are a starting point for the next one. The script copied a stage in one transaction,
compared every table's row count, and stopped if the new database already had customers or the
two had had different migrations. For the migrations to match, production was first deployed
from the last commit before the change, then from the commit that made it, then copied, and
only then deployed from newer commits.

Live updates need Neon Realtime, which is off on a new project: turn it on for the stage's
branch, then deploy again ([live-updates.md](live-updates.md)).

Delete the old project in Neon once the stage has run on the new one for a while. Neon can
bring a deleted project back for 7 days.

A machine's shared dev server moves to 18 the next time `pnpm db:up` has to start it. The new
server is empty, so run `pnpm db:migrate` in each checkout again. Until then 17 keeps working.

## Domains

| Stage | Address | Zone |
| --- | --- | --- |
| production | `https://rl-one.com` (`www.rl-one.com` and `rlp.sheetplant.com` redirect to it) | `rl-one.com`, `sheetplant.com` |
| staging | `https://staging.rl-one.com` | `rl-one.com` |

`infra/domains.ts` sets them. `rl-one.com` and `sheetplant.com` are registered at GoDaddy,
with their nameservers pointed at Cloudflare, so their DNS is managed in the Cloudflare account.
A deploy attaches each hostname to the website Worker as a Cloudflare custom domain, which makes
its DNS record and certificate, and each redirect as a rule in its zone. It fails if a zone is
missing from the account, if the API token can't edit it, or if a hostname already has an A,
AAAA or CNAME record (Cloudflare copies GoDaddy's parking records in when a zone is added):
delete the record and deploy again.

The Worker's URL, and so `BETTER_AUTH_URL`, is the domain. The `workers.dev` addresses still
answer, but `apps/web/src/start.ts` redirects every request there (308) to the domain, so
sign-in, QuickBooks and the Claude connector see one origin. Each site's address must be listed
in the Entra app's redirect URIs ([auth.md](auth.md)), Intuit's ([quickbooks.md](quickbooks.md))
and the Neon branch's Realtime allowed origins ([live-updates.md](live-updates.md)); each deploy
warns when that last one is missing.

## Credentials and state

| Name | Kind | Used for |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | secret | Workers Scripts, Hyperdrive, Workers R2 Storage and Secrets Store (edit), Account Settings (read); on the `rl-one.com` and `sheetplant.com` zones: Zone (read), DNS, Workers Routes and Single Redirect (edit) |
| `CLOUDFLARE_ACCOUNT_ID` | variable | the Cloudflare account to deploy to |
| `NEON_API_KEY` | secret | creating the Neon project, branches and migrations; looking up the stage's Neon Realtime address, secret and allowed origins ([live-updates.md](live-updates.md)); finding staging's branch for the Seed staging workflow; reading production for the backups |
| `BETTER_AUTH_SECRET` | environment secret (`staging`, `production`) | signs session cookies; a different random value per environment |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_TENANT_ID` | variable | the Entra app for Microsoft sign-in ([auth.md](auth.md)) |
| `MICROSOFT_CLIENT_SECRET` | secret | the Entra app's client secret; Microsoft sign-in stays off until it is set |
| `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_ENVIRONMENT` | variable (or environment variable per stage) | the Intuit app the backend connects to QuickBooks Online as, and `sandbox` or `production` ([quickbooks.md](quickbooks.md)) |
| `QUICKBOOKS_CLIENT_SECRET` | secret (or environment secret per stage) | the Intuit app's client secret, which also encrypts the saved QuickBooks tokens; Setup > QuickBooks says "Not set up" until it is set |
| `MAIL_CLIENT_ID` | variable | the "RL-One Emails" Entra app (not the sign-in app) the backend sends email as orders@rlpackaging.ca with, in the `MICROSOFT_TENANT_ID` tenant ([email.md](email.md)); passed to the backend worker only |
| `MAIL_CLIENT_SECRET` | secret | that app's client secret; without it and `MAIL_CLIENT_ID` the backend sends no email and logs each one instead. Staging emails only @rlpackaging.ca addresses; only `prod` emails customers |
| `ADMIN_EMAILS` | variable (or environment variable per stage) | comma-separated staff emails that are always admins ([auth.md](auth.md)); without it nobody can give roles on a fresh deploy |
| `TEST_SIGN_IN_SECRET` | environment secret (`staging` only) | lets the browser tests sign in on staging; ignored on `prod` |
| `POSTHOG_KEY` | variable | the PostHog project key usage analytics go to ([analytics.md](analytics.md)); the Deploy workflow passes it for `prod` only |

Deploy state lives in the Cloudflare account, in Alchemy's `alchemy-state-store` Worker (its
token is kept in Secrets Store), so CI and every machine share it. `pnpm dev` and `pnpm e2e`
set `ALCHEMY_STATE=local` and keep their state in `.alchemy/` instead.

## Merging

Pull requests are squash-merged (the only method enabled) once every check has passed, and the
head branch is deleted. Agents follow the [ship-pr](../.agents/skills/ship-pr/SKILL.md) skill, which
does all of this with `pnpm pr` (`tools/pr.ts`). GitHub auto-merge stays off: it would not wait for
the browser tests. GitHub's merge queue needs an organization, and this repository belongs to a
personal account.

Several agents work at once, and the owner does not coordinate them. In the 100 pull requests up to
2026-12-30, 59 fully green runs were thrown away because `main` had moved. Two in three of those had
no conflict in the app's code: a migration to renumber, a conflict in the docs, or a file both
sides changed in different places. So:

- **Conflicts are settled before the push.** `pnpm pr stack` merges in the older open pull requests
  whose code conflicts with the branch. One run tests both, and whichever is green first lands;
  `pnpm pr merge` closes a pull request that landed inside another. It never takes a draft, one
  whose checks are failing or that conflicts with `main`, or one from a fork (anyone can open those).
- **A pull request may merge while it is behind `main`**, unless it conflicts, adds a migration that
  no longer sorts last (`check-migrations.sh`), or `main` has since changed files it also changes
  (`docs/` and `data/parity.json` don't count). Then `pnpm pr update` merges `main`, renumbers the
  migrations, writes generated files again and pushes.
- **After an update the required check always runs again; the browser tests may count from
  before.** They do when an earlier commit of the pull request passed every check, and what would
  land differs from that commit merged with `main` by git alone only in files the browser tests never
  read, in the names of migrations, or not at all (`notSeenByBrowserTests` in `tools/pr-git.ts`, tested
  by `pnpm test:tools`). A conflict in code settled by hand always runs everything again.

What this gives up: two changes that merge cleanly, pass lint, typecheck and Vitest together, and
still break a screen between them reach `main` and staging. The next pull request's browser tests
find it. That was already so for a pull request merged while behind `main`. Production is deployed by
hand.

`pnpm pr wait` and `pnpm pr status` show every check and the failing part of a failed job's log while
the rest of the run goes on, and `pnpm pr landed` reports `main`'s run and the staging deploy for the
merge commit.

## Running it locally

```sh
pnpm db:up && pnpm db:migrate
pnpm lint && pnpm typecheck && pnpm test
pnpm e2e quotes.spec.ts       # Playwright against alchemy dev; args go to playwright
pnpm e2e --shard=2/4          # one quarter of the suite, as one CI job runs it
pnpm e2e --only-changed=origin/main   # only spec files changed since main (and files they import)
pnpm migration check          # migration names against origin/main
pnpm routes --check           # the generated route tree matches the route files
```

The whole browser suite runs on GitHub Actions for every pull request, so there is no need to
run it locally before pushing. Use `pnpm e2e` with spec file names to write or debug a test.

Every worktree's `pnpm e2e` boots its own stack, and several agents on one machine ran it out
of memory, so locally Playwright uses 6 workers (`E2E_WORKERS`) and at most 2 runs go at once
(`E2E_MAX_RUNS`); a third waits for a slot. CI keeps Playwright's defaults.

`pnpm typecheck` is incremental: `tsc` keeps what it learned in each package's
`node_modules/.cache/tsc.tsbuildinfo` and the next run rechecks only what an edit can affect. It
still reports every error. If a result ever looks wrong, delete those files and run it again. CI
starts without them, so it always checks everything.

The first `pnpm e2e` on a machine needs Chromium:
`pnpm --filter @rl-one/e2e exec playwright install chromium`.
