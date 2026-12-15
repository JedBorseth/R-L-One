# CI and deploys

Every pull request, merge queue entry, and push to `main` runs one GitHub Actions workflow,
`CI` (`.github/workflows/ci.yml`). A push to `main` that passes is then deployed to staging.

## Jobs

| Job | Runs on | What it does |
| --- | --- | --- |
| Lint, typecheck, test | every run | On pull requests, first checks migration file names (`.github/scripts/check-migrations.sh`, below). Then Biome (`pnpm lint`), `tsc` in every package (`pnpm typecheck`), applies the migrations to a Postgres 18 service container, and runs every package's Vitest suite |
| Browser tests (alchemy dev, shard 1/4 to 4/4) | every run | Four parallel jobs, each running a quarter of the suite (`--shard`; every shard runs the `setup` project first). Each applies the migrations, boots both workers with `alchemy dev` (workerd, Hyperdrive emulated against the service container, local state), then runs its Playwright tests in `apps/e2e` against it (`.github/scripts/e2e.sh`). Playwright stops itself after 10 minutes (`E2E_GLOBAL_TIMEOUT_MINUTES`) so it reports what it finished before the 15-minute job limit. The job summary lists failed, flaky (passed only on the retry) and slowest tests (`.github/scripts/e2e-summary.mjs`). The HTML report and `results.json` are uploaded, as `playwright-report-dev-<shard>`, whenever the job does not succeed |
| Demo-data seed | every run | Applies the migrations to its own Postgres service and runs `pnpm db:seed`, so a change that breaks the seed fails here rather than on staging (about 2–3 minutes) |
| CI passed | every run | Passes only when every job above passed or was skipped, and fails if any failed or was cancelled |
| Deploy staging | pushes to `main`, after CI passed | First checks that no newer commit is already on staging (`.github/scripts/deploy-guard.sh`, below). Then `.github/scripts/deploy.sh staging` (Neon branch and migrations, Hyperdrive, both workers), and waits for the site to answer. The browser tests are not run again here: the jobs above already ran them on the same commit, and running all of them against staging after every merge took 6–11 minutes and went over the Workers CPU limits |

`CI passed` is the one check branch protection should require, so jobs can be added, split, or
renamed without changing the rule. Rulesets need GitHub Pro (or a Team organization) for a
private repository; until then no rule is set and agents check CI themselves before merging.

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

### Migration file names

A deploy refuses a migration that sorts before one already applied
(`NonLinearMigrationHistoryError`), and CI migrates a fresh database so the tests cannot see
it. On pull requests the first job runs `.github/scripts/check-migrations.sh HEAD^1` (in the
merge commit, `HEAD^1` is the base branch's tip). It fails when the pull request adds a
migration whose name does not sort after every migration on the base branch, or edits, renames
or deletes one that is already there; rename the new file with a later timestamp. It is skipped
on pushes to `main` and merge queue entries. Locally: `git fetch origin &&
.github/scripts/check-migrations.sh` (compares with `origin/main`).

## Production

To run the browser tests against staging, use Actions → **Deploy** → Run workflow → stage
`staging` with **browser_tests** ticked: it redeploys staging, then runs the suite against it.

Production is deployed by hand: Actions → **Deploy** → Run workflow → stage `prod`
(`.github/workflows/deploy.yml`). The browser tests are not run against production, because
they create records.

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
until the copy below has run.

**From 17 to 18.** The Postgres 17 projects are `rl-one-staging` and `rl-one`; the Postgres 18
ones are `rl-one-db-staging` and `rl-one-db`. Actions → **Copy database** → Run workflow
(`.github/workflows/copy-database.yml`, `.github/scripts/copy-database.sh`) copies a stage
from the first to the second and compares every table's row count. It only reads the old
database. It stops, changing nothing, if the new one already has customers in it or the two
have had different migrations. Run it with **dry_run** first.

For production the migrations match only if production is first brought up to date on
Postgres 17: deploy `prod` from the last commit before the change (Deploy takes a branch or
tag), then from the commit that made it, then run the copy, and only then deploy newer
commits.

Live updates need Neon Realtime, which is off on a new project: turn it on for the stage's
branch, then deploy again ([live-updates.md](live-updates.md)).

Both stages moved to 18 on 2026-12-15. Delete the old projects in the Neon console once both
have run on it for a while.

A machine's shared dev server moves to 18 the next time `pnpm db:up` has to start it. The new
server is empty, so run `pnpm db:migrate` in each checkout again. Until then 17 keeps working.

## Credentials and state

| Name | Kind | Used for |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | secret | Workers Scripts, Hyperdrive and Secrets Store (edit), Account Settings (read) |
| `CLOUDFLARE_ACCOUNT_ID` | variable | the Cloudflare account to deploy to |
| `NEON_API_KEY` | secret | creating the Neon project, branches and migrations; looking up the stage's Neon Realtime address and secret ([live-updates.md](live-updates.md)); finding staging's branch for the Seed staging workflow |
| `BETTER_AUTH_SECRET` | environment secret (`staging`, `production`) | signs session cookies; a different random value per environment |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_TENANT_ID` | variable | the Entra app for Microsoft sign-in ([auth.md](auth.md)) |
| `MICROSOFT_CLIENT_SECRET` | secret | the Entra app's client secret; Microsoft sign-in stays off until it is set |
| `ADMIN_EMAILS` | variable (or environment variable per stage) | comma-separated staff emails that are always admins ([auth.md](auth.md)); without it nobody can give roles on a fresh deploy |
| `TEST_SIGN_IN_SECRET` | environment secret (`staging` only) | lets the browser tests sign in on staging; ignored on `prod` |

Deploy state lives in the Cloudflare account, in Alchemy's `alchemy-state-store` Worker (its
token is kept in Secrets Store), so CI and every machine share it. `pnpm dev` and `pnpm e2e`
set `ALCHEMY_STATE=local` and keep their state in `.alchemy/` instead.

## Merging

Pull requests are squash-merged (the only method enabled) once `CI passed` succeeds, and the
head branch is deleted. A passing pull request may merge while it is behind `main`, unless it
conflicts, adds a migration, or `main` has since changed files it also changes (shared files
under `docs/` and `data/parity.json` don't count); those are updated and tested again first.
Several finished pull requests can be combined into one so they share a test run. The run on
`main` catches pull requests that pass alone but break together, and staging deploys only if it
passes. GitHub auto-merge turns on with branch protection. Agents follow the
[ship-pr](../.agents/skills/ship-pr/SKILL.md) skill.

## Running it locally

```sh
pnpm db:up && pnpm db:migrate
pnpm lint && pnpm typecheck && pnpm test
pnpm e2e quotes.spec.ts       # Playwright against alchemy dev; args go to playwright
pnpm e2e --shard=2/4          # one quarter of the suite, as one CI job runs it
pnpm e2e --only-changed=origin/main   # only spec files changed since main (and files they import)
.github/scripts/check-migrations.sh   # migration names, after `git fetch origin`
```

The whole browser suite runs on GitHub Actions for every pull request, so there is no need to
run it locally before pushing. Use `pnpm e2e` with spec file names to write or debug a test.

Every worktree's `pnpm e2e` boots its own stack, and several agents on one machine ran it out
of memory, so locally Playwright uses 6 workers (`E2E_WORKERS`) and at most 2 runs go at once
(`E2E_MAX_RUNS`); a third waits for a slot. CI keeps Playwright's defaults.

The first `pnpm e2e` on a machine needs Chromium:
`pnpm --filter @rl-one/e2e exec playwright install chromium`.
