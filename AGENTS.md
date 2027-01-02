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

Its last section, "Waiting on a decision", lists questions only the owner can answer (tax
tables, where accounting work belongs, and so on). Before building a rule, search that section
for it. If the task depends on one of those answers, do not pick an answer and merge it: build
what does not depend on it, leave the rest, and say in your report which decision is open and
what it blocks.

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
only. Read the skill each time, the whole of it: it says what to do when you are a delegated
child that may not wait, when a check fails, and when `main` moves under you.

### Other threads are working too

The owner starts new threads without checking what is already open, and should never have to:
sorting out overlapping work is the agents' job. Don't ask them which thread goes first, and don't
hold a green pull request for another one.

- Before every push, `pnpm pr stack` merges in the older open pull requests whose code conflicts
  with yours, so the conflict is settled once and one CI run covers both.
- Whichever pull request is green first merges, with `pnpm pr merge`. It closes the ones that
  landed inside it.
- When `main` has moved under you, `pnpm pr update`, never a rebase by hand. Browser tests that
  already passed usually still count, and then only the required check runs again.
- A pull request the owner said to hold is made a draft (`gh pr ready --undo`), so nobody builds
  on it.

## What a change has to touch

Nothing fails locally when one of these is missed; CI fails, one push at a time.

| You added or changed | Also do, in the same pull request |
| --- | --- |
| An RPC | Its row in [docs/api-phase-1.md](docs/api-phase-1.md) (a test compares the two lists); its permission in `packages/domain/src/RpcPermissions.ts`; the handler in `apps/server`; `data/parity.json` through the parity skill, then `pnpm parity check` |
| A staff screen or route | The route file under `apps/web/src/routes/_staff/`; `pnpm routes` to regenerate `routeTree.gen.ts` (never edit it by hand); the sidebar entry in `apps/web/src/components/app/nav.ts` if it has one; its help page in `skills/rl-one/help/`, then `pnpm skill index`; a browser test |
| Text or layout on a screen | Every browser spec that asserts on the old text: `grep -rn "<old text>" apps/e2e/tests`. The spec is often named after another screen |
| A type, schema or function other packages import | Typecheck every package that imports it (`pnpm typecheck`, or one package at a time with `pnpm --filter @rl-one/web typecheck`) |
| A database table or column | A new migration from `pnpm migration new <name>`; the demo-data seed (`apps/server/src/seed/`) if the screen would otherwise be empty |

## Commands

| What | Command |
| --- | --- |
| Fresh worktree | `pnpm install` first. Without it every command fails (`biome: not found`), and `npx tsc` is a different program |
| Local Postgres | `pnpm db:up`, then `pnpm db:migrate` (one shared server; see below); `pnpm db:seed` adds made-up ZZ demo data |
| Database refuses to migrate | `pnpm db:reset` rebuilds this checkout's own database and nothing else |
| Look at local data | `pnpm db:sql "SELECT ..."` (there is no `psql`) |
| New migration | `pnpm migration new <name>`; `pnpm migration check`; `pnpm migration restamp` after `main` gains a later one |
| Run the stack | `pnpm dev` (`alchemy dev`; prints the website URL) |
| Lint and format | `pnpm lint` (check), `pnpm format` (fix) |
| Typecheck | `pnpm typecheck` |
| Parity with the old system | `pnpm parity` (`next`, `show <program>`, `check`) |
| User guide (Claude skill) | `pnpm skill index` after editing a help page; `pnpm skill zip` builds the upload |
| Tests | `pnpm test` (needs the local Postgres server, `pnpm db:up`; each run makes an empty database of its own and drops it). It runs every package even when one fails, so read the whole output; one package alone is `pnpm --filter @rl-one/web test` |
| Generated route tree | `pnpm routes` after adding, renaming or removing a file under `apps/web/src/routes` |
| Pull request | `pnpm pr stack` before a push, then `pnpm pr status`, `wait`, `update`, `merge`, `landed` (the ship-pr skill says when) |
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
  for file content, which is streamed over `/files/…` ([docs/attachments.md](docs/attachments.md)), and
  customer pages, which must not load the staff contract ([docs/auth.md](docs/auth.md)). Use
  shadcn components (`pnpm --filter @rl-one/web exec shadcn add <name>`) before writing
  your own.
