---
title: Inventory
summary: The stock list split by type (stock sheets, finish stock, rolls, trim, overrun, custom sheets, finish customer's product, other), and a part's page with its pallets and movements.
screens: ["/stock", "/stock/$partId"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Inventory

Everything on every open pallet, split by the types of stock the stock team keeps. To re-order
stock sheets by size, use [Board inventory](reorder-stock-sheets.md).

## Where

Inventory → **Inventory**. Needs `stock.view` (every role but Driver).

## Types of stock

Tabs above the list show one type at a time, each with its count. **All** shows every type.

| Tab | What it holds |
| --- | --- |
| **Stock sheets** | Stock-size board, kept for any job. |
| **Finish stock** | RL's own generic boxes, sold to any customer: the items of the [house account](../sales/edit-a-customer.md#the-house-account). |
| **Rolls** | Chipboard rolls. |
| **Trim** | Offcuts of board big enough to use again, kept by size like stock sheets. |
| **Overrun** | Finished goods a job made beyond its order, sent to stock when the job was closed out. |
| **Custom sheets** | Board bought for one job (not a stock size). |
| **Finish customer's product** | Boxes made to one customer's spec. |
| **Ink** | Ink colours, stock and customer ink; see [Ink](ink.md). |
| **Other** | Tape, pallets, sundries and kit parts. |
| **Warehouse use** | Parts ticked **Used in our warehouse** on **Edit part**, whatever their type: stock our own warehouse team uses ([Used in warehouse](used-in-warehouse.md)). A part here is on its own type's tab too. |

The tab is in the page's link (`/stock?type=overrun`), so a link opens on that tab. The search,
filters and sort stay as you switch tabs.

A finished part with overrun shows on two tabs: **Overrun** has only its overrun pallets, and
**Finish stock** or **Finish customer's product** has the rest of its stock. Overrun stays overrun
while it is on the same pallet, even when it is allocated to a new job. The part's sheet shows the
whole part, with an **overrun** badge and **Overrun** against those pallets.

## The list

- Tiles: **Stock value** (costs only: the same value as the
  [valuation](valuation-and-minimums.md) at the end of today, which it opens, with how many parts have no cost), **Below minimum** (or "All parts covered"), **Pallets on
  hand**, **Free stock** (free against allocated).
- **Below minimum** panel: free stock plus what is on order for stock against each part's minimum.
  With costs, **Top parts by value**.
- [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds the
  tiles and both panels away. The parts below minimum are still under **Status** › Below minimum
  in the list.
- Table: **Part**, **Size (W × L)** and **Grade** (board), **Description**, **Type** (the tab
  names above), **Customer**, **Status** (In stock, No stock, Below min), **On hand**,
  **Allocated**, **Free**, **Min**, and with costs **Unit value** and **Value**. Rolls show tons,
  with **Pounds**, **MSF** and **Linear ft** beside them.
- Search parts; filter by Type, Customer and Status. A size finds the sheet however you type it:
  `48x96`, `48 x 96`, `48 X 96` or `48 1/2 x 96`, width first. So does every other list's search box.
  Here the words can be in any order (`ECT32 48x96`), and a finished box is also found by what its
  customer calls it.
- Click a row to open the part's sheet: its figures (**On hand**, **Allocated**, **Free**, **On
  order**, **Minimum**, Value), **Pallets** and **Recent movements** (with who made each), with
  **Open full page**, **Adjust stock**, **Used in warehouse** (Finish stock and parts used in our
  warehouse), **Transfer**, **Allocate** and **Edit part**.

Buttons: **Board inventory**, **New part** (`stock.edit`), **Adjust stock** (`stock.adjust`).

## A part's page

- **Stock**: on hand, **Allocated to jobs**, free, **On order**.
- **Part**: description, unit, cost, sheet size and area for board (width × length), roll width
  and basis weight for rolls, **Type** (the tab it is under), **Used in our warehouse**,
  **Overrun** when some of its stock is, **Sheet cost** (costs only).
- **Open pallets**: **Location**, **Type**, **Reference**, quantity, **Unit cost** (costs only),
  **Job** (or Free), **Created**. **All pallets of this part** opens [Finished
  stock](finished-stock.md).
- **Recent movements**: **When**, **Pallet**, **Type**, **Reference**, **Reason**, **By** (who
  made it), **Adjustment** (how much it added or took away) and **Stock on hand** (the part's stock
  after it). **Full stock audit** opens the [Inventory audit](stock-audit.md).
- **Stocktakes**: every [stocktake](run-a-stocktake.md) that listed the part, newest first, one
  row for each location (the latest 50). **Stocktake** (its number, which opens it),
  **Description**, **Status** (Counting, Posted or Cancelled), **Location**, **Book**,
  **Counted** (or "Not counted"), **Variance**, **Last counted** (when and by whom) and
  **Posted** (when and by whom). The section is left out for a part no stocktake has listed.

Buttons, each shown only to those allowed:

| Button | See |
| --- | --- |
| **Adjust stock** | [Adjust stock](adjust-stock.md) (`stock.adjust`) |
| **Used in warehouse** | [Used in warehouse](used-in-warehouse.md): Finish stock and parts used in our warehouse (`stock.adjust`, free stock only) |
| **Transfer** | [Transfer and allocate](transfer-and-allocate-stock.md) (`stock.edit`, free stock only) |
| **Allocate** | [Transfer and allocate](transfer-and-allocate-stock.md) (`stock.edit`) |
| **Edit part** | [Add or edit a stock part](add-or-edit-a-stock-part.md) (`stock.edit`) |
| **Invoices** | The [invoice register](../despatch-finance/invoices.md) for this part only: every invoice and credit note with a line for it (`invoicing.view`) |
| **Recost items** | Board parts: recost the items made from this board (`costs.view`) |

## Good to know

- **Free** is on hand less what is allocated to jobs. A part is **Below min** when free plus on
  order for stock is under its minimum; stock on order for a job is that job's.
- Stock values are each pallet's own unit cost.
- A count that agreed with stock makes no movement, so **Stocktakes** on the part's page is
  where to see when a part was last counted and that it was found right. **Variance** there is
  what posting changed stock by. While the stocktake is still counting it is the count less the
  stock there now, and on a cancelled stocktake the count less the book. A line nobody counted
  that was posted as zero shows "Not counted" with the stock taken off as its variance.
- An item is finish stock because its customer is the house account. Its part appears with its
  first order, as any item's does. Make more of it with a
  [stock job](../production/raise-a-stock-job.md).

## Coming from the old system

Replaces spec stock (`PCKt001s`) and the stock enquiries. The old system has no Trim or Overrun
types; RL One adds them at the stock team's request. The old system's "stocked specs" of the
`STOCK` customer are **Finish stock**. A part's stocktake history (`PCKt001sa`) is **Stocktakes**
on the part's page.

## Related

- [Finished stock](finished-stock.md)
- [Inventory by location](stock-by-location.md)
- [Valuation and minimums](valuation-and-minimums.md)
