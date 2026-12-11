# CI

Every pull request, merge queue entry, and push to `main` runs one GitHub Actions workflow,
`CI` (`.github/workflows/ci.yml`).

## Jobs

| Job | What it does |
| --- | --- |
| Lint, typecheck, test | Biome (`pnpm lint`), `tsc` in every package (`pnpm typecheck`), applies the migrations to a Postgres 18 service container, then runs every package's Vitest suite |
| End-to-end (alchemy dev) | Applies the migrations, boots both workers with `alchemy dev` (workerd, Hyperdrive emulated against the service container), then creates and lists a customer through the website's `/rpc` route (`.github/scripts/e2e-smoke.sh`) |
| CI passed | Passes only when every other job passed or was skipped |

`CI passed` is the one check the "Protect main" ruleset requires, so jobs can be added, split,
or renamed without changing the ruleset. A new push to a pull request cancels that pull
request's older run; runs on `main` always finish.

No job needs cloud credentials: nothing is deployed from CI yet.

## Merging

Pull requests are squash-merged with GitHub auto-merge once `CI passed` succeeds, and the head
branch is deleted. Agents follow the [ship-pr](../.agents/skills/ship-pr/SKILL.md) skill.

## Running it locally

```sh
pnpm db:up && pnpm db:migrate
pnpm lint && pnpm typecheck && pnpm test
pnpm e2e
```
