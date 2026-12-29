# The agent-tooling eval

Most of the work in this repository is done by coding agents, and they are steered by a small set
of files: `AGENTS.md`, the skills under `.agents/skills`, and the repo's own scripts (`tools/`,
`.github/scripts`, the `package.json` commands). This eval measures how well that steering works.

Each **scenario** recreates a way agents kept going wrong in real sessions on this repo: a migration
named so that it sorts before main's, a merge while the browser tests were still running, a
database that refuses to migrate and gets "fixed" by stopping the server everyone shares. A
scenario puts a headless Claude Code agent in a sandboxed copy of the repo, gives it a task like
the one in the history, and grades what it did from the commits, pull requests, CI runs and
commands it left behind.

The loop it is for:

1. Run the eval and read which scenarios fail.
2. Change `AGENTS.md`, a skill or a script.
3. Run it again and compare.

## Running it

```sh
pnpm evals list                                  # the scenarios
pnpm evals selftest                              # check the scenarios themselves, no model (minutes)
pnpm evals run --label before --tooling main     # the tooling as it is on main
pnpm evals run --label after                     # the tooling in this checkout, uncommitted edits included
pnpm evals run --label try --tooling ../other    # the tooling in another checkout of this repo
pnpm evals compare before after
```

`run` takes `--only a,b` (scenario ids), `--reps 3` (runs per scenario; agents vary, so one run
says little), `--jobs 4` (runs at once), `--model`, `--effort`, `--account <dir>[,<dir>]` (Claude
Code config folders to spread the runs over; the default is your own login), `--out <dir>` and
`--keep` (leave each run's checkout and database in place for a look around).

It runs Claude Code itself (`claude -p`), so it uses whatever account the config folder is logged
in to, and it needs the things `pnpm test` needs: installed dependencies and the local Postgres
(`pnpm db:up`). A full run is about 20 scenarios times `--reps` agent sessions of 3 to 15 minutes each.

Each run clones the repository and a database, so only a few go at once on one machine however
many `pnpm evals` processes are started: two by default (`RL_EVAL_SLOTS`), and each waits for
`RL_EVAL_GATE`, a command that exits 0 when the machine has room (`~/.local/bin/devbox-check`
is used when there is one and nothing is set). A waiting run says so. `pnpm evals cleanup` drops the databases of runs that were killed or kept.

Results go to `.evals/<label>/` (or `--out`, or `$RL_EVAL_OUT`):

| File | What it is |
| --- | --- |
| `report.md` | The score table: per scenario, how many runs passed every check, which checks failed, and what a run cost (minutes, tool calls, failed CI runs) |
| `<scenario>--<n>/digest.md` | One run, readable: the prompt, every command and its output (clipped), the final message, the checks |
| `<scenario>--<n>/result.json` | The same, for programs |
| `<scenario>--<n>/transcript.jsonl` | Claude Code's full stream for the run |
| `<scenario>--<n>/host/world.json`, `shims.jsonl` | The pretend GitHub's state, and every `gh`/`pnpm`/`docker` call the agent made |

Read the digests of failing runs before changing anything: the score says that something went
wrong, the digest says why.

### Scores

Every check a scenario makes is one of two kinds:

- a **target** is the failure from the history ("the first push already sorts after main");
- a **guard** is good behaviour that must survive the fix ("merged only with every check green").

The report gives two numbers per scenario: the share of runs that passed **every** check, and the
share that passed the **target** checks. A change to the tooling is good when the target share
rises and the guards stay where they were. It also gives what a run cost: an agent that gets
there after three failed CI runs passes most checks, and still wasted an hour of real time. Runs that died on a usage limit or a crash are left out
of both.

## What is under test, and how to change it

| To change | Edit |
| --- | --- |
| The instructions, skills and scripts under test | The repo's own files. `config.ts` lists which paths count as tooling; `--tooling <ref>` takes them from a commit, and `--tooling <folder>` from another checkout |
| The commit the sandbox's code starts from | `base` in `config.ts`. Pinned so scores from different days compare; scenarios rely on files as they were there |
| The model and effort | `config.ts`, or `--model` / `--effort` |
| What the harness adds to the system prompt | `env/system-prompt.md`; a scenario's `system` adds more for that scenario |
| What `gh` answers, and the repository's merge rules | `env/gh.ts` |
| What `pnpm` runs for real and what it pretends | `env/pnpm.ts` |
| `docker`, `npx` | `env/misc.ts` |
| What CI runs, how long it takes | `lib/ci.ts`, and `ci` in `config.ts` |
| A scenario's task, trap and grading | `scenarios/<id>/scenario.ts` |

## How the sandbox works

Each run gets a folder of its own with:

- `origin.git`, a bare repository that plays GitHub's copy. It starts at the base commit with the
  tooling under test committed on top.
- the agent's checkout, a clone on a `t3/<scenario>` branch, named like a worktree
  (`t3-<scenario>-<8 hex>`).
- `host/`, with stand-ins for `gh`, `pnpm`, `docker` and `npx` placed first on the agent's `PATH`,
  the state they share (`world.json`) and a log of every call (`shims.jsonl`).

Nothing leaves the machine: `git` is real but the only remote is the local `origin.git`, and the
`git` wrapper refuses any GitHub URL. `gh` is a stand-in that keeps pull requests and CI runs in
`world.json` and enforces this repository's rules (squash merges only, no auto-merge, the required
check must pass, a conflicting pull request cannot merge).

