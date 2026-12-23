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

Ink is weighed: a new ink is stocked in pounds (LB); it can be set to kilograms (KG) or litres
(LTR). Every amount for the ink (minimum, usual amount per job, least to order, price) is in that
unit. Each ink also has:

- **Used per job** (`job_qty`): what one job usually takes. Blank (0) when not known; then any ink
  on hand covers a job.
- **Order at least** (`order_qty`): the least to buy at once, a pail or drum.
- **Supplier** and **price on file**: the price is kept in `supplier_part_prices` for the
  supplier, per the ink's unit. Only staff with `costs.view` see or set it.

Screen: **Stock, Ink** (`/stock/ink`), `listInks` and `upsertInk`.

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
the stock inks below their minimum, by supplier, with the jobs waiting. The quantity proposed
(`inkToOrderQty`) brings the ink up to what its open jobs need plus, for stock ink, its minimum
(or re-order level), less what is free and on order; at least the least to order, and at least 1
when it is short with no usual amount set. The buyer unticks or edits, then **Raise ink PO**
(`raiseInkOrder`) makes one sundry PO to the supplier, in the ink's unit, at the price on file
unless a price is typed. A sundry PO line for any stocked part takes the supplier's price on file.
Goods in puts the ink in stock as for any part.

Waiting on you counts **Ink to order** (inks short for jobs) and **Ink below minimum** (stock ink
to re-order), both for `purchasing.edit`.

## Usage

**Book ink used** on the job's Ink panel (office or tablet) books ink against the job with
`issueMaterial`: stock comes off its pallets as a material issue, the job's Material cost
includes it at the ink's cost, and it can be returned from Material issued. Booking some of an ink
against a job means the job no longer needs it. Ink is left out of the job's "issued" sheet count.

## Not yet

- No estimate of ink per job from coverage and area: the usual amount per job is typed.
- Quote ink colours (Setup, Codes, ink) are not linked to ink parts.
- An item with no plate in the register has no inks; spec colours alone do not link to ink.
