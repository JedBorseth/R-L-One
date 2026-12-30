# RL One

RL One is RL Packaging's own ERP. Business and functional documentation lives in
[`docs/`](docs/).

## Stack

| Layer | Tech |
| --- | --- |
| Language/runtime | [Effect v4](https://effect.website) |
| API | Effect RPC (`effect/rpc`), contract in `packages/domain` |
| Database | Postgres via `@effect/sql-pg`; Neon in the cloud, Docker locally |
| Frontend | TanStack Start + React, AtomRpc (`effect/reactivity`) + `@effect/atom-react`, shadcn/ui + Tailwind v4 |
| Infra | [Alchemy v2](https://alchemy.run) on Cloudflare Workers + Hyperdrive |

```
Browser ── useAtomValue / useAtomSet
  │  POST /rpc (JSON)
  ▼
Website worker (apps/web)        src/routes/rpc.ts proxies over a private service binding
  ▼
Backend RpcWorker (apps/server)  src/worker.ts → handlers → CustomerRepo (SqlClient)
  ▼
Hyperdrive ──► Postgres (Neon branch per stage; local Postgres under `alchemy dev`)
```

Claude can call RL One too, as the person who connected it: the website's `/mcp`
endpoint turns MCP tool calls into the same RPCs ([docs/mcp.md](docs/mcp.md)). The RL One skill
in [skills/](skills/README.md) is the user guide Claude answers "how do I…?" questions from.

## Layout

```
alchemy.run.ts        the stack: Website + Backend + Database
infra/database.ts     Neon + Hyperdrive (deploy) / local Postgres (dev)
packages/domain       schemas, errors and RpcGroups shared by both ends
apps/server           RPC handlers, repositories, worker entry, SQL migrations
apps/web              TanStack Start app, AtomRpc client, shadcn components
apps/e2e              Playwright browser tests
```

## Develop

Requires Node 24+, pnpm, and Docker (or Podman).

```sh
pnpm install
cp .env.example .env
pnpm db:up            # Postgres 18 on localhost:5432, one server for every worktree
pnpm db:migrate       # create this checkout's database (rlone_<dir>) and migrate it
pnpm db:reset         # drop and rebuild that database (when db:migrate refuses after a rebase)
pnpm db:sql "SELECT 1" # run SQL against it
pnpm db:seed          # optional: a year of made-up ZZ trading data (--reset reloads it)
pnpm dev              # alchemy dev: runs both workers locally, prints the website URL
```

`pnpm dev` needs no cloud credentials: the workers run in workerd, Hyperdrive is emulated
against the local database, and state stays in `.alchemy/` (`ALCHEMY_STATE=local`).

```sh
pnpm typecheck
pnpm test             # RPC integration tests, each run on a new, empty database of its own
pnpm e2e              # boot the stack and run the Playwright tests (args go to playwright)
pnpm --filter @rl-one/web exec shadcn add <component>
pnpm routes           # regenerate apps/web/src/routeTree.gen.ts after adding a route file
pnpm pr status        # the pull request for this branch: its checks, and why one failed
pnpm pr stack         # before a push: take in the open pull requests that conflict with it
pnpm test:tools       # tests of the merge tool
```

## Migrations

Plain SQL files in `apps/server/migrations`, named `<yyyymmddhhmmss>_<name>.sql`; create one
with `pnpm migration new <name>`, which picks a timestamp that sorts after every migration on
`main`. History is forward-only: never edit an applied file, add a new one. `pnpm db:migrate` (local) and the
Neon branch on deploy use the same runner and `__alchemy_migrations` table.

## Deploy

Every push to `main` that passes CI deploys the `staging` stage (the Playwright tests run
against it only when you ask, from the **Deploy** workflow). Production is deployed by hand from the **Deploy** workflow in GitHub
Actions (or locally). See [docs/ci.md](docs/ci.md).

```sh
alchemy profile edit          # or set CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, NEON_API_KEY
pnpm deploy --stage staging   # or --stage prod; add --yes to skip the approval prompt
pnpm destroy --stage <stage>
```

A deploy creates the Neon project/branch, applies migrations, creates the Hyperdrive pool
and uploads both workers. Deploy state lives in the Cloudflare account (the
`alchemy-state-store` Worker), so CI and every machine share it.
