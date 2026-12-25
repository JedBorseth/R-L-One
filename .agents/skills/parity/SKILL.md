---
name: parity
description: RL One's feature parity with the old system, program by program. Use to report how far RL One is from replacing the old system, to pick what to build next, to learn how the old system does a feature before building it, and after any change that adds or changes RPCs, staff screens or browser tests (the tracker must be updated).
---

# Parity with the old system

RL One is done when it does everything RL Packaging uses the old system for. The unit of
**parity** is an old-system program (one of 192 in `data/function_inventory.json`).
`data/parity.json` holds the plan for each one; `pnpm parity` reads the code to work out
how far each has got. `docs/parity.md` is the generated report for people.

## Levels and plans

A program's **level** is read from evidence in the repo, never typed in:

| Level | Evidence |
| --- | --- |
| `none` | no RPC listed |
| `api` | its `rpcs` are in the contract (`RlOneRpcs`) |
| `ui` | a staff route file is listed in `screens` |
| `e2e` | a Playwright file is listed in `e2e`, but `gaps` remain |
| `done` | browser-tested and `gaps` is empty |

Its **plan** is a decision: `phase-1` (being built now, docs/api-phase-1.md), `later`,
`open` (waiting on the owner) or `wont-build`. Every plan except `phase-1` carries a `why`.
A plan changes only on the owner's word or a decision already written in `docs/`; record
the source in `why`.

`gaps` is the to-do list for parity: each entry is one sentence naming something
the old system does here that RL One does not yet. Missing screens and tests are not gaps;
the level shows those.

## Status

- `pnpm parity`: totals and a per-area table.
- `pnpm parity next [--area <area>]`: every `phase-1` program not yet `done`, grouped by
  its next step. Pass `--plan later` to look further ahead.
- `pnpm parity list [--area A] [--plan P] [--level L]`, and `--json` on `list`, `next` and
  `show`.

## Building a program

1. `pnpm parity show <code or menu label>` prints the program's plan, level, RPCs (and the
   server tests that name them), screens, tests and gaps, then **how the old system does
   it**: the connector's notes, the `docs/functional/` sections ranked by relevance (with
   line ranges), and the field dumps in `docs/screens/`. Read the top functional sections
   and the screen dump before designing anything.
2. For live behaviour the docs leave open, use the old system's claude.ai connector (its
   read tools only). Writes there change live company data:
   only on the test account `ZZTEST`, and only when the task needs it.
3. Build it (AGENTS.md covers where code goes, and its "What a change has to touch" table
   lists what a new RPC or screen needs besides the code: the row in `docs/api-phase-1.md`,
   the permission, the route tree, the help page).
4. Update the program's entry in `data/parity.json`: add the RPCs, route files and e2e
   files; delete each gap you closed; add each gap you found and left open. Several
   programs can share an RPC or a screen.
5. Run `pnpm parity report`, then `pnpm parity check`. The work is complete when `check`
   passes; CI runs it too. It fails when a program has no entry, a listed RPC or file does
   not exist, a contract RPC serves no program, or `docs/parity.md` is stale.
