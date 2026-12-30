# Roll stock

Masonite and chipboard rolls (Trello card 72, filed by the owner): bought by the ton from a few
suppliers, a full truck (about 22 rolls) at a time, in several widths (36", 42", 48" and others),
and sheeted off for whatever sizes the orders need. Purchasing works in tons; production and
job demand work in linear feet or square feet. Roll parts, roll POs and receiving each roll by
weight came first ([quoting.md](quoting.md), "Chipboard rolls"); this adds the grades, the
stock view, job demand and the truck.

## Setup

- **Roll grades** (`roll_grades`, Setup → Roll grades): code (matched without regard to case
  to a roll part's `roll_grade` and to an item's board grade), basis weight in lb per 1,000 sq ft
  (`lb_per_msf`), caliper in points, directional (sheets follow the grain), supplier, active.
  Saving a grade copies its basis weight to every roll part of the grade, so every conversion
  uses the grade's figure. Nothing is seeded: staff enter the real grades.
- **Widths stocked** (`roll_grade_widths`): per grade, each width with the minimum on hand in
  rolls and a full roll's usual weight in pounds, which turns rolls into pounds to order.
- **Truck rules** (`roll_supplier_rules`): per supplier, a full truck in rolls (22 until set),
  and an optional maximum count and weight.

## Conversions

`packages/domain/src/Roll.ts`, shared by server and web. Tons are short tons (2,000 lb).

- sq ft = lb ÷ basis weight × 1,000
- linear ft = sq ft ÷ (width in ÷ 12)

## Job demand

`RollStockRepo.jobDemand` (`rollDemandJobs` in `rollDemand.ts`): open and in-progress jobs whose
item's board grade (its mill grade, or its stock sheet's) is an active roll grade. Converting a
chipboard partition or sheeter quote gives its item that grade ([quoting.md](quoting.md), "The roll
grade"). Board to order lists such a job until a roll is planned for it or issued to it.
`bestRollFit` lays the item's sheet across each
stocked width of the grade as many as fit, in rows down the roll, the sheet's width across and,
unless the grade is directional, turned; the fit that takes least board wins (then less trim,
then the narrower roll). The linear feet include the edge trim and a part row at the end. Roll
stock of the grade already issued to the job (material issues of its roll parts, in pounds)
comes off what is still to use.

The Material and Minimum stock lists' **Required** counts the same demand in pounds, on the roll a job
planned or else its best width (`rollNeeds` in `apps/server/src/stock/rollDemand.ts`). A roll keeps
the PO it was received on, so Trace a board PO works on a roll PO.

## The truck

`proposeTruck`: per stocked width, short = open demand + minimum − on hand − on order, in whole
rolls of the width's full-roll weight; shortages first, then one roll at a time to the width
with most use per roll already given it (issued in the last 90 days plus open demand; evenly
when nothing is used) until the truck holds a full truck, never past its maximum count or
weight. Shortages are never cut: a truck over its maximum is flagged. `raiseRollStockOrder`
raises one board PO per supplier, each width a `per_ton` line in pounds for general stock, at
the price typed or the last price paid for the roll, adding a roll part where none exists.
Goods in books each roll at its actual weight, one pallet each.

## Usage

A roll is used on a job from Roll stock in linear feet, converted to pounds at the roll's width
and basis weight and booked as a material issue (`issueMaterial`), so the roll's weight comes
down and the job is costed at the roll's cost per pound.

## Planning a job's roll

Trello card 99 (Mike): the roll a job is sheeted off is picked when the job is planned, on the
job page's **Roll** panel (`jobRolls`, `planJobRoll`, `removeJobRoll`, `setJobRollWaste`;
`apps/server/src/stock/jobRolls.ts`).

- **Plans** (`job_rolls`): each roll (pallet) picked for a job. While the job is open or in
  progress and the roll unused, the plan holds its linear feet on the roll. `lin_ft` is the
  planner's figure; null means worked out from the job at read time, so a change of quantity
  (or of the item's sheet) recalculates it.
- **The feet** (`planJobRolls` in `Roll.ts`): sheets across = roll width ÷ the sheet's size
  across, rounded down; cuts = sheets ÷ across, rounded up; linear feet = cuts × cut length ÷ 12,
  each way round unless the grade is directional (`rollFitAt`). The first roll carries the
  job's set-up waste (`works_orders.roll_waste_ft`, 0 until set). With several rolls, each but
  the last gives what it has free (its feet less other jobs' holds) and the last takes the rest;
  a roll planned past what it has free is flagged short. Sheets are order sheets
  ([sheet-sizes.md](sheet-sizes.md)), as roll demand counts them. Rolls of the grade already
  issued to the job, planned or not and less any returned, come first: the plans cover the
  sheets they left, and the set-up waste went with the first of them.
- **The roll to start with**: of the rolls of the grade in stock (not allocated to another job),
  the width whose fit takes least board (then less trim, then the narrower), and on it the
  oldest roll with the feet free, else the one with most free.
- **Using it**: `bookProduction` (and so batch bookings, the tablet and `bookProductionToStock`)
  issues every unused plan of the job before the board check, at the feet given in `rollUsed`
  or else the planned feet (0 drops the plan), capped at what the roll holds, and the issue
  marks the plan used with its feet and material issue. Any issue of a planned roll to its job,
  including **Use on job** on Roll stock, marks the plan used, so feet are never taken twice.
- **No double count**: Roll stock shows held feet per roll and per width. A job's remaining
  demand is its need less what is issued and what its plans hold; the truck and the
  "demand over stock" flag count held feet once, as demand against the stock that holds them. Feet planned past
  what the roll holds are held nowhere, so they stay the width's demand.
- A cancelled or complete job's plans hold nothing (its status is read, nothing is deleted), so
  reopening a job brings its hold back.

## Dashboard

`rollStockToOrder` in Waiting on you (`purchasing.edit`): grade widths below their minimum (on
hand plus on order) or with more open demand than on hand plus on order.
