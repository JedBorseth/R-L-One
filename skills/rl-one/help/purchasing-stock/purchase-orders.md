---
title: Purchase orders
summary: The purchase order list: what is open, due and overdue, value on order, and where new POs start.
screens: ["/purchasing", "/purchase-orders", "/purchase-orders/$poNo"]
roles: [purchasing, manager, admin, accounts, estimating, sales, production, readonly]
---

# Purchase orders

Board, sundries, stocked products and back-to-back orders placed with suppliers.

## Where

Purchasing → **Purchase orders** (type `po` in the command menu). Needs `purchasing.view`. Old
`/purchase-orders` links open this page.

## What it shows

- Tiles: **Open purchase orders** (and lines to receive), **Value on order** (costs only),
  **Due this week**, and **Overdue lines** (on how many orders: chase those suppliers).
- With costs: an **Arriving** chart (value still to receive by when it is due: Overdue, This
  week, Next week, In 2–4 weeks, Later, No date) and **On order by supplier** (largest balances).
- [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds the
  tiles and charts away.
- The table: **PO**, **Supplier**, **Type**, **Ordered**, **Due**, **Lines**, **Value** (costs
  only), **Status**. **Account** (the supplier code) can be switched on.
- It opens on **Open** and **Part received** orders. Use the Status filter for **Complete** or
  **Cancelled**, and the Type filter for Board, Sundry, Stocked product or Back-to-back.
- Search by PO number or supplier. Click a row to open the [PO's page](purchase-order-page.md).

## Buttons

- **New PO**: sundries, stocked products or stock board sheets.
  See [Raise a purchase order](raise-a-purchase-order.md).
- **New roll PO**: chipboard rolls for stock. See [Order chipboard rolls](order-chipboard-rolls.md).
- **Back-to-back order**: a sales order and its PO together.
  See [Back-to-back order](back-to-back-order.md).

New PO and New roll PO need `purchasing.edit`; Back-to-back order also needs `orders.edit`.

## Good to know

- Board for a job is not raised here: use [Board to order](board-to-order.md) or a
  [board decision](decide-where-board-comes-from.md).
- A status of **Part received** means an open PO with some goods in.
- A **Follow up** flag on a PO means something to take up with the supplier
  ([Supplier follow-ups](supplier-follow-ups.md)).

## Related

- [PO order book](po-order-book.md): line by line, with acknowledgements
- [PO chase list](chase-late-purchase-orders.md)
- [Outstanding purchase orders report](purchasing-reports.md)
