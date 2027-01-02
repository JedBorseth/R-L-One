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
  **Due this week**, and **Overdue lines** (on how many orders; the link opens the
  [chase list](chase-late-purchase-orders.md) of the same lines).
- With costs: an **Arriving** chart (value still to receive by when it is expected: Overdue, This
  week, Next week, In 2–4 weeks, Later, No date) and **On order by supplier** (largest balances).
- Those figures are in Canadian dollars at each PO's exchange rate. A foreign PO with no rate
  entered is left out, and so is what a line with no price will cost: **Value on order** says how many
  of each.
- Due, overdue and arriving all go by the day a line is **expected**: the supplier's last date, or the due
  date when they gave none.
- [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds the
  tiles and charts away.
- The table: **PO**, **Supplier**, **Type**, **Ordered**, **Expected**, **Status**, **Sent**,
  **Lines**, **Value** (costs only). **Account** (the supplier code) can be switched on.
- **Value** says **No price** while nobody has put a price on any of the order's lines, and "+ 1
  with no price" after the value of one that is priced in part.
- **Sent** shows **Sent** and the date it was last marked sent, **Printed** and the date (marked
  printed from [Print board orders](print-board-orders.md), never marked sent), **Changed since
  sent** (unlocked and changed after it was sent, so the supplier has the old one), or **Not sent**.
  A PO brought over from the old system and not sent again from RL One shows a dash: it went
  from the old system, which kept no record of it.
- It opens on **Open** and **Part received** orders. Use the Status filter for **Complete** or
  **Cancelled**, the Type filter for Board, Sundry, Stocked product, Back-to-back or Tooling,
  and the Sent filter for **Not sent**, **Changed since sent**, **Printed** or **Sent**.
- Search by PO number, supplier, the supplier's own order number, job, item, board grade, size (48 x 96),
  description or delivery note number. Click a row to open the [PO's page](purchase-order-page.md).

## Buttons

- **New PO**: sundries, stocked products or stock board sheets.
  See [Raise a purchase order](raise-a-purchase-order.md).
- **New roll PO**: chipboard rolls for stock. See [Order chipboard rolls](order-chipboard-rolls.md).
- **Back-to-back order**: a sales order and its PO together.
  See [Back-to-back order](back-to-back-order.md).

- Tick POs and click **Print** to print them together, one PDF with each PO starting a new page
  ([the print run](print-board-orders.md#steps)). Up to 100 at once.
- Tick POs and click **Email suppliers** to
  [email several at once](send-a-purchase-order.md#email-several-pos), one email for each supplier.
  A cancelled PO can't be ticked. Emailing needs `purchasing.edit`, `costs.view` and `contacts.view`.

New PO and New roll PO need `purchasing.edit`; Back-to-back order also needs `orders.edit`.

## Good to know

- Board a job is short of is not raised here: use [Board to order](board-to-order.md) or a
  [board decision](decide-where-board-comes-from.md). Extra sheets for a job that has its board
  already (a remake) are: see
  [Extra sheets for a remake](raise-a-purchase-order.md#extra-sheets-for-a-remake).
- A status of **Part received** means an open PO with some goods in.
- The dashboard's **Sundry POs not sent** and **Tooling POs not sent** open this list filtered to
  open POs of that type that are **Not sent**. A PO drops off once it is
  [marked as sent](send-a-purchase-order.md).
- A **Follow up** flag on a PO means something to take up with the supplier
  ([Supplier follow-ups](supplier-follow-ups.md)).

## Related

- [PO order book](po-order-book.md): line by line, with acknowledgements
- [PO chase list](chase-late-purchase-orders.md)
- [Outstanding purchase orders report](purchasing-reports.md)
