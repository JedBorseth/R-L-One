# Sheet requests and the Forklift screen

Trello card 1mJYpwWj (Mike, 12/23/26): operators lose time waiting for sheets. An operator asks
the forklift driver for the next load from the machine's tablet, and the driver sees every
request, what each machine is running and what is next on a tablet on the forklift. The old
system has nothing like it. Help page: `skills/rl-one/help/production/forklift.md`.

## Off until it is turned on

`sheet_request_machines` lists the planning lines (by their own machine, the tablet's) whose
tablets show the **Request sheets** button; a line not listed is off, and its tablet is
unchanged. The production office switches lines on and off on Setup › Machines
(`setSheetRequestsOn`, `machines.edit`). Everything is off after the migration.

## A request

`sheet_requests` holds one row per request: its kind, the line, the job step it is for, what was
asked for (quantity, sheet width and length, grade, flute, or the machine the work comes from) as
the job said when it was asked, and every time: requested, needed (now, or 15 or 30 minutes on),
taken (Got it), delivered or cancelled, with who did each. The times are kept so the wait per
machine can be reported once it is in use.

- **Kinds.** `sheets` for a job's first in-house step; `work` for a later step, which needs what
  the machine before made rather than new sheets (the step before is the nearest earlier step on
  our machines, issuing material and booking to stock left out); `pallet_pickup`,
  `empty_pallets` and `scrap` for the other trips, which need no job. The tablet sends `load`
  and the server picks `sheets` or `work`.
- **Quantity.** Sheets for what is left to run on the step by the counts booked: the job's sheets
  (`JobBoard.sheetsRequired`, order sheets as they were bought, shown with that sheet's size)
  times what is left over what is planned, rounded up. For `work`,
  the pieces left to run. Both are a guide.
- **Status.** `requested` → `on_the_way` (Got it) → `delivered`, or `cancelled` by the operator
  before delivery. A driver can deliver without pressing Got it first; it then counts as taken
  at the same moment.
- **Part loads.** One request of a kind per step may wait for a driver; once it is on the way,
  another can be asked for. An advisory lock per step keeps two quick taps to one row.

## The Forklift screen

`/forklift` (`forkliftBoard`, `production.view`) fills the screen like the shop-floor tablet.
It shows:

- open requests, and those delivered or cancelled in the last two hours, most urgent first (the
  earliest needed, then the longest waiting);
- each active planning line with something running or planned in the next two weeks, or that
  takes requests: its running timers with the job and what is left, and its next steps in the
  tablet's run order (day, then run order), up to five, of which the screen shows two. An
  operator who drags their list into another order (`reorderFloorJobs`) changes that run order,
  so the Forklift screen follows it;
- **Stage next**: next first steps whose board is in (`JobBoard.inStock`) and that have had no
  delivered load;
- **Not in yet**: next first steps whose board is not in, with the ETA of the board still on
  order as Purchasing › Expected deliveries has it (the office's ETA, else the PO line's due
  date; the collection trip's day is not used here).

It never shows prices or board locations (Trello card omDgHnEF). **Move a pallet** takes a pallet
number (typed, or scanned off its load tag) and the location it goes to (`movePallet`); board is
kept by the sheet and has none. **Got it** and **Delivered**
need `production.book` or `stock.edit`, so Shop floor, Warehouse / Shipping and Purchasing
drivers can use them.

## Live

Both tables are in the live-changes feed ([live-updates.md](live-updates.md)), so a request shows
on the Forklift screen, and a delivery on the tablet, without a refresh. The Forklift screen
chimes for a new request when its sound is on (kept on the device; a browser plays sound only
after a tap, which the **Turn sound on** button is).

## Not built yet

- A report of the waits per machine.
