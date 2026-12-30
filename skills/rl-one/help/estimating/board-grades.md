---
title: Board grades and supplier prices
summary: The board grades RL One knows, with their test, flute and weight, what each supplier charges for them in area bands for purchasing, and which supplier each grade is bought from first.
screens: ["/setup/materials"]
roles: [manager, admin, estimating, purchasing]
---

# Board grades and supplier prices

Every board grade on file (`ECT 32 C`, `200# B`) with its test and weight, and below them each
supplier's price for a grade. Items name their board from here, and board purchase orders price
from the supplier prices.

## Where

Setup → Board and styles → **Board grades**. Needs `setup.view` to look; the price figures need `costs.view`.
Adding and editing grades and their supplier prices need `rates.edit` (Quoting, Manager, Admin).

## Grades

Filters: **Search** (grade or description), **Flute**, **Include inactive**.

| Column | What it is |
| --- | --- |
| Grade | The grade as named (`ECT 32 C`). |
| Flute | Its flute. |
| Test | ECT (lb/in) or Mullen burst (lb/in²). |
| Board type | The kind of board. |
| Description | Free text. |
| Linerboard combination | What the mill makes it from, printed on its board POs ([Linerboard combination](linerboard-combination.md)). |
| lbs / MSF | Weight per 1,000 sq ft. |
| Status | Live or inactive. |

Click a grade to edit it; its **Prices** button shows only that grade's supplier prices below
(click again to show all).

Buttons: **New board grade** ([Add a board grade](add-a-board-grade.md)) and **Add standard
grades** (the ECT and burst grades RL quotes from, in one flute, ready-named).

## Supplier prices

What each supplier charges for a grade: up to 10 area bands per grade and supplier, price per
1,000 sq ft (MSF). Filter by **Supplier code**.

Columns: Grade, Supplier, Supplier ref, Currency, Contract, Transport, Price per MSF by area,
Status.

To add or change one, **Add supplier price** or click a row:

1. Pick the **Board grade**, type the **Supplier code** and the **Supplier's reference**.
2. Set **Currency**: the money the prices are in. It starts as the supplier's own currency. A
   price in another currency than the supplier's is converted when it goes on a PO. **Transport
   cost** is kept for reference.
3. Under **Price by order area**, add bands: **From ft²** and **Price / 1000 ft²**. The price
   for an order is the band its area falls in. **Add band** for more.
4. Tick **Contract prices** if agreed on a contract rather than taken from the supplier's list.
5. Untick **Active** to stop offering it; **Delete** removes it unless an item uses it.
6. **Save prices**.

## Preferred suppliers

Who board of a grade is bought from first. [Board to order](../purchasing-stock/board-to-order.md),
[board decisions](../purchasing-stock/decide-where-board-comes-from.md) and
[stock sheets](../purchasing-stock/reorder-stock-sheets.md) start with this supplier, marked
"(preferred supplier)", instead of the item's own supplier or the last one used. The buyer can
still pick another on the line. Quotes start at the same supplier, when its price book makes the
board, and say when another is cheaper.

1. Click **Add preferred supplier** (or a row, to change or **Remove** it).
2. Pick the **Board grade** (it names the flute) and **Buy from**: only suppliers with a price
   for the grade are listed.
3. For every sheet leave the sizes blank. For some sheets type **Width from / to** and
   **Length from / to** in inches; a blank one is no limit. Width and length are the order
   sheet's and never swap.
4. For some order sizes type **MSF from** and **MSF up to**. For one customer's board, pick them
   under **Only for customer**.
5. **Save**.

A customer's rule goes first, then one with sizes, then one with MSF, then the grade's rule for
every order. Two rules of the same kind can't cover the same sheets. **In use** says No when the
supplier no longer sells the grade: the rule is then passed over. Adding and changing preferred
suppliers need `setup.edit` (Manager, Admin).

## Good to know

- **Add supplier price** is refused for a supplier who already has a price for the grade: open that
  price to change it.
- These supplier prices are for **buying board** (purchase orders). Quotes and item costing price
  board from the price books on [Board prices](board-price-books.md) instead.
- To move many supplier prices by a % at once, use [Supplier price changes](supplier-price-changes.md);
  each replacement of a price's bands is kept with who, when and why.
- An item's board is "A mill" (a grade and supplier from here) or "Stock sheets" (a stock board part).
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Material Prices (`PCKm001`) and Adjust Material Prices (`PCKm011`), which kept no history.

## Related

- [Add a board grade](add-a-board-grade.md)
- [Linerboard combination](linerboard-combination.md)
- [Board price books](board-price-books.md)