- `apps/e2e` holds the Playwright tests. A user-facing change gets a browser test there.
- Read [docs/testing.md](docs/testing.md) before adding or deleting a test: what earns a place,
  and the tests that have caught real mistakes.
- `infra/` and `alchemy.run.ts` declare the cloud resources. Code there also runs inside the
  deployed workers, so it must not depend on deploy-only services.

## Effect conventions

- Effect v4 (`effect@4.x`). Read the docs that ship in `node_modules` (each `@effect/*`
  package has an `AGENTS.md` and `ai-docs/`) rather than Effect 3 material from the web: many
  APIs were renamed (`Context.Service`, `Schema.TaggedError`, `Config.Redacted`,
  `effect/rpc`, `effect/reactivity`).
- Use `Effect.gen` inline and `Effect.fn("Name.method")` for reusable functions.
- A service states its methods once, in what it makes: `Context.Service<X>()("id", { make })`, with no
  list of their types beside it.
- In the server, read rows with `rowsOf` / `rowsAs`, save together with `atomic` (`shared/rows.ts`), and
  refuse with `invalid`, `notFound` and `invalidState` (`shared/refusals.ts`).
- Ask for reads that don't need each other's answers together, with `atOnce` (`shared/atOnce.ts`): in
  production each trip to the database is a wait of its own ([docs/performance.md](docs/performance.md)).
- Model every input and output with `Schema`; never parse by hand.
- Expected failures are tagged errors in the RPC contract. Unexpected ones (database outages,
  decode bugs) become defects with `Effect.orDie`, so error channels match the contract.
- `pnpm typecheck` runs TypeScript through Effect's own checker (`@effect/tsgo`, set up in
  `tsconfig.base.json`). It fails on an Effect that is made but never run (a save missing its
  `yield*` does nothing) and on a plain object passed off as a `Schema.Class`, which encodes
  only as a real instance (`new X({ ...x, field })`, not `{ ...x, field }`). Server tests don't
  catch that one: `RpcTest` hands answers over without encoding them.

## Saves that add something

An RPC that would add a second record if it ran twice (an order, a line, a stock movement) goes in
`SAVES_ONCE` (`packages/domain/src/SavesOnce.ts`), so pressing the button again after a lost
connection doesn't save twice ([docs/saves-once.md](docs/saves-once.md)). A domain test checks.

## The shared dev database

Every checkout, worktree, and agent on a machine shares one Postgres server on
`localhost:5432` (user and password `rlone`). `pnpm db:up` starts it if nothing answers on
that port and otherwise does nothing; it falls back to Podman when the Docker socket is not
reachable. Each checkout gets its own database on that server, `rlone_<checkout directory>`,
which `pnpm db:migrate` creates; `pnpm dev` uses it, so branches never see each other's
migrations. Tests do not touch it: every Vitest run copies a new, empty database with this
checkout's migrations (`rlone_<checkout directory>_testrun_…`) and drops it when it ends, so a
run starts as empty as CI does and leftover test records cannot slow the next one
(`tools/test-database.ts`). Leave `DATABASE_URL` unset unless you mean to point somewhere else. Do
not start another Postgres container, use another port, or run `pnpm db:down`: other
sessions are using the server.

After a rebase, or after a migration is renamed, `pnpm db:migrate` refuses the database
(`NonLinearMigrationHistoryError`, or a migration it applied that no longer exists). Run
`pnpm db:reset`: it drops, re-creates and migrates this checkout's database only. Do not type
`DROP DATABASE` yourself, through Docker or otherwise; the server holds every other
checkout's database under a similar name.

## Database changes

Create a migration with `pnpm migration new <name>`, which makes
`apps/server/migrations/<yyyymmddhhmmss>_<name>.sql` with a timestamp that sorts after every
migration on `main` and in open pull requests. Do not stamp it with today's date: names on
`main` run ahead of the calendar, and a deploy refuses a migration that sorts before one it
has applied. Other branches land migrations while yours is open, so the name can go stale:
`pnpm pr merge` checks again before merging, and `pnpm migration restamp` renames yours to
sort last. Never edit or delete an applied migration; history is forward-only and a deploy
fails on a rewritten file. Test against the local database before you ship.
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
This holds when the user's own message names a customer, an order or an amount to describe a
problem: fix the problem, and leave those details out of everything that is committed or posted.
GitHub refuses a push that contains a secret it recognises: take the secret out, never bypass it.
