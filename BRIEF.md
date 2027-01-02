# Trimming RL One: how to work an area

RL One has grown to about 850,000 lines. The owner asked for a real cut of at least 100,000, with no
regression: the app must look, read and behave exactly as it does now, only lighter and a little
faster. You have one area, named in your task. Other agents have the others, at the same time.

Mechanical passes are already done. What is left needs somebody to read each file and ask what it
could do without. That is you.

`node ~/.cache/rl-one-trim/harness/areas.mjs <area>` lists your files, largest first. They are yours alone.

**Leave for last what another thread is changing.** `gh pr list --state open --json number,files --jq '.[]|select(.number!=725)|.files[].path' | sort -u`
lists the files other open pull requests change. Do the rest of your area first. When you come to those, run
`git fetch origin trim/base && git merge origin/trim/base` (it takes in `main` as they land) and ask again: a file whose
pull request has landed is yours; leave the others, and name them in your report.

## The target

At least **15% fewer lines of code** in your area, and go past it where the code lets you; most areas
should give 15–25%. `node ~/.cache/rl-one-trim/harness/measure.mjs <area>` says where you are against the
commit you started from. Tokens must fall about as much as lines. If an area can't give 15% honestly,
say so and say why: a smaller true number is worth more than a padded one.

Doesn't count, and will be undone: several things put on one line, looser formatting settings, code
golf, cryptic short names, moving code into JSON, generated files or another area, deleting a
feature, a check, an error message or a test.

## Go through every file, largest first

Read the whole file, decide what it could do without, rewrite it. Take the large structures first (two
components that are one, a file of wrappers, a state machine nobody needs) and single lines last. Read
related files together: most of what can go is said twice in two of them. Look for:

- **Plumbing the shared parts already do** (below): saving, dialogs, fields, choices, rows,
  refusals, transactions.
- **The same thing twice**: near-identical components, queries, handlers, columns, schemas or
  branches. Make them one with a parameter, or a list mapped over.
- **Indirection that earns nothing**: a helper, type, constant, hook or wrapper used once whose
  name says no more than its body; a prop, parameter or option every caller passes alike or none
  passes; a re-export; state kept in step with other state that could be worked out from it.
- **Cases that can't happen**: a branch the types or every caller rule out, a fallback for a value
  that is never missing, a second check of what the schema or the database already checked. Be sure
  before you cut: read the callers.
- **The long way round**: a loop that is a `map`, a generator with one `yield*`, a hand-written
  group-by, sort or de-dupe (`Map.groupBy`, `toSorted`, `new Set`), a `useEffect` that computes what
  render could, a `useMemo` round something cheap, a class of SQL repeated where a fragment would do.
- **Comments**. Keep the ones that say *why*: a business rule, a unit, what null means, a trap, a
  link to a doc. Say them in as few words as will do. Delete the ones that repeat the name, the type
  or the next line, tell the history of a change, or are section banners. Expect half the comment
  lines to go. Report them apart from code.

Write what a careful colleague would be glad to read. Shorter but harder to follow is a worse result,
not a better one.

## What may not change

- What is on screen: text, order, links, labels and roles for screen readers, class names and nesting
  (a wrapper that draws nothing and does nothing may go), loading, empty, refused and error states,
  toasts, focus and keys, what a print or PDF looks like.
- What goes over the wire: RPC names, payloads, answers, errors and their messages, permissions, and
  how often the screen calls. People have tabs open from the last version.
- What reaches the database: the same rows, in the same transactions, with the same locks and the same
  checks in the same order. Never touch a migration.
- Speed. Nothing may make more trips to the database or render more than it does now.
- Exports other areas import keep their name and type (`git grep` before you rename or remove one).
  Stay inside your area. If a file outside it has to change, make the smallest edit, and say so.
- Tests stay as they are: they are how we know nothing broke. Edit one only when it imports something
  you moved, and then only the import.

Found a bug? Leave it as it is and put it in your report. A fix hidden in a clean-up is a regression
nobody can find.

## Shared parts to use

