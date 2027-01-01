# Ink

Trello card "Ink: stock tracking and ordering". Ink used to go on a sundries PO with nothing
linking it to the plates or jobs that use it, so a shortage showed up at the press. RL One stocks
it, links it to plates, checks it when an order (and so a job) comes in, orders it and books it
against jobs. See also docs/departures.md, "Ink is stocked".

## Ink parts

Each ink colour is a stocked part: `parts.kind = 'other'` with an `ink_parts` row
(migration `20270206100000_ink_stock.sql`). Being an ordinary part, ink has pallets, goods in,
stocktakes, the movement ledger, valuation and the minimum stock list for free. Its stock
category is `ink`: Stock has an **Ink** tab.

- **Stock ink** is always kept, with a minimum (and an optional re-order level) on the part.
  GCMI 90 Black, GCMI 74 Red, GCMI 25 Green, Reflex Blue and Grey are added by the migration with
  no minimum, price or supplier: staff set those.
- **Customer ink** is bought for one customer's items as their jobs need it; it may name the
  customer, and has no minimum.

A new ink is **customer ink stocked in litres (LTR), bought in 20 litre pails** (Trello card
"make the ink default customer ink and measured in liters - we order in 20 litre pails"): the
add dialog starts there, and `upsertInk` stocks a new ink in litres unless told otherwise
(`DEFAULT_INK_UNIT`). Staff can still pick stock ink, pounds (LB) or kilograms (KG). Every amount
for the ink (minimum, usual amount per job, least to order, pail, price) is in its unit. An
ink's unit can't change while it has stock or is on order, so inks added before litres became
the default (the five stock inks are in pounds) keep their unit. Each ink also has:

- **Pail size** (`pail_size`, migration `20270209160251_ink_pail_size.sql`): what one pail
  holds, in the ink's unit; 0 = not bought in pails. A new ink in litres gets a 20 litre pail
  (`defaultPailSize`), one in pounds or kilograms none; the migration gave inks already in litres
  20. RL One does the pail arithmetic in one place, `inkPails`, `pailsToQty` and
  `roundUpToPails` in `packages/domain/src/Ink.ts`.
- **Used per job** (`job_qty`): what one job usually takes. Blank (0) when not known; then any ink
  on hand covers a job.
- **Order at least** (`order_qty`): the least to buy at once. An ink bought in pails is ordered
  in whole pails anyway, so at least one pail; this matters only for a bigger least.
- **Supplier** and **price on file**: the price is kept in `supplier_part_prices` for the
  supplier, per the ink's unit. Only staff with `costs.view` see or set it.

Screen: **Stock, Ink** (`/stock/ink`), `listInks` and `upsertInk`. Its **Pails** column shows
what is on hand as pails (50 L of 20 L pails is 2.5), and **Pails on order** shows what is on
order the same way.

## Plates and jobs

Print plates list their colours. **Inks** on Tooling, Printing plates links each colour to an
ink (`plate_inks`); a colour not linked yet suggests the ink of the same name. An item names its
plate by number (its print reference), so a job prints with the inks its plate's colours link
to (`listPlateInks`, `setPlateInks`).

A job **still needs an ink** while it is open or in progress and none of that ink has been
booked against it. For each ink (`inkSql.ts`, shared by every screen):

- **covered**: free stock covers its open jobs: at least jobs x usual amount, or any stock when
  no usual amount is set (`inkCovers`).
- **short for jobs** (Ink to order): free stock plus what is on order does not cover them.
- **waiting for an order**: free stock does not cover them but what is on order does.
- **below minimum** (stock ink): free plus on order is below the minimum, or at or below the
  re-order level.

Jobs are made when an order is entered, so an order for a printed item is checked at once. A
job whose ink is short shows **Ink to order: colour**; one waiting for a PO shows **Ink on order:
colour, due …** (or **late**). These ride on `jobBoardStatus` beside the board and tooling, so
they show on planning cards, the jobs list, the job page header and the tablet. The job page and
the tablet also have an **Ink** panel (`jobInks`) listing each ink and its state.

