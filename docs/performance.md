# Where a click's time goes

Measured on 2026-12-30. Production spends most of every click waiting on the trip to the
database, not on work: Postgres answers a typical statement in under a millisecond, and the
backend waits about 60 ms for it. The fix is to move the database nearer the plant and the
workers. It has not been done; this page is the record to do it from.

## What was measured

From Cloudflare's per-request logs for production over seven days (about 5,100 `/rpc` requests),
and from a desk at the plant in British Columbia:

| Part of one click | Time | Why |
| --- | --- | --- |
| Browser to the worker and back | about 90 ms | The workers are pinned to Chicago, beside a database in Ohio |
| Website checks the session and access | about 60 ms | One connection and one statement on every request |
| Backend, a request with one call | 130 ms median, 254 ms at the 90th percentile | 13 ms is CPU; the rest is waiting on the database |
| Backend, a screen's batch of six or more calls | 372 ms median, 623 ms at the 90th percentile | The same wait, and about 13 ms of CPU for each call |
| The smallest click, end to end | about 285 ms median, 480 ms at the 90th percentile | |

A record page that loads in two steps (the record, then what hangs off it) takes about a second.

## Why

Every statement travels worker (Chicago) to Hyperdrive's pool to Neon (Ohio, `aws-us-east-2`)
and back. Cloudflare chooses where the pool sits: production's is in Newark and staging's in
Virginia, which alone makes a statement about 25 ms slower on production than on staging.
`DatabasePlacement` in `infra/database.ts` puts the workers beside the database on purpose, so a
request that runs several statements pays the long trip once; the trouble is that "beside" is
still three cities.

These were checked and are not the cause:

- **Slow queries.** On a copy of production's data the most-opened list takes 8 ms in Postgres.
  Against a local database every read RPC a screen makes finishes in under 25 ms, bar one.
- **The browser.** Screens keep answers for five minutes, start loading on hover and send calls
  made together in one request.
- **Encoding.** Under 8 ms on everything but one 2 MB report.

## The plan: move the database west

Neon cannot change a project's region, so this is the same move as a new Postgres version
([ci.md](ci.md), "Changing the Postgres version"): a new project, and the data copied across.

1. In `infra/database.ts`, set `NEON_REGION` to `aws-us-west-2` (Oregon) and `DatabasePlacement`
   to `aws:us-west-2`, and give the project a new name. Alchemy deletes a project before
   replacing it when the name is unchanged.
2. Merge. Staging deploys onto a new, empty, migrated database.
3. Check staging before touching production:
   - the `Cf-Placement` response header names a western location, not `ORD`;
   - Hyperdrive's analytics show its pool in a western location;
   - the backend's median for a request with one call, 104 ms on staging today, has dropped to
     roughly 30 to 40 ms.
4. Move production out of hours. Between the deploy and the copy the site runs on an empty
   database. The one-off copy workflow in commit `25b34ef0` is the starting point.
5. Turn Neon Realtime on for the new branch and deploy again, or live updates fall back to asking
   every ten seconds ([live-updates.md](live-updates.md)).
6. Delete the old projects once the new ones have run for a while.

If staging shows the worker and the pool far apart in the west, Virginia (`aws-us-east-1`) is the
fallback: the pool and the workers sit beside the database there, so the statement gets fast, but
the browser is as far away as it is now.

### What it should give

These are estimates. Nothing was created to try it.

| | Now | After |
| --- | --- | --- |
| One database statement, seen from the backend | about 60 ms | about 6 ms |
| Browser to the worker and back | about 90 ms | about 25 ms (measured from the plant to Oregon) |
| The smallest click | about 285 ms | about 65 ms |
| A record page that loads in two steps | about 1 s | about 0.3 s |

After the move, CPU is the largest part of a big screen's load (about 13 ms a call).

## Reads that don't depend on each other

A read's time is the number of trips that wait for each other, so ask for what doesn't depend on
anything together, with `atOnce` (`apps/server/src/shared/atOnce.ts`): a job sheet's eight reads are
two trips, the job and then the rest. `Effect.all` alone asks for one after another. Each call has
its own connections, so one that asks for a lot doesn't hold up the others on the page.

## Saves of many statements

Converting a quote into an item, its order and its job is about 120 statements, and its time is the
trips they take: the server's own work is under 0.1 s of it. A plain slotted box, converted by the
worker's own client through a local proxy that holds each answer back 45 ms:

| | Trips | Time |
| --- | --- | --- |
| A trip for each statement | 122 | 5.8 s (staging: 5.6 to 6.2 s) |
| With `fewerTrips` | 47 | 2.3 s |

