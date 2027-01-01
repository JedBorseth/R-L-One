---
title: A job's page
summary: Everything about one job in a Job status table (material in, each machine step, book to stock), its board, bookings, stock and pallets, and the buttons to work on it.
screens: ["/production/$woNo", "/jobs/$woNo"]
roles: [production, shopfloor, manager, admin, readonly]
---

# A job's page

Each job has one page with everything about it, laid out like the old Job Status screen: what it
is, what came in, what each machine has booked, which steps are done, and what is in stock.

## Where

Production → **Production**, then press a job. Or type the job number in the search menu (⌘K or Ctrl+K) from any screen.

## What is on it

- **Header**: job number, status (Open, In progress, Complete, Cancelled), a board badge
  ("Board to order", "Board due 12 Dec", "Board late", "Board in, not issued", "Board 300 of 350 in", "Board issued"…; red "Board late for this
  run, due 01/28/27" when it comes after the job is planned to run),
  each board PO for the job (**Board PO 123**, a link to the PO), a tooling badge when a new
  die or plate set is still to order or on order ("Die to order", "Die on order, due
  12/18/26", "Plates late") or its die or plates need repair ("Die ZZ-101 needs repair: Rule
  broken") with each **Tooling PO** for the job's item, an ink badge for each
  ink not in yet ("Ink to order: Reflex Blue", "Ink on order: Grey, due 03/14/27", "Ink late"),
  and the customer and item:
  the customer opens their page and the item number opens the item at the version the job was
  made to. A job that makes a sample is marked **Sample 1** (its number on the item).
- **Customer on stop** (red): what this job makes can't ship until accounts lift the stop. Ask before
  making more. Planning cards say it too.
- **Notices**: what needs doing before the job can go on, such as board not issued yet, or a
  red **Die ZZ-101 needs repair** warning when the die or plates its item uses are flagged for
  repair ([Flag a die or plate for repair](die-or-plate-repairs.md)). A
  sample's job shows the request's notes, and **See the request** opens Samples.
  - **Due …, but planned to finish on …** (red): its last step is planned after the job is due. Plan
    it sooner, or ask sales for another date.
  - **Reprint needed — earlier copy void** (red): the job changed after its sheet was
    printed (its item, quantity, due date or the order line's instructions); it says what. Press **Print job sheet** and take the old copy off the
    floor. It goes once the sheet is printed again.
  - **The order now takes …** (amber): the order line's quantity was changed and the job still makes
    the first one, because a job that has started isn't resized with its line. Press **Edit job**
    to change the job's quantity too; the notice goes once you do.
  - **The item has no …** (amber): its pieces, blank, board or route aren't on file, so the job
    sheet can't show them. See
    [Complete an item with something missing](../estimating/complete-an-old-item.md).
  - **The item and its job sheet don't agree** (amber): a die cut item with no die cutting step, or
    a die the size of two blanks on an item that says 1 out. **Open item** goes to where to put it
    right. The sheet prints the same words under **Check first**. RL One changes no figure by itself.
  - **Redo** (amber): the job makes again goods sent back on a return, or for a complaint, with
    links to it and to the job that made them first. The job and its planning cards say **Redo**.
  - **Quoted, but not on the route** (amber): a step from the quote had no machine, so planning
    can't see it. **Add to the route** puts it on the job and its item, until the job starts. See
    [Steps not on the route](../estimating/item-page.md#steps-not-on-the-route).
  - **This job is for ZZ100; ZZ100.1 is the latest approved version** (blue): **Switch to
    latest version** moves the job and its order line to it, or a lock says why it stays (it
    has started). See [Change an order line's item or version](../sales/change-a-line-item.md).
- **Running now**: any tablet timer on this job.
- **Tabs**: **Details** (below), **Documents** (files attached to the job), **Comments**,
  **History** (every change, who and when) and **Notes** (the job notes). A tab with something in
  it is tinted and shows how many; see [A record's tabs](../general/record-tabs.md).

On **Details**:

- **Facts**, in two columns as on the old screen: on the left the item (a link to it, with its
  version), account, style, length, width, depth and glue flap (inches); on the right the
  customer ref, customer, deliver to, board (grade and flute), supplier (or the stock sheet) and
  closure. Under them: Quantity, Booked to stock (with a bar), Due on, Order (or "Stock job" or
  "Sample 1"; once the order line has shipped, **Shipped on BOL 123** links each BOL), and Job
  sheet (printed, "To print", or "Reprint needed — earlier copy void").
- **Job status**: one table, a row for each stage of the job:
  - **Material in**: the board needed and issued ("500 needed + 5% = 525 sheets · 200 issued ·
    325 to issue"), with **Issue**.
  - **Each machine step**, in order, on one line: Seq, Machine, Step (the machine's name), Op
    (the operation code), Speed, Setup, Crew, To go (hours), Planned (the day, or "No date yet"; a lock means the day is locked.
    Press it to plan the step: see [Plan a step's day](#plan-a-steps-day) below), Planned qty,
    Issued / loaded (what has reached the step; amber when it can't be booked yet), **Bookable** (Yes, or No and why),
    Good booked, Scrap, Status (Complete, Running while a clock is on it, Started once something is booked, Planned, Not planned, Outwork) and **Done**, a
    tick box. **Book** books that step; the **…** menu changes it.
  - Some columns show only when a step has something in them: **Late** ("Behind plan" or "After
    due date"), **Suggested** (a day for a step with none), **Start by**, **Completed**, and
    **Turn** on a job of several steps, which always stays on screen (**▶ 2/3 Current** marks the one to run now, "3/3
    After ZZM1" the ones that wait for the step on ZZM1; hover for its number). A job with a supplier's step has **Supplier**,
    **PO**, **Due back** and **Sent**.
  - **Book to stock** (not on a sample's job): the job quantity against what is in stock, with
    **Book to stock** (**Assemble kits** on a kit).
  A step that doesn't fit its machine has a red note under its row, naming a machine it fits.
- **Special requirements**, which stay here because the work depends on them.
- **Board needed**: each board the job runs on (the box, a second component, a laminated box's
  inner sleeve) with its sheet size, the sheets the quantity needs (no overs) and their MSF,
  and a total when they are all one grade. These are the job sheet's figures: before the board
  is decided, the sheet ordered for the job, the same MSF Board to order proposes; once it is
  decided onto stock sheets, the stock sheets chosen.
- **Roll** (a job whose board grade is a roll grade): the roll it runs off, with the linear feet
  held for it, or **Pick roll** to choose one with the feet filled in. Booking the run takes the
  feet off the roll. Needs `production.edit` to pick. See
  [Pick the roll a job runs off](pick-a-jobs-roll.md).
- **Ink** (a job whose item names a plate in the register): each ink the plate's colours link
  to, and whether it is **In stock**, **On order** (with its PO), **Ink to order**, or already
  used on the job. **Book ink used** takes ink out of stock against the job, so it is in the
  job's material cost; return it from **Material issued**. Needs `production.book`. See
  [Ink](../purchasing-stock/ink.md).
- **Board POs and trim** (a job that needs board): the POs its sheets came from (**PO unknown**
  when not known), trim it used at $0, rack trim it used and leftovers moved to trim from it,
  with **Used rack trim** and **Move leftovers to trim**. See [Trim](../purchasing-stock/trim.md).
- **Customer's sheets**, on a labour-only job (its item names no board of ours, isn't bought in and
  isn't a kit): the sheets the customer has sent in for it, with **Receive sheets**. See
  [A customer's own sheets](../purchasing-stock/receive-goods.md#a-customers-own-sheets).
- **Cost so far** (only if you can see costs): material, labour, outwork, freight, duty and other
  supplier charges on what was bought for the job, and board planned against issued.
  A job put on stock sheets is planned on the stock sheets chosen for it. A yellow note
  says when board was issued from stock with no cost: it counts as $0.00, so the job's cost is too
  low.
- **Margin** (only if you can see both selling prices and costs): the **Selling value** of the order
  line, the **Quoted cost** and the **Actual cost** so far, each with its profit and margin %. It
  goes by what was ordered until the line has shipped in full, then by what shipped. Tax, order
  charges and freight are left out. Stock jobs, samples and a kit's components have none. A split
  job's costs count in the margin of the job it was split from. For many jobs at once, see [Gross profit by job](report-job-profit.md).
- **Outwork**: work suppliers do for this job.
- **Bookings**, **Material issued**, **Stock received** and **Pallets**, each a full-width table;
  one with nothing in it yet says so on one line ("Nothing booked yet"). Then **Leftover stock**
  once the job is closed, and **Reconciliations** once the job has been reconciled.
  A pallet with nothing left on it says **Shipped** while a shipment (or invoice) that took its goods
  stands, **Written off** when the close-out cleared it, otherwise **Empty**. Cancel the BOL and its
  pieces show on the pallet again, at its location.

## The buttons

What you see depends on your permissions and the job's state. Across the top are the ones the job
is likely to need now, with its **next step** in black: print the sheet, issue the board, book
production, book to stock, ship, then complete. Everything else you can do is under **More**.

| Button | What it does | Page |
| --- | --- | --- |
| More → Open item | Opens the item at the version the job was made to. A button of its own when you have nothing else under More | [An item's page](../estimating/item-page.md) |
| Print job sheet / Reprint job sheet | Opens the docket to print | [Print job sheets](print-job-sheets.md) |
| More → Mark sheet printed | Records the sheet as printed without printing | [Print job sheets](print-job-sheets.md) |
| Issue material (under More once the board is all issued) | Board from stock to the job | [Issue board](issue-board.md) |
| Book production | Good, scrap and hours on a step | [Book production](book-production.md) |
| Book to stock (Assemble kits on a kit); under More while nothing is waiting | Finished goods into stock | [Book to stock](book-to-stock.md) |
| More → Edit job, Re-plan dates, Cancel job | Change the job | [Edit, re-plan or cancel](edit-replan-cancel-a-job.md) |
| More → Put job on hold / Change hold reason; **Release job** in the red note | Stops it being started on the tablets | [Put a job on hold](hold-a-job.md) |
| More → Mark CAD ready / CAD not ready any more | Records that the job's CAD is done, with who and when | [CAD ready](#cad-ready) |
| More → Mark as rush / Not rush any more | Marks the order line and its jobs as going first | [Rush jobs](#rush-jobs) |
| More → New due date | Moves the order line and the job, with why | [New due date](#give-the-job-a-new-due-date) |
| More → Split job, Merge jobs | Moves part of a job nobody has started onto a job of its own, or puts such jobs back into one | [Split or merge jobs](split-and-merge-jobs.md) |
| More → Reconcile job | Planned against actual, and put stock and cost right | [Reconcile a job](reconcile-job.md) |
| Ship this order, in the "ready to ship" note | Opens Shipping with the order's lines picked | [Ship order lines](../despatch-finance/despatch-order-lines.md) |
| Send for board decision, in the note about its board | Asks purchasing where the board comes from | [Decide where board comes from](../purchasing-stock/decide-where-board-comes-from.md) |
| Complete job (under More until the order has shipped in full) / Close out / Reopen job | Finish or reopen it | [Complete a job](complete-a-job.md) |
| Book, Issue, Book to stock on a row | The same as the buttons at the top, for that step | [Book production](book-production.md) |
| A step's Planned date | Pick, type, lock or clear the step's day; **Open in Planning** | [Plan a step's day](#plan-a-steps-day) |
| Done tick on a step | Ticks the step complete, or back; the last step completes the job | [Change a job's route](change-a-job-route.md) |
| Add step, a step's … menu, the grip on a step | Change the route, or the order of its steps | [Change a job's route](change-a-job-route.md) |
| Print labels / Print labels ahead | Pallet labels | [Pallet labels](pallet-labels.md) |
| Split, on a row of Pallets | Puts some of a pallet's boxes on a new pallet; print both load tags | [Finished stock](../purchasing-stock/finished-stock.md) |
| Receive sheets, on Customer's sheets | Records the customer's own sheets for a labour-only job | [A customer's own sheets](../purchasing-stock/receive-goods.md#a-customers-own-sheets) |
| Used rack trim / Move leftovers to trim, on Board POs and trim | Records uncounted rack trim with its PO, or moves leftover sheets to trim at $0 | [Trim](../purchasing-stock/trim.md) |

## Rush jobs

**More** → **Mark as rush** puts a red **Rush** badge on the job. It shows on the planning board, the
tablets, the job sheet, the delivery board and the order line. **More** → **Not rush any more**
takes it off. Needs `production.edit`. For a job on an order it marks the whole order line, and for
a kit's component the whole kit; Sales can also set it on
[the line](../sales/change-order-details.md). It doesn't change the plan: move the steps yourself.

## CAD ready

**More** → **Mark CAD ready** puts a **CAD ready** badge on the job and on its cards on the
[planning board](planning-board.md). **CAD**, among the job's facts, says who marked it and when, or
**Not marked ready**. **More** → **CAD not ready any more** takes it off. Needs `production.edit` or
`estimating.edit` (Order desk, Production / Planning, Quoting, Sales, Manager, Admin).

It is only a mark: a job without it can still be planned, started and shipped, so leave it alone on a
box that needs no CAD. A job split off keeps the mark; giving the job another item clears it.

## Give the job a new due date

When the job can't make its date:

1. **More** → **New due date**. Needs `despatch.edit` (Order desk, Production / Planning, Warehouse
   / Shipping, Manager, Admin).
2. Pick the date, then **Why it moves**: Customer asked, Date was entered wrong, Board late,
   Machine down, No room in the plan, Die or plate not ready, Outside supplier late or Other.
3. Tick **Customer told** if they know. Add a **Note** if it helps.
4. Press **Save new date**. The order line and the job move together. Planned days stay:
   Production is told when a step is then planned after the new date.

The job then says "Promised 03/02/27, now 03/09/27 · Board late" and **Customer not told** until
somebody presses **Mark told**. On-time shipping still counts from the day first promised, unless
the customer asked for the new date or the old one was a mistake.

A line with [call-offs](../sales/call-offs.md) has no **New due date** here: move its deliveries on
[Delivery requirements](../despatch-finance/delivery-requirements.md). To change only the job's own
date, use [Edit job](edit-replan-cancel-a-job.md).

## Plan a step's day

Needs `production.edit` (Order desk, Production / Planning, Manager, Admin). Anyone else sees the
date as a link to the planning board.

1. In **Job status**, press the step's **Planned** date (or **No date yet**). A small calendar
   opens. Closed days are struck through; days already full are red.
2. Press a day, or type it in the box (`1/15` is enough: it takes the nearest year and shows it).
3. Tick **Lock this date** to keep it where it is when an earlier step moves.
4. Press **Save**. The planning board has the new day at once, and a day changed on the board
   shows here at once too.

**Clear date** takes the step off the plan, back to the planning board's drawer (it unlocks it
too). **Open in Planning** opens the planning board at the step's machine and day (its week, in
the calendar) with the job's cards ringed; a step with no date opens it with the job ringed in
the drawer.

What it tells you, without stopping you:

- the machine is **closed** that day (the step goes on its next working day), or **full** (the
  hours planned with this step are more than the machine's hours);
- the day has passed, or is **after the job is due**;
- the **board** isn't ordered yet, is late, or isn't due in until after that day.

If a later step is planned before the new day, it asks **Move later steps?**: **Move later
steps** puts each one on its machine's next working day after the step before (it lists the days,
in red when past the job's due date); **Only this step** leaves them where they are. Locked days
never move, and it says so. **Undo** in the message afterwards puts every step back.

## Good to know

- The heading shows the item's [item flags](../estimating/item-flags.md) by name beside the job's status.
- A yellow note says when board has not been issued: production and stock can't be booked yet.
- A note says how many made are waiting to go to stock, with a **Book to stock** button.
- "1,000 ready to ship" says how much on the job's own pallets its order still needs, with **Ship
  this order** if you create BOLs.
- A sample's job has no **Book to stock**: its boxes go to the customer, never into stock, and it
  shows how many are **Made** instead. Booking its last step complete finishes it. See
  [Request a sample](../estimating/request-a-sample.md).
- If the whole item is bought from a supplier, the page says so: there is nothing to plan or
  book, and the job completes when the goods are received.
- Costs show only to staff with `costs.view`.

## Coming from the old system

Replaces the job screen (`PCKt001ej`) and Job Status (`PCKt024`).

## Related

- [The Production list](production-list.md)
- [Change a job's route](change-a-job-route.md)