Web (`apps/web/src`): `useSave` (`lib/use-save.ts`) in place of `useAtomSet` + busy + error state;
`DialogHead`, `DialogButtons`, `DialogFor`, `submits` (`components/dialog-parts.tsx`); `Choice`
(`components/choice.tsx`; `none="Main warehouse"` for one that may stay empty, `data-adds=""` for one that adds what is
picked, where the `Select` it replaces has them); `Labelled`, `FieldBox`, `InputField` (`components/field-box.tsx`);
`SaveDialog` (`components/save-dialog.tsx`), a dialog that does one thing;
`TickBox`, `TickLabel` (`components/tick-box.tsx`); `numberTyped` (`lib/number-typed.ts`), a number box's `onChange`; `given` (`lib/given.ts`),
a payload without the fields nobody entered; `titled` and `columnIf` (`components/data-table/`), a column's heading and menu name, and
columns shown only sometimes; `BackLink`, `PlanningBackLink` and `NoDocument` (`components/print/`) for print pages; `ReportPage` and its
neighbours (`components/report/`) for a report with filters, a table, a PDF and a CSV file.
`<Button>` is `type="button"` unless it says otherwise. Already there: `components/form.tsx`,
`confirm.tsx`, `filters.tsx`, `query-view.tsx`, `data-table.tsx`, `refusal.tsx`, `lib/errors.ts`,
`lib/format.ts`. `components/stock/split-pallet-dialog.tsx` shows them together. docs/ui.md describes
the building blocks.

A dialog a click opens is fetched once its page has drawn: `const SplitDialog = openedLater(() => import("./split-dialog").then((m) => m.SplitDialog))`
(`lib/preloadable.tsx`), and used like any component. So a dialog lives in a file of its own, and nothing the page draws
first imports that file: a small helper both need goes in a light one. Keep it that way, and do the same where a page still
pulls in a large dialog. Not in driver mode (`routes/_staff/driver.tsx` and what it reaches): it works without a signal and
may fetch nothing later. What is on the page at first is never fetched late. Nor is what a scan opens (`useTakesScans`): the next scan comes
at once, and would find nothing there. Nor is a part that draws something while it is closed, such as its own button
(`PrintPdfDialog`): the server's page would lack it, and React would draw the page again (error #418).

