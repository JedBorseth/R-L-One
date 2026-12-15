# CI and deploys

Every pull request, merge queue entry, and push to `main` runs one GitHub Actions workflow,
`CI` (`.github/workflows/ci.yml`). A push to `main` that passes is then deployed to staging.

## Jobs

| Job | Runs on | What it does |
| --- | --- | --- |
| Lint, typecheck, test | every run | Biome (`pnpm lint`), `tsc` in every package (`pnpm typecheck`), applies the migrations to a Postgres 17 service container, then runs every package's Vitest suite |
| Browser tests (alchemy dev) | every run | Applies the migrations, boots both workers with `alchemy dev` (workerd, Hyperdrive emulated against the service container, local state), then runs the Playwright tests in `apps/e2e` against it (`.github/scripts/e2e.sh`). The HTML report is uploaded when it fails |
| CI passed | every run | Passes only when every job above passed or was skipped |
| Deploy staging | pushes to `main`, after CI passed | `.github/scripts/deploy.sh staging` (Neon branch and migrations, Hyperdrive, both workers), and waits for the site to answer. The browser tests are not run again here: the job above already ran them on the same commit, and running all of them against staging after every merge took 6–11 minutes and went over the Workers CPU limits |

`CI passed` is the one check branch protection should require, so jobs can be added, split, or
renamed without changing the rule. Rulesets need GitHub Pro (or a Team organization) for a
private repository; until then no rule is set and agents check CI themselves before merging.

A new push to a pull request cancels that pull request's older run; runs on `main` always
finish, and deploys to one stage never overlap.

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

- **dry_run** only prints the Neon project, branch and database it would seed. Run it first
  after anything changes in Neon.
- **reset** deletes what an earlier seed made (only the seed's own `ZZ` accounts and their
  records), then loads again. Without it, a database that already has the seed's accounts is
  left as it is.

`.github/scripts/seed-staging.sh` finds the project named `rl-one-staging` through the Neon API,
then the one branch the deployed app uses: the branch Alchemy creates for the staging stage,
named `Orderline-Branch-staging-<16 base32 characters>`. Neon's default branch and the
pull-request preview branches (`Orderline-Branch-pr-<n>-…`) in the same project are left out.
It stops unless it finds exactly one project, one branch and one database. It masks the
connection string before running the seed with `DATABASE_URL`. Production cannot be seeded:
there is no stage input, and the script refuses any project but `rl-one-staging`.

The seed makes tens of thousands of small queries, each a round trip from GitHub Actions to
Neon, so it takes about 50 minutes there against a minute or so locally (the first full run
took 50 min 22 s). The job's limit is 120 minutes.

## Credentials and state

| Name | Kind | Used for |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | secret | Workers Scripts, Hyperdrive and Secrets Store (edit), Account Settings (read) |
| `CLOUDFLARE_ACCOUNT_ID` | variable | the Cloudflare account to deploy to |
| `NEON_API_KEY` | secret | creating the Neon project, branches and migrations; finding staging's branch for the Seed staging workflow |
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
head branch is deleted. GitHub auto-merge turns on with branch protection. Agents follow the
[ship-pr](../.agents/skills/ship-pr/SKILL.md) skill.

## Running it locally

```sh
pnpm db:up && pnpm db:migrate
pnpm lint && pnpm typecheck && pnpm test
pnpm e2e                      # Playwright against alchemy dev; args go to playwright
```

Every worktree's `pnpm e2e` boots its own stack, and several agents on one machine ran it out
of memory, so locally Playwright uses 6 workers (`E2E_WORKERS`) and at most 2 runs go at once
(`E2E_MAX_RUNS`); a third waits for a slot. CI keeps Playwright's defaults.

The first `pnpm e2e` on a machine needs Chromium:
`pnpm --filter @rl-one/e2e exec playwright install chromium`.
