# Agent instructions

RL One is a full rebuild of the old system RL Packaging (a corrugated box manufacturer)
ran on. [docs/function-inventory.md](docs/function-inventory.md) lists every
program in the old system and [docs/functional/](docs/functional/) describes how they work.
The [README](README.md) covers the stack, layout, and commands.

## Parity with the old system

`data/parity.json` tracks, program by program, how far RL One is from doing what the old system
does. Use the [parity](.agents/skills/parity/SKILL.md) skill to report progress, pick what to
build next, or look up how the old system does something, and whenever a change adds or changes
RPCs, staff screens, or browser tests: the tracker is updated in the same pull request.

Parity means doing what the old system does, not copying how. [docs/departures.md](docs/departures.md)
lists where RL One deliberately works differently and why; read it before matching an
old-system behaviour it covers, and add an entry when you depart from the old system on purpose.

## The user guide

`skills/rl-one/` is the RL One skill for Claude: a user guide to every screen, which staff use
to ask Claude how RL One works ([skills/README.md](skills/README.md)). A change that adds or
changes a staff screen, a button, a rule users see, or who may do something updates its help
page in the same pull request, then runs `pnpm skill index`. The skill test fails when a
sidebar screen has no page.

## Land every change

When a task changes files in this repository, finish it with the
[ship-pr](.agents/skills/ship-pr/SKILL.md) skill: open a pull request, wait for every CI check to
pass, fix any failures, and squash-merge it into `main`. Do this without being asked. Skip it
only for read-only work, or when the user says not to push, not to merge, draft only, or local
only.

## Commands

| What | Command |
| --- | --- |
| Local Postgres | `pnpm db:up`, then `pnpm db:migrate` (one shared server; see below); `pnpm db:seed` adds made-up ZZ demo data; `pnpm db:reset` starts this checkout's database again, empty |
| Run the stack | `pnpm dev` (`alchemy dev`; prints the website URL) |
| Lint and format | `pnpm lint` (check), `pnpm format` (fix) |
| Typecheck | `pnpm typecheck` |
| Parity with the old system | `pnpm parity` (`next`, `show <program>`, `check`) |
| User guide (Claude skill) | `pnpm skill index` after editing a help page; `pnpm skill zip` builds the upload |
| Tests | `pnpm test` (needs the migrated local database) |
| Browser tests | GitHub Actions runs the whole suite on every pull request; don't run it locally before you push. `pnpm e2e <spec files>` boots the stack to write or debug a test |
| Deploy | staging deploys itself from `main`; see [docs/ci.md](docs/ci.md) |

## How the code is organised

- `packages/domain` is the contract. Schemas, tagged errors, and `RpcGroup`s live here and
  nowhere else; both the server and the web app import them.
- `apps/server` implements the contract. Persistence goes in a `Context.Service` written
  against `SqlClient`, so it runs the same on the worker and in tests. RPC handlers stay thin.
- Everything is staff-only unless it is meant for customers ([docs/auth.md](docs/auth.md)): a
  staff `RpcGroup` applies `.middleware(Authentication)` and reads `CurrentUser`, and a staff
  page goes under `apps/web/src/routes/_staff/`. Customer pages (order-status links) live
  under `/s/` and use their own RPC group without the middleware.
- `apps/web` calls the backend only through the AtomRpc client in `src/rpc-client.ts`, except
  for file content, which is streamed over `/files/…` ([docs/attachments.md](docs/attachments.md)). Use
  shadcn components (`pnpm --filter @rl-one/web exec shadcn add <name>`) before writing
  your own.
- `apps/e2e` holds the Playwright tests. A user-facing change gets a browser test there.
- `infra/` and `alchemy.run.ts` declare the cloud resources. Code there also runs inside the
  deployed workers, so it must not depend on deploy-only services.

## Effect conventions

- Effect v4 (`effect@4.x`). Read the docs that ship in `node_modules` (each `@effect/*`
  package has an `AGENTS.md` and `ai-docs/`) rather than Effect 3 material from the web: many
  APIs were renamed (`Context.Service`, `Schema.TaggedError`, `Config.Redacted`,
  `effect/rpc`, `effect/reactivity`).
- Use `Effect.gen` inline and `Effect.fn("Name.method")` for reusable functions.
- Model every input and output with `Schema`; never parse by hand.
- Expected failures are tagged errors in the RPC contract. Unexpected ones (database outages,
  decode bugs) become defects with `Effect.orDie`, so error channels match the contract.

## The shared dev database

Every checkout, worktree, and agent on a machine shares one Postgres server on
`localhost:5432` (user and password `rlone`). `pnpm db:up` starts it if nothing answers on
that port and otherwise does nothing; it falls back to Podman when the Docker socket is not
reachable. Each checkout gets its own database on that server, `rlone_<checkout directory>`,
which `pnpm db:migrate` creates; tests and `pnpm dev` use it, so branches never see each
other's migrations. Leave `DATABASE_URL` unset unless you mean to point somewhere else. Do
not start another Postgres container, use another port, or run `pnpm db:down`: other
sessions are using the server.

When `pnpm db:migrate` refuses the database (after a rebase, another branch's migration can
sort before one already applied here), or tests fail on records that earlier runs left
behind, run `pnpm db:reset`: it drops this checkout's database, and only that one, and
migrates a new, empty one. Do not drop databases by hand with `psql`.

## Database changes

Add a new SQL file to `apps/server/migrations` named `<yyyymmddhhmmss>_<name>.sql`. Never edit
or delete an applied migration; history is forward-only and a deploy fails on a rewritten
file. Test against the local database before you ship.
A migration that creates a table ends with `SELECT track_live_changes();`, so screens update
when the table changes ([docs/live-updates.md](docs/live-updates.md)).
CI fails a pull request whose new migration does not sort after every migration on `main`, or
that changes one already there (`.github/scripts/check-migrations.sh` runs the same check
locally).

## Data and privacy

The repository is **public** for now (GitHub Actions is free for public repositories), so
anyone can read every file, commit, pull request, and Actions log. It is meant to go private
later; what was published by then stays published. Never commit secrets or `.env` files, and
never put customer names, prices, or other live business data in code, tests, commits, PR
bodies, or anything a workflow prints. Use made-up records (codes starting `ZZ`) in tests.
GitHub refuses a push that contains a secret it recognises: take the secret out, never bypass it.
