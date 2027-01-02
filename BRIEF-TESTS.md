# Trimming RL One's tests: how to work an area

RL One's tests are about 180,000 lines, most of it setting up what a test needs. The owner asked for a real cut of the
repository, with no regression. The tests are what shows there is none, so **not one of them may get weaker**. You have one
area of them, named in your task; `node ~/.cache/rl-one-trim/harness/areas.mjs <area>` lists your files, largest first.

A codemod has been over them: `docs/testing.md`, "The shape of a test", says what they are written with now (`suite`, `rpc`,
`sql`, `refusedAs`, `it.rolledBack`, `it.within` in `apps/server/test/support.ts`; `rpc`, `records.ts` in `apps/e2e/tests`).
What is left needs somebody who reads each file and asks what it says twice.

## What may not change

- Every test stays, with its name, and checks everything it checks now: each `expect`, each expected text and number, each
  refusal with its tag and words, each role that is tried. `node ~/.cache/rl-one-trim/harness/kept.mjs <ref> <folder or files>`
  lists every text, number and check that is there fewer times than at `<ref>`: each line it prints is yours to explain.
- A test still fails when the thing it is about breaks. Nothing it set up itself on purpose (a date near a limit, a price with
  four decimals, two machines rather than one) is rounded off to a shared default: if a value matters to what is checked, it stays
  in the test, in sight.
- The records are made up and their codes start with ZZ.
- Code outside the tests: nothing. A bug you find goes in your report.
- No test may lean on another one's records, or on the order they run in.

## Where the lines are

At least **10% fewer lines**, more where the files let you. In this order:

- **The same set-up in several files**: a customer with stock and an order; a job on a machine; a delivered line; a sheet with
  its supplier, price and PO. One builder with the few things that vary, beside `fixtures` in `support.ts` (or in
  `records.ts`), named for what it gives you. Give it defaults for what most callers don't care about, and let it return what they
  read. Look at what the area's files call `setup`, `order`, `orderLine`, `newJob`, `job`, `stockJob`, `boardJob` first: most are
  the same few statements.
- **Rows written with SQL** where a builder or one RPC gives the same record. Keep the SQL where the test is about a state no RPC
  can make.
- **The same test five times** with other values: `it.each` with a table, as long as each row still has a name that says what it is.
- **Three `expect`s on three fields of one answer**: one `toMatchObject`, with the same values.
- **Steps only there to read something back** that the last answer already held.
- **Comments** that say what the next line says. Keep why a case exists, and the link to its card.

Doesn't count: several things on one line, short cryptic names, generated tables of data, a `for` loop that hides which case failed.

## Check your work

As `~/.cache/rl-one-trim/harness/BRIEF.md` says under "Check your work" (read it, it is short): `biome check --write`, `tc.sh server` or
`tc.sh e2e` when its turn comes at once, `remote.sh types` otherwise, and **`remote.sh check`** (server, web and domain tests) or
**`NAME=<area> remote.sh e2e '<files>'`** (browser tests) on GitHub when a good part is done and once at the end. To see that a check
still bites after you rewrote it, break the expected value by hand in a few of them and see them fail.

Hand back as that brief says: push `trim/<area>`, no pull request, and a short report: lines before and after, what you merged into
which builders, what `kept.mjs` still prints and why, what you ran and its result, bugs seen, what you didn't check.