## Ordering

**Stock, Ink to order** (`/stock/ink-to-order`, `inkToOrder`) lists the inks short for jobs and
the stock inks below their minimum, by supplier. Each row shows, side by side, **on hand** (with
when it was last counted, and by whom), what the **jobs need**, what is **on order** and the
**amount to order**. The quantity proposed (`inkToOrderQty`) brings the ink up to what its open jobs need
plus, for stock ink, its minimum (or re-order level), less what is free and on order; at least
the least to order, and at least 1 when it is short with no usual amount set; rounded up to whole
pails for an ink bought in pails (30 L short is 2 pails, 40 L). The row shows the pails beside the
amount: the buyer types either, up or down, and the screen works out the other (3 pails = 60 L).

**Needed by** is the day the first job needs the ink: the day it is planned to run (its earliest
unfinished operation), else its due date (`inkNeededOn`). Clicking **Jobs need** shows every job.
When the buyer types a Due date for the PO that is after that day, Needed by turns red and a
warning under the list says the ink won't arrive in time.

The buyer ticks the inks, can **Add an ink** that isn't suggested (to top up an order), then
**Create ink PO** (`raiseInkOrder`) makes one sundry PO to that supplier, in the ink's unit (pails
x pail size, so goods in and costing stay in litres), at the price on file unless a price is
typed. Inks from different suppliers are in different sections, so each supplier gets its own PO.
Inks with no supplier on file are listed together and the buyer picks who to order them from; each
such ink then keeps that supplier. A sundry PO line for any stocked part takes the supplier's price
on file. The PO opens afterwards and can be changed until it is printed or sent. Once raised, the
ink is on order and drops off the list; if less was ordered than needed, the rest stays on it.
Goods in puts the ink in stock as for any part.

Waiting on you counts **Ink to order** (inks short for jobs) and **Ink below minimum** (stock ink
to re-order), both for `purchasing.edit`.

## Counting ink

The ink used on a job is a guess, so on hand drifts from what is on the shelf. On Ink to order,
the on hand in each row, and the **Count on hand** section below (every ink in use, suggested or
not), open a count (`countInk`, `stock.adjust`): full pails plus a part pail (none, 1/4, 1/2, 3/4;
`PART_PAILS`), and RL One works out the amount, or the amount in the ink's unit for an ink not
bought in pails. Saving replaces on hand at once, and the proposal updates.

- Less than on hand comes off free pallets oldest first, then pallets held for a job; more goes on
  the newest free pallet, or a new one at the last cost paid (else the price on file). Each change
  is an `adjustment` movement, reference "Ink count", whose reason reads "Ink count: was 40 litres,
  counted 10 litres", so the part's stock history has who, when, and the old and new amounts.
  Material already booked against jobs is left alone, so no job's cost changes.
- Every count is kept in `ink_counts` (migration `20270209171217_ink_counts.sql`), even one that
  finds what RL One had: it is the ink's **last counted**. An ink not counted in 30 days (Setup,
  Company, **Count ink every**; `inkCountDays`) is flagged **Count due**.
- A count is refused if on hand moved after it was typed (a booking, goods in): check and count
  again.

## Usage

**Book ink used** on the job's Ink panel (office or tablet) books ink against the job with
`issueMaterial`: stock comes off its pallets as a material issue, the job's Material cost
includes it at the ink's cost, and it can be returned from Material issued. Booking some of an ink
against a job means the job no longer needs it. Ink is left out of the job's "issued" sheet count.

## Not yet

- No printable ink count sheet.
- No estimate of ink per job from coverage and area: the usual amount per job is typed.
- Quote ink colours (Setup, Codes, ink) are not linked to ink parts.
- An item with no plate in the register has no inks; spec colours alone do not link to ink.
