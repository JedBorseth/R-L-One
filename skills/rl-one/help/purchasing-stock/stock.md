---
title: Stock
summary: The stock list of finished goods, rolls and other items, and a part's page with its pallets and movements.
screens: ["/stock", "/stock/$partId"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Stock

Finished goods, rolls and other stocked items on every open pallet. Board sheets have their own
page, [Board stock](reorder-stock-sheets.md).

## Where

Stock → **Stock**. Needs `stock.view` (every role but Driver).

## The list

- Tiles: **Stock value** (costs only), **Below minimum** (or "All parts covered"), **Pallets on
  hand**, **Free stock** (free against allocated).
- **Below minimum** panel: free stock plus stock on order against each part's minimum. With
  costs, **Top parts by value**.
- Table: **Part**, **Type** (Finished, Roll, Other), **Customer**, **Status** (In stock, No
  stock, Below min), **On hand**, **Allocated**, **Free**, **Min**, and with costs **Unit value**
  and **Value**. Rolls show tons, pounds, MSF and linear feet.
- Search parts; filter by Type, Customer and Status.
- Click a row to open the part's sheet: its figures (**On hand**, **Allocated**, **Free**, **On
  order**, **Minimum**, Value), **Pallets** and **Recent movements**, with **Open full page**.

Buttons: **Board stock**, **New part** (`stock.edit`), **Adjust stock** (`stock.adjust`).

## A part's page

- **Stock**: on hand, **Allocated to jobs**, free, **On order**.
- **Part**: description, unit, cost, sheet size and area for board (width × length), roll width
  and basis weight for rolls, **Stock board** yes/no, **Sheet cost** (costs only).
- **Open pallets**: **Location**, **Type**, **Reference**, quantity, **Unit cost** (costs only),
  **Job** (or Free), **Created**. **All pallets of this part** opens [Pallets](pallets.md).
- **Recent movements**: **When**, **Type**, **Quantity**, **Reference**, **Reason**, **Stock
  after**. **Full stock audit** opens the [Stock audit](stock-audit.md).

Buttons, each shown only to those allowed:

| Button | See |
| --- | --- |
| **Adjust stock** | [Adjust stock](adjust-stock.md) (`stock.adjust`) |
| **Transfer** | [Transfer and allocate](transfer-and-allocate-stock.md) (`stock.edit`, free stock only) |
| **Allocate** | [Transfer and allocate](transfer-and-allocate-stock.md) (`stock.edit`) |
| **Edit part** | [Add or edit a stock part](add-or-edit-a-stock-part.md) (`stock.edit`) |
| **Recost items** | Board parts: recost the items made from this board (`costs.view`) |

## Good to know

- **Free** is on hand less what is allocated to jobs. A part is **Below min** when free plus on
  order is under its minimum.
- Stock values are each pallet's own unit cost.

## Coming from OrderlineBOX

Replaces spec stock (`PCKt001s`) and the stock enquiries.

## Related

- [Pallets](pallets.md)
- [Stock by location](stock-by-location.md)
- [Valuation and minimums](valuation-and-minimums.md)