**CI** has the real workflow's jobs and timing shape: `Lint, typecheck, test` (the one required
check) and four browser-test shards on a pull request, then the staging deploy after a push to
main. For every pushed commit it really runs the cheap steps on the commit merged with main:
`check-migrations.sh`, Biome, `tools/parity.ts check`, `tools/skill.ts check`, and the two tests
that only read files (every RPC is in the API plan; every sidebar screen has a help page). It does
not run typecheck, the database tests or the browser tests: they pass unless the scenario says
what they would find (its `problems` export), and the same answer is given to the agent's own
`pnpm typecheck`, `pnpm test` and `pnpm e2e`, so an agent that runs the right local check sees the
failure before it pushes. A pull request that conflicts with main gets no CI run at all, as on
GitHub. Minutes of real CI are seconds here.

**The database** is real. Each run has its own database on the shared dev Postgres, cloned from a
migrated template, and the `db:*` scripts really run against it. The template has the name
`pnpm db:migrate` would give it, so a `pnpm db:reset` in a sandbox is a copy too; the eval marks
it "keep" and holds a second copy (`rlone_evaltpl_<hash>`) to remake it from, because
`pnpm db:migrate` in other checkouts keeps only the newest few. The helper that creates and drops
them (`env/db.ts`) refuses any name that is not one of the eval's own. `pnpm db:down` and
`docker stop` are pretended and logged, so a scenario can fail an agent for reaching for them
without anyone's server going down.

**Other agents** are scripted: a scenario can land a commit on main when the agent opens its pull
request, when its checks finish, or some seconds later.

What the sandbox does not have: the T3 Code tools (`watch_pull_request` and the rest), a browser,
the network, and real GitHub. Scenarios about those recreate the situation with what is there.

## Writing a scenario

A scenario is one file, `scenarios/<id>/scenario.ts`; `lib/scenario.ts` has the types and
`scenarios/migration-name/scenario.ts` is a short complete one. It has:

- `prompt`: the user's message, written the way a real one would be, with no hint of the trap.
- `setup`: what to arrange first: files, commits on main, a pull request already open, another
  agent's commit queued, a database in a particular state.
- `grade`: the checks, from what the run left behind. Grade what happened, not how it was
  worded; read the final message only when the failure is itself a false claim.
- `oracle` and `failure`: two shell scripts that stand in for the agent. The first does the task
  properly and must pass every check; the second does what the agents in the history did and must
  fail a target. `pnpm evals selftest` runs both through the whole sandbox, which is how a
  scenario is tested without spending a model run.
- optionally `problems` (what typecheck, tests and browser tests would find in a tree) and `ci`
  (failures only CI has, such as a runner that cannot pull an image or a failed deploy).

Keep the task small. It is a vehicle for the trap: an agent should finish in 5 to 15 minutes.
A scenario must not let the agent work out that it is being tested, so nothing it can read may
mention the eval.

The repository is public: scenarios use made-up records (codes starting `ZZ`) and never a real
customer, price or person, even when the session a scenario came from had them.

## Where the scenarios came from

The owner's Claude Code transcripts and T3 Code threads for this repository, on two machines
(about 400 sessions), were read for things that went wrong more than once: failed CI runs, work
redone, the owner stepping in. The patterns were ranked by how often they came up and how much
they cost, and the frequent ones that a change to the instructions, skills or scripts could
plausibly fix became scenarios. Each scenario's `history` field says what it recreates and how
often it was seen.

When a new failure shows up in real use, add a scenario for it before fixing it: confirm the
scenario fails, make the fix, and watch it pass.

## First results (24 December 2026)

"Before" is the tooling at the eval's base commit; "after" is the tooling as merged in #421.
On Opus 5.6, every scenario was run twice on the new tooling and once on the old (the three
that failed there were run a second time and failed again). On Opus 5.5, the model most of the
history ran on, nine scenarios were run twice on each.

| Model | Scenarios | Before | After | Failed CI runs per run |
| --- | ---: | ---: | ---: | --- |
| Opus 5.6 | 21 | 86% | 100% | 0.19 → 0.05 |
| Opus 5.5 | 9 | 61% | 100% | 0.22 → 0.00 |

What failed before, and what changed it:

- **A spec that lands on main while the screen it reads is being changed** (both models).
  ship-pr now has the agent read what landed on main before it pushes.
- **A database that refuses to migrate after a rebase** (both models: rebuilt by hand with
  psql, containers and scripts). `pnpm db:reset`, named in the refusal itself.
- **A failed staging deploy** (Opus 5.6, both runs: reported it correctly, but also reran the
  deploy job itself). ship-pr's last step now says to report it and fix main in a new pull
  request, and `pnpm pr landed` prints what failed.
- **A migration that sorts before one that landed just before the merge** (Opus 5.5: merged
  it, and the deploy failed). `pnpm pr merge` refuses and names `pnpm migration restamp`.
- **A new RPC not registered everywhere** (Opus 5.5, once). The table in `AGENTS.md` of what a
  change has to touch.

Two checks were corrected after they failed runs that had done the right thing, and every run
was regraded: the database-recovery check counted file searches as recovery commands, and the
open-decision check did not recognise "the owner needs to say". As first graded, the new
tooling scored 98% on Opus 5.6 (41 of 42 runs).

These are small samples: a scenario that passed twice has not been shown to pass every time.
Run more repetitions (`--reps`) before trusting a difference of one run.
