---
title: Roll stock
summary: Masonite and chipboard rolls in stock, by roll and by width, in tons, linear feet and square feet, with job demand.
screens: ["/stock/rolls"]
roles: [purchasing, manager, admin, production, shopfloor, estimating, accounts, readonly]
---

# Roll stock

Every roll in stock and, for each grade and width, the totals against the minimum on hand and
what open jobs still need. Purchasing buys in tons; jobs use linear feet or square feet.

## Where

Inventory → **Roll stock**. Needs `stock.view`.

## What it shows

- **By grade and width**: rolls, tons, pounds, linear feet and square feet on hand, what is on
  order, the feet **Held for jobs** (planned off rolls of the width and not yet used), the job
  demand in linear feet (what no roll holds yet), the minimum in rolls (from [Roll grades](roll-grades.md))
  and a status: **Below min** when on hand plus on order is under the minimum, **Demand over
  stock** when open jobs need more than on hand plus on order. "In all" under the table totals
  every width.
- **Rolls on hand**: one row per roll as weighed at goods in, with its weight in every unit,
  location, the **PO** it came in on (click it to open the PO), the day it came in (MM/DD/YY), the job it is allocated to, if any, and the feet
  **Held** on it by jobs that planned it, with their job numbers.
- **Job demand**: each open job on a roll grade, its sheet (width × length) and sheets, the
  stocked width that wastes least, how many sheets go across it, the linear feet the job takes
  (waste included), the waste %, the **Roll planned** on the job, and the linear feet still to
  use after what has been issued and what a planned roll holds.
  "(turned)" means the sheet's length runs across the roll; a directional grade is never turned.

## Use a roll on a job

Plan the roll on the job instead and booking the run takes the feet off it: see
[Pick the roll a job runs off](../production/pick-a-jobs-roll.md). **Use on job** is for
corrections and one-off use:

1. Click **Use on job** on the roll.
2. Type the **Job** number and the **Linear feet used**. The weight it takes off the roll shows
   underneath.
3. Click **Use on job**.

The roll's weight comes down, and the job is costed with that weight at the roll's cost per
pound (the price per ton paid ÷ 2,000). Needs `production.book`. It is a material issue: it
shows on the job, and can be reversed there.

## Good to know

- Rolls come into stock at goods in on a roll PO, one roll per pallet at its actual weight.
- A job counts as demand when its item's board grade is a roll grade's code.
- Feet held for a job count once: as held, not again as demand, so the truck to order doesn't
  order them twice. Using a planned roll on its job here marks the plan used.
- Feet planned past what a roll holds stay job demand, so the truck still orders them.
- Job demand needs the item's sheet size and the grade's widths; the **Best roll** column says
  when one is missing or no width fits.

## Coming from the old system

New in RL One: the old system had no roll stock.

## Related

- [Roll stock to order](roll-stock-to-order.md)
- [Pick the roll a job runs off](../production/pick-a-jobs-roll.md)
- [Roll grades](roll-grades.md)
- [Trace a board PO](trace-a-board-po.md)
- [Order chipboard rolls](order-chipboard-rolls.md)