`fewerTrips` (`apps/server/src/shared/fewerTrips.ts`) wraps a save inside its transaction. Every
statement is still sent, in the same order, on the same connection, so locks, document numbers first
(`holdNumbers`), are taken as before. But:

- a write that returns nothing, and a savepoint, goes with the next statement that is waited for;
- statements asked for side by side (`atOnce`, below) go together.

To take trips out of a wrapped save, ask for the reads that don't depend on each other side by side.
Outside a wrapped save that changes nothing, as a transaction sends one statement at a time. A failed
write is reported by a later statement, so use it only where a failed statement ends the whole save.

Its first version (#716) changed nothing on staging (5.3 to 7.7 s, 114 trips). The worker's client
(`@alchemy.run/sql`) gives a nested `withTransaction` the plain connection unless the transaction is
the very object it made, and a conversion is one such nested save. The tests ran on
`@effect/sql-pg`'s own client, where it worked. So `quote-conversion.suite.ts` runs on the worker's
client, and fails when a plain item's trips creep up.

## Measuring again

- **Per request.** Workers Logs are kept for all four workers. Query
  `POST /accounts/{account}/workers/observability/telemetry/query` (dataset
  `cloudflare-workers`, `$metadata.type = cf-worker-event`): each event has
  `$workers.wallTimeMs`, `$workers.cpuTimeMs`, `$metadata.trigger` (`POST /rpc/`) and the
  request's `content-length`, about 190 bytes for each call in the batch. The website's time
  stops when it hands the backend's answer on, so read the backend's for the whole of a batch.
- **What failed.** `BETTER_AUTH_SECRET=x npx alchemy logs --stage prod --env-file <.env>
  --resource Backend --since 24h --limit 1000` reads the same logs from a desk and changes
  nothing. A save that failed for a reason staff cannot fix is a line `RPC <name> failed
  unexpectedly`, with its cause.
- **Per statement.** Hyperdrive's `hyperdriveQueriesAdaptiveGroups` in Cloudflare's GraphQL
  analytics gives average latency by pool location. It has no percentiles.
- **From a desk.** `curl -w "%{time_starttransfer}"` against `/favicon.ico`, which the worker
  answers without the database, is the trip to the worker alone.

## Smaller things left alone

- **The access check.** The website reads the user's roles on every request so that a change
  takes effect on the next one ([auth.md](auth.md)). Keeping the answer for a few seconds would
  take about 60 ms off every request and make a role change that much slower to bite.
- **Local development.** Each request opens its own Postgres connections, with no pool in front:
  a call that takes 15 ms in process takes 170 to 230 ms through `pnpm dev`.

## With years of history

Production is new and small, so none of this is felt yet. The demo data was grown to five years
(12,500 orders, 16,800 jobs, 193,000 stock movements) and every screen's calls were timed against
it and against one year.

**Exports and "Print all".** A list fetches every row 500 at a time, and most lists page by
offset, so each page reads the list again from the top. Nothing times out, as no single request
is long, and the button spins and is greyed out until the file is ready; it shows no count.

| Export every row of | Five years | One year |
| --- | --- | --- |
| Stock movements | 38 s | under 0.1 s |
| Jobs | 31 s | under 0.1 s |
| Order lines | 25 s | under 0.1 s |
| Despatch history | 20 s | under 0.1 s |
| Invoices | 2.0 s | under 0.1 s |

The sales order list pages by key (`keysetPage`, `apps/server/src/shared/Paging.ts`) and exports
12,500 orders in 0.6 s. Moving the four slow lists to it is the fix.

**Screens.** Of 325 calls the screens make, five take over 100 ms with five years of data:

| Call | Screen | Five years | One year |
| --- | --- | --- | --- |
| `finishedStockValuation` | Finished stock valuation report | 176 ms | 3 ms |
| `materialStockValuation` | Material stock valuation report | 169 ms | 3 ms |
| `listWorksOrders` for an item | Item page | 161 ms, now 9 ms | 8 ms |
| `pageWorksOrders` | Jobs list | 158 ms, now 8 ms | 10 ms |
| `getTripBoard` | Trips | 113 ms | 5 ms |

The two job lists were paging properly. One column, whether the job is rush, was written as
`EXISTS (…)`, which Postgres answered by reading every job ever made before the first row; it now
reads the one job (`JOB_RUSH`, `apps/server/src/production/rows.ts`). The valuations add up every
stock movement to a date, which is the report. The trip board has not been looked into.
