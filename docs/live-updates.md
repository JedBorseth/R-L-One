# Live updates

Every staff screen refreshes itself when anybody changes something, usually within a second or
two. Nothing has to be added to a screen for this: a mounted `RlOneClient.query` is live.

## How it works

1. **The feed.** A trigger on every table staff can see adds the transaction's number to
   `live_changes`, once per transaction (`apps/server/migrations/20261231090000_live_changes.sql`).
   Rows older than five minutes are cleared now and then by later writes.
2. **Hearing about it.** `GET /api/live` checks the session and returns a query over
   `live_changes`, sealed for a minute. The browser follows it over
   [Neon Realtime](https://neon.com/docs/realtime/overview)'s WebSocket and asks for a new one
   before the old one lapses, so someone who signs out or is disabled stops hearing within a
   minute. Only transaction numbers cross that socket, never business data.
3. **Catching up.** The browser fetches what is on screen again through `/rpc`, where every call
   checks permissions as usual (`apps/web/src/lib/live-queries.ts`, `rpc-client.ts`).

Without the live connection (local development, CI, an outage) the browser asks `/api/live`
every ten seconds whether the feed has moved, and refreshes only if it has. A hidden tab asks
nothing and catches up when it is shown.

A refetch nobody asked for stays out of the way: it does not show as loading, an answer equal to
the one shown changes nothing, a network failure keeps what is on screen, and a slow report
rests for four times what it took before it runs again.

A mounted query is fetched again at most every tenth of its `staleTime`: every 3 seconds by
default. The Overview's slow figures (`morningNumbers`, `supplierOnTime`) set 5 minutes, so other
people's changes refetch them at most every 30 seconds. The user's own changes still refetch them
at once, through `reactivityKeys`. Don't do this to a figure shown beside a live count of the same
thing (`invoiceSummary`'s invoices to issue): the two would disagree. Set `staleTime` in the shared
query function only: two values for one query make two wrappers, and both refetch.

## Who else is editing

While somebody else has unsaved changes on the same page, "ZZ Ann is editing…" shows beside the
breadcrumbs, and above an open dialog or sheet. It is a warning, not a lock: both can still save
(the next section says what happens when they do).

- **Who counts.** A tab with something typed or changed in a dialog, a sheet or a form on the page
  (`useReportEditing`, `lib/editing.ts`), not one that only has the page open. Dialogs and sheets
  report themselves (`useDirtyGuard`); a form on the page itself calls `useReportEditing(dirty)`
  beside its `useHoldLiveUpdates(dirty)`.
- **The same page** is the same record, whichever of its pages is open (`/orders/12` and
  `/orders/12/acknowledgement`), or a page people change together (`SHARED_PAGES`: setup, tooling,
  planning and the like). Other lists don't count, as two dialogs there are at two records. Nor
  does a "New …" form opened from ⌘K (`NotEditingThisPage`).
- **How it travels.** `setPageEditing` keeps a row in `page_editors` for each such tab. Starting
  and stopping go into the feed marked `editing`, so browsers ask `listPageEditors` again and
  nothing else on the screen. A form that holds live updates still hears of it.
- **Going without a word.** A tab says it is still editing every 45 seconds, which moves no feed,
  and counts for 150 seconds after it was last heard. One left with nothing pressed for 15
  minutes goes quiet, so a form forgotten overnight doesn't keep the database awake; it counts
  again at the next key or click.

## Two people on one record

A save never puts back what somebody else changed while the form was open, and never throws away
what was typed.

- **In a dialog** (`useSharedEdit`, `components/shared-edit.tsx`; the rules are in
  `lib/shared-edit.ts`): the record goes on updating under the form. A field only they changed
  comes into it. A field both changed keeps what was typed and says so, with theirs beside it:
  **Keep what I typed** or **Use theirs**. A list edited as one (price breaks, charges) counts as
  one field.
- **On the server**: the save sends `opened`, the fields as the form last had them, and
  `refuseChanged` (`apps/server/src/shared/openedWith.ts`) refuses it when the record no longer
  says that in a field being saved. This catches the save that beats the live update. A field
  nobody else touched is saved whatever else moved.
- **The quote editor** recalculates as a whole, so it compares versions instead: `saveQuote` takes
  `seenUpdatedAt`. A refused save names what they changed and offers **Add their changes to mine**
  or **Drop mine and load theirs**.
- **The plan** is saved a step at a time and compares where the step was: a move, a change of day,
  an unschedule, a re-plan or a crew change sends `was`, and is refused when somebody has moved it
  since. The dialogs follow the plan while they are open and say so when it moves.
- **Figures typed for a machine** (setup, speed, crew on a job's step) are sent with that machine
  as `opened.machineCode`, and never saved on another: moving the step meanwhile refuses them.
- **A list with ticks** (Move steps, Overdue steps) sends the ids ticked, never "everything on
  that day". A step that arrives while it is open is unticked and marked **New**
  (`components/planning/seen-steps.ts`).

- **A box whose action ends** because the record moved on (an invoice issued, an order cancelled)
  stays open with its text and says what happened: wrap it in `KeepOpen`
  (`components/keep-open.tsx`) with the condition that used to take it away. The server still
  refuses the save.

A new edit form on a record two people may open uses the same two halves.

## When you change things

- **A migration that creates a table** ends with `SELECT track_live_changes();`. A server test
  fails otherwise. A table no screen shows can go in `live_changes_ignores` instead.
- **A read must not write** to a tracked table: each refetch would cause the next.
- **A form that starts again when its record changes** (keyed on the saved record) must call
  `useHoldLiveUpdates(dirty)`, so somebody else's change never throws away what is being typed.
- **Rows with state** (a selection, an open menu) need keys from the record, not its position:
  rows move while someone is looking at them.

## Screens left open all day

Live updates tell a screen that the *data* changed. They can't tell it that a failed fetch is
worth trying again, or that it is a new day. A screen people leave open and trust without
touching (a shop-floor tablet, the running timers, an open count) also calls
`useCatchUp(atom)` (`components/floor/live.ts`; its rules are in `lib/catch-up.ts`), which
fetches that one query again:

- 15 seconds after a fetch fails, over and over until one succeeds. An error the RPC declares,
  such as no such record, is an answer and is not retried;
- when the plant's date changes (Vancouver, whatever the device is set to), for an answer the
  server works out from today's date. It waits two minutes past midnight, in case the device's
  clock is fast;
- when the tab is shown, when the browser comes online, and at the first touch or key after ten
  idle minutes.

Otherwise it asks nothing, and a hidden tab never does. Give it `while` when the record stops
changing for good (a posted stocktake), and `tellOffline` when the screen keeps what it has and
says that the server can't be reached. With `tellOffline` it also fetches once when the
connection drops, and once when asking `/api/live` starts to fail or be refused. So a tablet
nobody touches says that the server is down, or goes to the sign-in page, within ten seconds,
or within about a minute over Neon Realtime, which asks less often.

**Never poll on a timer.** The database sleeps after five quiet minutes, and one screen asking
every few minutes keeps it awake all night. An ordinary screen, which is opened, read and left,
needs nothing. A clock that counts on the screen (`useTimerClock`) counts in the browser.

## Neon Realtime

It is in public beta, free during the beta, and needs Postgres 18. It is switched on per Neon
branch, for that stage's own website address only. Turning it on cannot be undone in one
respect: the project keeps logical replication.

| Stage | Neon project | Origin that must be allowed |
| --- | --- | --- |
| staging | `rl-one-db-staging` | `https://staging.rl-one.com` |
| production | `rl-one-db` | `https://rl-one.com` |

Each deploy looks up the address and secret in Neon (`.github/scripts/realtime-env.sh`) and gives
them to the website, so the secret is stored nowhere else. After rotating the secret, or on a new
Neon project, turn Realtime on and deploy again.

A new address for a site (a custom domain) must be added to the branch's allowed origins. Until
then Neon answers its browsers `403 origin not allowed` and every open tab falls back to asking
`/api/live` every ten seconds, which also keeps the database from sleeping. Nothing looks broken,
so after each deploy `.github/scripts/check-realtime-origin.sh` compares the site's address with
the list and, when it is missing, puts a warning on the run and in its summary with the exact
origin to add. It never fails the deploy or changes Neon. Add the origin in the Neon console
(the stage's project and branch, Postgres database > Realtime); it takes about a minute and no
new deploy. An empty list, or `*`, allows every origin.
