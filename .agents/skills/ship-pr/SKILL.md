---
name: ship-pr
description: Publish and land finished work in this repo. Use at the end of every task that changes files here, without being asked; skip it only for read-only work or when the user says not to push, not to merge, draft only, or local only. Commits to a branch, opens a pull request, waits for every CI check to pass, fixes failures, updates the branch if it needs it, and squash-merges.
---

# Ship a pull request

Every piece of work that changes files in this repository ends merged into `main`. The user
does not review or merge by hand. Run this skill when the work is done, without waiting for
another prompt.

Skip the skill, or stop at the step the user names, when:

- the task was read-only (questions, investigations, reviews);
- the user said not to commit, not to push, not to merge, draft only, local only, or "hold".

In those cases, say in the final reply what you left unpublished.

## If another agent started you

A delegated child or subagent usually may not wait on a pull request: its harness says so
(no watching, no sleep or polling loops, no `--watch`). When that is you, do steps 1 to 4, run
`pnpm pr status` once, and stop there:

- do not wait for the checks, poll them, or sleep;
- do not merge. A merge before every check has passed is the one thing worse than not merging;
- end your reply with the hand-back line your harness asks for. If it gives none, use
  `PR <full URL>, head <full commit SHA>, checks <passed | running | failed: which>`.

The agent that started you waits for the checks and merges (steps 5 to 8). If you are that
agent, landing your children's pull requests is your job, not theirs.

## Repository facts

- Repository: `JedBorseth/R-L-One` (public for now). Default branch: `main`.
- The "Protect main" ruleset requires a pull request and the `Lint, typecheck, test` check, but
  not the browser tests, and GitHub auto-merge is off. You are the gate for the rest: never
  merge until every check on the head commit has passed.
- Merge method: squash only. The repository deletes the head branch after a merge, so do not
  pass `--delete-branch` (it fails in a worktree because `main` is checked out elsewhere).
- CI is one workflow, `CI` (`.github/workflows/ci.yml`): Biome lint and format, typecheck,
  migrations and tests against Postgres, and Playwright browser tests against the stack
  running under `alchemy dev`. There is no single gate check: every check must pass. After a
  merge, the push to `main` deploys staging.
  [docs/ci.md](../../../docs/ci.md) describes the pipeline.
- Anyone can read the repository, its pull requests, and its Actions logs. Never put secrets,
  customer names, prices, or other live business data in commits, PR titles, or PR bodies.
  The user's own messages often contain them (a customer, an order number, an amount): leave
  them out of everything you write to the repository, and use made-up `ZZ` records instead.
- Other agents work in parallel and land their own PRs, and the user does not coordinate them.
  Never ask the user which goes first and never hold a green PR for another: steps 3 and 7 sort
  it out. The account runs only 20 jobs at once, so a PR that is merely behind `main` is merged
  as it is; step 7 says when it must be updated first.

## Steps

### 1. Commit on a branch

If you are on `main`, create a branch first (`git switch -c <short-topic>`). Agents in T3 Code
already have a `t3/...` branch; use it.