```tsx
// before                                                    // after
const set = useAtomSet(splitAtom, { mode: "promiseExit" });  const save = useSave(splitAtom, [stockKey], stockErrors);
const [busy, setBusy] = useState(false);                     …
const [error, setError] = useState<string | null>(null);     const saved = await save.run({ palletId, quantity });
…                                                            if (!saved) return;
setBusy(true);                                               toast.success(`Pallet #${saved.value.id} split`);
setError(null);                                              …
const exit = await set({ payload, reactivityKeys: [stockKey] });   <Refusal message={save.error} />
setBusy(false);                                              <DialogButtons onCancel={close} save="Split" busy={save.busy} />
if (Exit.isFailure(exit)) return setError(describeExit(exit, stockErrors));
toast.success(`Pallet #${exit.value.id} split`);
```

`useSave` sets busy, refetches `keys`, and words the refusal the way `describeExit` does: use it where
the result is the same, and leave a save alone that does something else in between. `useToldSave` (`lib/toast-refusal.ts`) is the
same for a button whose refusal is a toast.

Server (`apps/server/src`): `rowsOf`, `rowsAs`, `atomic` (`shared/rows.ts`); `invalid`, `notFound`,
`invalidState`, `needs(permission)` (`shared/refusals.ts`); `oneOr(refusal)`, `requireRecord`,
`requireAccount`, `given(…conditions)` (`shared/sqlParts.ts`); `Payloads<typeof XRpcs>["call"]`
(`shared/payload.ts`) in place of an input interface that repeats the contract's. A service states its
methods once, in `make` (`Context.Service<X>()("id", { make })`). Reads that don't depend on each other are asked for side by
side with `atOnce`, and a read beside the check that refuses it with `checkedBy` (`shared/atOnce.ts`; the time of a call is the
number of reads it makes one after another). Some tests count statements: asking at once may not mean asking for more. `purchasing/SupplierReturns.ts` shows them
together. What gave most in the server areas done so far: input interfaces, row schemas and field-by-field
copies that repeat a class of the contract's (read the row as that class, or spread it); one rule or one piece
of SQL kept in two or three services; a transaction or an error wrapper written out.

A record page's panels start loading at the click: `panelQueries` in `lib/prefetch-routes.ts` names the query each one
asks. If you change what a panel asks (another query, other arguments), change it there too, or the page asks twice.

If you want a shared part that isn't there, put it in your area and name it in your report.

## Check your work

The machine is shared with other agents and other threads. Heavy checks run on GitHub's machines, which
are free and don't slow anybody down; only quick ones run here. `H` below is `~/.cache/rl-one-trim/harness`.

1. As you go, after each file or few: `bash H/tc.sh web` (or `server`, `domain`): the package's typecheck,
   seconds after the first run. And `pnpm exec biome check --write <files>`. Then commit: small commits on
   your branch, so nothing is lost if you are cut off. Changed something another package imports? Typecheck
   that one too. When `tc.sh` says it waits for a turn, use **`bash H/remote.sh types`** in the background
   instead: lint and every package's typecheck on GitHub, about two minutes, no turn to wait for and no
   limit on how many.
2. `node H/same-js.mjs <paths>` lists the files whose JavaScript changed: a file where you only cut
   comments and types must not be in it.
3. While you work on something, one or two test files at a time may run here:
   `bash H/heavy.sh pnpm --filter @rl-one/web exec vitest run test/<file> …` (the same for `domain`; server
   tests from `apps/server`). Put `heavy.sh` in front of anything heavy: it waits for its turn. There is one turn for
   everybody on the machine, so a script of your own goes in with a limit: `heavy.sh timeout -k 5 300 …`. One that never
   ended held up every other agent for half an hour.
4. Everything else on GitHub (it needs `gh` signed in: `gh auth status`; if it isn't, skip these, push, and say so in
   your report: the agent that started you runs them): **`bash H/remote.sh check`** from your checkout runs lint, every
   package's typecheck, every test and the demo data on what is in your checkout now, committed or not, and
   prints only what failed (about 8 minutes).
   **`bash H/remote.sh check look '^/(orders|returns)'`** also opens every page whose route matches, with each
   tab, menu, select and dialog, in the code before the trim and in yours, and prints what draws or
   calls differently. Give it only the routes your area draws. Every difference it prints is yours to explain:
   fix it, or show it is noise (it opens what differed a second time, and prints only what differs again). It doesn't type into forms or open what only a save leads to: read those
   paths twice. Run it **in the background** and carry on meanwhile; use it when a good part of your area is done
   and once more at the end, not after every file. Nothing of it enters your branch. A server test that
   counts trips to the database can fail on a busy machine: see whether it fails twice.
   No `look.sh`, no local site, no whole test suite here.
5. Read your whole diff once more as a reviewer hunting for a change in behaviour: a condition
   flipped, a key left out of a refetch, a default lost, an error swallowed, an `await` gone, an effect's
   dependency dropped, a `key` or a `disabled` lost.

`node H/move.mjs <from> <to> <name,name>` moves top-level declarations to another file with their comments,
helpers and imports, and repoints every import in the repository: a second instead of ten edits.

## Hand back

Push your branch: `git push -u origin HEAD:refs/heads/trim/<area>`. **Don't open a pull request and don't
push to main**: the agent that started you merges the areas, runs everything together and lands them.
That replaces the repo's ship-pr skill for this task. End commit messages with the attribution line your
harness gives you. Don't ask questions: decide, and say what you decided. Don't start other agents.

The repository is public. No customer names, prices, people or secrets in code, commits or messages.

End with a short report: the table `measure.mjs <area>` prints; what you cut, by kind; anything that is
not exactly the same and why; what you ran and its result, failures included; files you touched outside
your area; bugs you saw and left; what you would cut next if you had longer. Say plainly what you did not
check.
