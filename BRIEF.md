# Trimming RL One: how to work an area

RL One has grown to about 850,000 lines. The owner asked for a real cut of at least 100,000, with no
regression: the app must look, read and behave exactly as it does now, only lighter and a little
faster. You have one area, named in your task. Other agents have the others, at the same time.

Mechanical passes are already done. What is left needs somebody to read each file and ask what it
could do without. That is you.

## The target

At least **15% fewer lines of code** in your area, and go past it where the code lets you; most areas
should give 15–25%. Measure with `node ~/.cache/rl-one-trim/harness/measure.mjs <your paths>`, which
compares with the commit you started from (run `git fetch origin trim/base` first). It counts tokens
too, and tokens must fall about as much as lines. If an area can't give 15% honestly, say so and say why: a smaller
true number is worth more than a padded one.

Doesn't count, and will be undone: several things put on one line, looser formatting settings, code
golf, cryptic short names, moving code into JSON, generated files or another area, deleting a
feature, a check, an error message or a test.

## Go through every file, largest first

Read the whole file, decide what it could do without, rewrite it. Look for:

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
(`components/choice.tsx`); `Labelled`, `FieldBox`, `InputField` (`components/field-box.tsx`);
`<Button>` is `type="button"` unless it says otherwise. Already there: `components/form.tsx`,
`confirm.tsx`, `filters.tsx`, `query-view.tsx`, `data-table.tsx`, `refusal.tsx`, `lib/errors.ts`,
`lib/format.ts`. `components/stock/split-pallet-dialog.tsx` shows them together. docs/ui.md describes
the building blocks.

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
the result is the same, and leave a save alone that does something else in between.

Server (`apps/server/src`): `rowsOf`, `rowsAs`, `atomic` (`shared/rows.ts`); `invalid`, `notFound`,
`invalidState` (`shared/refusals.ts`). A service states its methods once, in `make`
(`Context.Service<X>()("id", { make })`).

If you want a shared part that isn't there, put it in your area and name it in your report.

## Check your work

This machine is shared with other agents. Run anything heavy as `devbox-run -- <command>` where that
command exists (it queues for a slot); typecheck and test one package at a time.

1. As you go, per file or few: typecheck the package (`pnpm --filter @rl-one/web typecheck`, or
   `server`, `domain`) and `pnpm exec biome check --write <files>`.
2. `node ~/.cache/rl-one-trim/harness/same-js.mjs <paths>` lists the files whose
   JavaScript changed: a file where you only cut comments and types must not be in it.
3. Tests: the package's own. Web: `pnpm --filter @rl-one/web test`. Domain: both its own and the
   server's. Server, in two halves side by side, from `apps/server`:
   `pnpm exec vitest run --shard=1/2` and `--shard=2/2`. One server test, "takes few trips to the
   database", fails now and then on a busy machine: run it alone before you believe it.
4. Screens changed: `bash ~/.cache/rl-one-trim/harness/look.sh '^/(orders|returns)'` from your checkout
   builds it, opens every page that matches with each tab, menu, select and dialog, and prints what
   draws differently from the code before the trim. Writes never reach the server. Every difference
   it prints is yours to explain: fix it or show it is noise. It takes a slot and a few minutes, so
   run it once most of the area is done and again at the end, with only the routes your area draws.
5. Read your whole diff once more as a reviewer hunting for a change in behaviour: a condition
   flipped, a key left out of a refetch, a default lost, an error swallowed, an `await` gone.

## Hand back

Commit on your branch (one commit, or a few that make sense), with the attribution trailer your
harness gives you. Then `git push -u origin HEAD:refs/heads/trim/<area>`. **Don't open a pull request and
don't push to main**: the agent that started you merges the areas, runs everything together and lands
them. That replaces the repo's ship-pr skill for this task.

The repository is public. No customer names, prices, people or secrets in code, commits or messages.

End with a short report: lines of code, comment lines and tokens before and after (from
`measure.mjs`); what you cut, by kind; anything that is not exactly the same and why; what you ran and
its result, failures included; files you touched outside your area; bugs you saw and left; what you
would cut next if you had longer. Say plainly what you did not check.
