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

## Repository facts

- Repository: `JedBorseth/R-L-One` (private). Default branch: `main`.
- Branch protection is not available yet (the repository is private on a free plan), so
  nothing stops a merge with failing checks and GitHub auto-merge is off. You are the gate:
  never merge until every check on the head commit has passed. Once the "Protect main"
  ruleset exists, it will require a pull request and passing CI (docs/ci.md says how).
- Merge method: squash only. The repository deletes the head branch after a merge, so do not
  pass `--delete-branch` (it fails in a worktree because `main` is checked out elsewhere).
- CI is one workflow, `CI` (`.github/workflows/ci.yml`): Biome lint and format, typecheck,
  migrations and tests against Postgres, and Playwright browser tests against the stack
  running under `alchemy dev`. There is no single gate check: every check must pass. After a
  merge, the push to `main` deploys staging.
  [docs/ci.md](../../../docs/ci.md) describes the pipeline.
- The repository holds RL Packaging's business documentation. Never put secrets, customer
  names, prices, or other live business data in commits, PR titles, or PR bodies.
- Other agents work in parallel and land their own PRs. Every rebase reruns all of CI, and the
  account runs only 20 jobs at once, so a PR that is merely behind `main` is merged as it is;
  step 7 says when it must be updated first.

## Steps

### 1. Commit on a branch

If you are on `main`, create a branch first (`git switch -c <short-topic>`). Agents in T3 Code
already have a `t3/...` branch; use it.

