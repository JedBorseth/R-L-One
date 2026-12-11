# CI

Every pull request, merge queue entry, and push to `main` runs one GitHub Actions workflow,
`CI` (`.github/workflows/ci.yml`).

## Jobs

| Job | What it does |
| --- | --- |
| Lint, typecheck, test | Biome (`pnpm lint`), `tsc` in every package (`pnpm typecheck`), applies the migrations to a Postgres 17 service container, then runs every package's Vitest suite |
| End-to-end (alchemy dev) | Applies the migrations, boots both workers with `alchemy dev` (workerd, Hyperdrive emulated against the service container), then creates and lists a customer through the website's `/rpc` route (`.github/scripts/e2e-smoke.sh`) |
| CI passed | Passes only when every other job passed or was skipped |

`CI passed` is the one check branch protection should require, so jobs can be added, split, or
renamed without changing the rule. Rulesets need GitHub Pro (or a Team organization) for a
private repository; until then no rule is set and agents check CI themselves before merging. A new push to a pull request cancels that pull
request's older run; runs on `main` always finish.

No job needs cloud credentials: nothing is deployed from CI yet.

## Merging

Pull requests are squash-merged (the only method enabled) once `CI passed` succeeds, and the
head branch is deleted. GitHub auto-merge turns on with branch protection. Agents follow the [ship-pr](../.agents/skills/ship-pr/SKILL.md) skill.

## Running it locally

```sh
pnpm db:up && pnpm db:migrate
pnpm lint && pnpm typecheck && pnpm test
pnpm e2e
```
