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

`RollStockRepo.jobDemand`: open and in-progress jobs whose item's board grade (its mill grade,
or its stock sheet's) is an active roll grade. `bestRollFit` lays the item's sheet across each
stocked width of the grade as many as fit, in rows down the roll, the sheet's width across and,
unless the grade is directional, turned; the fit that takes least board wins (then less trim,
then the narrower roll). The linear feet include the edge trim and a part row at the end. Roll
stock of the grade already issued to the job (material issues of its roll parts, in pounds)
comes off what is still to use.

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

## Dashboard

`rollStockToOrder` in Waiting on you (`purchasing.edit`): grade widths below their minimum (on
hand plus on order) or with more open demand than on hand plus on order.

## Not built

- Picking which roll a job's sheets come off when the job is planned; usage is booked by hand.