Commit with a message that says what changed and why, in the imperative ("Add customer
contacts"). End the message with the attribution trailer your harness gives you, if any.

### 2. Run the local checks

Fix failures before you push.

- Always: `pnpm lint` and `pnpm typecheck`. `pnpm format` fixes formatting and import order.
- Server, domain, or migrations changed: `pnpm test`. It needs the local database
  (`pnpm db:up` and `pnpm db:migrate`; `db:up` reuses the shared server if it is running and
  `db:migrate` creates this checkout's own database on it). If neither Docker nor Podman can
  start it, say so and leave the tests to CI. Never start a Postgres of your own.
- Browser tests: do not run the suite locally before you push. CI runs all of it, in parallel
  shards, on every push to the pull request, and nothing merges until it passes, so a local run
  only repeats it and uses up the machine other agents are working on. Run `pnpm e2e` locally
  only to write or debug a test, and name the spec files (`pnpm e2e quotes.spec.ts`); it needs
  the migrated database and Chromium (`pnpm --filter @rl-one/e2e exec playwright install
  chromium`).

### 3. Rebase and push

```sh
git fetch origin
git rebase origin/main
git push --force-with-lease -u origin HEAD
```

Resolve conflicts by keeping both sides' intent. Read the other PR's change if you need to.
Never drop someone else's work to make a rebase pass. If two branches add migrations, keep
both and make sure the file names still sort in the order they must run. Rerun the step 2
checks if the rebase changed files you touched.

### 4. Open the pull request

If a PR for the branch already exists (`gh pr view`), reuse it. Otherwise:

```sh
gh pr create --base main --title "<what changed, plain words>" --body-file <file>
```

The body has a short summary of what changed and why, a "Testing" section listing what you
ran, any new dependencies, and any new migration with what it does to existing data. End it
with the PR attribution line your harness gives you, if any. Do not open it as a draft.

In T3 Code, link the PR to the thread with `link_pull_request` right after you create it.

Do not run `gh pr merge` at this point, not even with `--auto`. Without a required check on
`main`, `gh pr merge --auto` merges at once, before CI runs (it did once, on PR #5). Merge by
hand in step 7 after every check passed. Once a "Protect main" ruleset requires CI,
`gh pr merge <number> --auto --squash` becomes safe here; until then, never.

### 5. Wait for every check

Get the head commit: `git rev-parse HEAD`.

- In T3 Code: call `watch_pull_request` on the PR and end your turn. You are woken when checks
  finish. Do not poll, sleep, or run `gh pr checks --watch` there. On every wake, run
  `gh pr checks <number>`. If anything is still pending, end your turn again; the watch stays
  on.
- Elsewhere: `gh pr checks <number> --watch --fail-fast --interval 30`, with a timeout of at
  least 20 minutes.

The checks are done when every check on the current head commit has finished. If none are
listed yet, the workflows have not registered; wait, do not treat that as green. `success`,
`skipped`, and `neutral` count as passing.

### 6. Fix failures

For each failed check:

1. Read the failure: `gh run view <run-id> --log-failed` (find run IDs with
   `gh pr checks <number>`).
2. Fix the cause in code, commit, push, and go back to step 5.

If a failure is clearly unrelated to your change (a runner outage, a network timeout during a
download), rerun it once with `gh run rerun <run-id> --failed`. If it fails again, treat it as
real.

Never disable, skip, or weaken a check, lint rule, or test to get green. If a check is broken
on `main` itself, fix it in this PR and say so in the body.

### 7. Check whether the PR needs updating, then merge

If someone has said they are merging the open PRs, leave the merge and any update to them.

A PR whose checks passed may merge while it is behind `main`. Update it first, and wait for CI
on the new commit, only when one of these is true:

- it conflicts with `main`;
- it adds a database migration and `.github/scripts/check-migrations.sh` fails, because
  `main` has since added a migration that sorts after it (a migration on `main` that sorts
  before yours is fine, and `main` moving is not by itself a reason to update);
- `main` has since changed a file the PR also changes, other than `docs/` and
  `data/parity.json`.

```sh
git fetch origin
base=$(git merge-base origin/main HEAD)
git rev-list --count HEAD..origin/main      # commits behind; 0 means current
git diff --name-only "$base" HEAD -- apps/server/migrations   # migrations it adds
.github/scripts/check-migrations.sh          # fails if main now has a later migration
comm -12 <(git diff --name-only "$base" HEAD | sort) \
  <(git diff --name-only "$base" origin/main | sort) |
  grep -vE '^(docs/|data/parity\.json$)'                      # files both changed
```

If both changed `data/parity.json` or `docs/parity.md`, check that the merged tracker is still
valid, because CI on `main` fails when the report is stale:

```sh
git switch --detach && git merge --no-edit origin/main && pnpm parity check; git switch -
```

If that fails, the PR needs updating: merge `main`, run `pnpm parity report`, and push.

Each update reruns all of CI and the account runs only 20 jobs at once, so update only for
the reasons above, and never push to a PR again while its checks are still running unless they
already failed. If it needs updating, go back to step 3. PRs that add migrations merge one at
a time, in the order of their file names. If someone else pushed to your branch, run `git pull --ff-only`
first and look at what they changed.

When several finished PRs are waiting and would each need updating after the one before, put
them in one PR: branch from `main`, merge each branch, renumber their migrations to sort last,
run `pnpm parity report`, and list the originals in the body. One CI run then covers them all.
After it merges, close the originals with a link to it. Leave out a PR that is on hold or still
changing, and tell the owners first so they stop pushing.

Two PRs can each pass and still break together. CI tests every commit on `main` and staging
deploys only if it passes, so after a merge check that run (step 8). If it fails, fixing `main`
comes before any other merge.

Do not merge if the PR is a draft, has a "changes requested" review, or the user asked you to
hold it.

Once every check on the head commit has passed, merge it:

```sh
gh pr merge <number> --squash --match-head-commit "$(git rev-parse HEAD)"
```

`--match-head-commit` stops the merge if someone pushed to the branch after your checks ran.
If the merge is refused, read the reason (`gh pr view <number> --json mergeStateStatus`) and
fix that. Never use `--admin` and never change the ruleset to get a merge through.

### 8. Confirm and report

Run `gh pr view <number> --json state,mergeCommit` and confirm the state is `MERGED`.

The merge starts a `CI` run on `main` that ends with **Deploy staging**. Find it with
`gh run list --branch main --workflow CI --limit 1`. If you changed anything that deploys
(app code, infra, migrations), or merged while behind `main`, watch it finish
(`gh run watch <run-id> --exit-status`). If the tests or the deploy fail, fix them in a new
pull request. In T3
Code, call `unwatch_pull_request` on the PR.

In the final reply, give the PR URL, the merge commit, and one line on what CI ran. If you
stopped early because of a limit in "Skip the skill", say where you stopped and what is left.