Commit with a message that says what changed and why, in the imperative ("Add customer
contacts"). End the message with the attribution trailer your harness gives you, if any.

### 2. Run the local checks

Fix failures before you push: a failure found in CI costs a 15 to 25 minute round, one found
here costs seconds. In a fresh worktree run `pnpm install` first (without it nothing runs, and
`npx tsc` is a different program).

- Always: `pnpm lint` (`pnpm format` fixes formatting and import order) and a typecheck of
  **every package that imports what you changed**, not only the one you edited. A change in
  `packages/domain` is used by `apps/server`, `apps/web` and `apps/e2e`; a change to an RPC or a
  schema is used by the web app. `pnpm typecheck` does all of them. If you were told not to run
  the workspace-wide commands (the machine is short of memory), that is not leave to skip the
  check: run it one package at a time, `pnpm --filter @rl-one/web typecheck`, then the next.
  Never push without it.
- Server, domain, web app, or migrations changed: `pnpm test`. It needs the local Postgres
  server (`pnpm db:up`, which reuses the shared server if it is running). Each run makes a new,
  empty database of its own from this checkout's migrations and drops it at the end, so there
  is nothing to migrate or reset first. If neither Docker nor Podman can start the server, say
  so and leave the tests to CI. Never start a Postgres of your own.
- `pnpm test` and `pnpm typecheck` run **every package, even after one fails**, and exit
  non-zero if any did. Read the result of each package, not only the last lines: a failure
  that is not yours in one package says nothing about the others, and a failure of yours may
  sit above another package's pass. Report what failed and what you did not run. Do not pipe a
  check into `tail` or `grep` and then push on the same line: the pipe hides the exit code.
- A screen changed (a label, a button, a column, a route): the browser tests assert on that
  text, often in a spec named after a different screen. Search for the old text before you
  push, `grep -rn "<old text>" apps/e2e/tests`, update every spec that uses it, and run those
  spec files (`pnpm e2e orders.spec.ts`).
- A migration was added: `pnpm migration check`.
- Browser tests otherwise: do not run the suite locally before you push. CI runs all of it, in
  parallel shards, on every push to the pull request, and nothing merges until it passes, so a
  local run only repeats it and uses up the machine other agents are working on. Run
  `pnpm e2e` locally only to write or debug a test or for the specs a change touches, and name
  the spec files (`pnpm e2e quotes.spec.ts`); it needs the migrated database and Chromium
  (`pnpm --filter @rl-one/e2e exec playwright install chromium`).

### 3. Rebase, take in what conflicts, then push

```sh
git fetch origin
git diff --stat HEAD...origin/main   # what landed on main since you branched; empty if nothing
git rebase origin/main
```

Other agents land PRs while you work, so the checks you ran in step 2 were against an older
`main`. Read that list **before you push**, and redo the step 2 check for whatever in it
meets your change:

- you changed a screen and the list has files under `apps/e2e/tests`: search the specs for the
  old text again. A spec that landed after your first search still asserts on it;
- the list has a migration and you added one: `pnpm migration restamp`, so yours sort last;
- the list has a file you edited, or one that uses what you changed: rerun lint, the
  typecheck and the tests.

Resolve conflicts by keeping both sides' intent. Read the other PR's change if you need to.
Never drop someone else's work to make a rebase pass, and never squash your branch with
`git reset --soft origin/main` after `main` has moved: that commits the removal of everything
that landed since.

Then take in the open pull requests that would conflict with yours:

```sh
pnpm pr stack
```

It merges in each older open PR whose code conflicts with your branch, and stops for you to settle
the conflict (keep both sides' changes, commit, run it again). Whichever landed second would have
to do that anyway, and run all of CI again. Now one run covers both, and whichever is green first
lands. It leaves out drafts and PRs whose checks are failing or that conflict with `main`. Rerun the local checks if it merged
anything, and say in the PR body which PRs yours contains.

```sh
git push --force-with-lease -u origin HEAD
```

The rebase is for a branch with no PR yet. Once the PR is open, bring `main` in with
`pnpm pr update` (step 7).

### 4. Open the pull request

If a PR for the branch already exists (`gh pr view`), reuse it. Otherwise:

```sh
gh pr create --base main --title "<what changed, plain words>" --body-file <file>
```

The body has a short summary of what changed and why, a "Testing" section listing what you
ran, any new dependencies, and any new migration with what it does to existing data. End it
with the PR attribution line your harness gives you, if any. Do not open it as a draft.

In T3 Code, link the PR to the thread with `link_pull_request` right after you create it.

Do not run `gh pr merge` at this point, not even with `--auto`: the ruleset does not wait for
the browser tests, so `--auto` could merge before they finish. Merge by hand in step 7 after
every check passed.

### 5. Wait for every check

- In T3 Code: call `watch_pull_request` on the PR and end your turn. You are woken when checks
  finish. Do not poll, sleep, or wait in the shell there. On every wake, run `pnpm pr status`
  and do what its last line says. A wake that says the required check passed is the end only
  when `pnpm pr status` says next is `pnpm pr merge`: that is so when the browser tests passed on
  an earlier commit and still count (step 7). Otherwise end your turn again; the watch stays on.
- Elsewhere: `pnpm pr wait`, with a command timeout of at least 30 minutes. It returns when
  every check on the head commit has finished, or as soon as one fails.

`pnpm pr status` and `pnpm pr wait` print every check on the head commit and say what to do
next. The pull request is ready only when they say so: all five checks passed, not the one
required check, unless they say the browser tests still count from an earlier commit. Two cases
that are not "still waiting":

- **It conflicts with `main`.** GitHub starts no CI run for a conflicting pull request, so no
  checks ever appear. The commands say so; run `pnpm pr update` straight away. If they say to let
  the current run finish first, do: its browser tests will count for the update.
- **No checks listed yet.** CI registers within a minute of a push. That is not green.

### 6. Fix failures

`pnpm pr status` prints the failing part of each failed job's log, and it works while the other
jobs are still running, so start on the fix at once instead of waiting out the run
(`gh run view --log-failed` refuses until the whole run has finished). `pnpm pr log <job>`
prints a job's whole log.

1. Read what failed.
2. Fix the cause in code, commit, push (a push cancels the old run), and go back to step 5.

If the failure is the runner's and not yours (an image pull that was rate limited, a network
timeout during a download, an outage), do not change code and do not push an empty commit:
rerun the failed jobs once with `gh run rerun <run-id> --failed` (the run must have finished
first), then wait again. If it fails the same way again, treat it as real.

Never disable, skip, or weaken a check, lint rule, or test to get green. If a check is broken
on `main` itself, fix it in this PR and say so in the body.

### 7. Check whether the PR needs updating, then merge

If someone has said they are merging the open PRs, leave the merge and any update to them.
Do not merge if the PR is a draft, has a "changes requested" review, or the user asked you to
hold it.

Merge with one command:

```sh
pnpm pr merge
```

It refuses unless every check on the head commit has passed. Then it fetches `main` and looks
at what landed since your branch parted from it, because other agents merge while you wait and
your green checks did not test their changes. It merges as it is when nothing overlaps, and
otherwise refuses. A PR must be updated when:

- it conflicts with `main`;
- it adds a migration and `main` has since gained one that sorts after it or shares its
  timestamp (a migration on `main` that sorts before yours is fine);
- `main` has since changed a file the PR also changes, other than `docs/` and
  `data/parity.json`;
- both changed the parity tracker and, merged together, `pnpm parity check` fails.

Update it with one command:

```sh
pnpm pr update
```

It merges `main`, renumbers your migrations, writes the generated files again, lints and pushes.
It stops only for conflicts that need reading: settle those keeping both sides' changes,
`git add` them, and run it again. If it renumbered a migration, `pnpm db:reset`. Don't rebase an
open PR by hand and don't resolve a conflict by taking one side whole: that drops someone's work,
and it makes the browser tests run again.

After an update, the required check always runs again on the result (about 5 minutes). The browser
tests (10 to 20) need not pass again when they passed on an earlier commit of the PR and nothing
they read has changed but by merging `main` cleanly: a docs conflict, a renumbered migration, a
file both sides changed in different places. `pnpm pr update` and `pnpm pr status` say which it
is, and `pnpm pr merge` enforces it. Don't judge it yourself.

`main` moving is not by itself a reason to update: do not update a PR that `pnpm pr merge` would
merge as it is, and never push to a PR while its checks are still running unless they already
failed. If someone else pushed to your branch, run `git pull --ff-only` first and look at what
they changed.

After the merge the command closes any PR whose every commit was in yours. If you were waiting on
one that was closed that way, your work has landed: check it is on `main`, and report it.

If you built on a PR whose checks then failed, and the failure is in its part, wait for its
owner's fix and take it with `pnpm pr stack`; if none comes, fix it on your branch.

If the merge is refused by GitHub, read the reason and fix that. Never use `--admin`, never
`--auto` (the ruleset does not wait for the browser tests), and never change the ruleset to get
a merge through.

When several finished PRs are waiting and would each need updating after the one before, put
them in one PR: branch from `main`, merge each branch, run `pnpm migration restamp` and
`pnpm parity report`, and list the originals in the body. One CI run then covers them all.
After it merges, close the originals with a link to it. Leave out a PR that is on hold or still
changing, and tell the owners first so they stop pushing.

### 8. Confirm and report

`pnpm pr merge` confirms the merge and prints the merge commit. The merge starts a `CI` run on
`main` that ends with **Deploy staging**. Two PRs can each pass and still break together, and a
deploy can refuse a migration, so merged is not deployed:

```sh
pnpm pr landed --wait     # main's run for the merge commit, and the deploy
```

Run it when you changed anything that deploys (app code, infra, migrations), when you merged
while behind `main`, or when the user wants to know it is on staging. If the tests or the
deploy fail, it prints what failed: fixing `main` comes before any other merge, in a new pull
request. Never deploy by hand to get around it. In T3 Code, call `unwatch_pull_request` on the
PR.

In the final reply, give the PR URL, the merge commit, and one line on what CI ran. Say
"deployed to staging" only if `pnpm pr landed` said so; otherwise say "merged" and what state
the run on `main` was in when you stopped. If you stopped early because of a limit in "Skip
the skill", say where you stopped and what is left.
