---
title: Enter a sales order
summary: Take a customer's order for one or more items, each line with its own quantity, due date, price and job, and save it all at once.
screens: ["/orders/new", "/orders"]
roles: [sales, manager, admin]
---

# Enter a sales order

Take a customer's purchase order. Each line is one item with its own quantity, due date, price
and job (works order); the whole order is saved together or not at all.

## Where

Sales → Sales orders → **New order**. Also **New order** on a customer's record (the customer is
filled in), or from an item's page (the item is the first line). Needs `orders.edit` (Sales /
CSR, Manager, Admin).

## Steps

The order's details sit in one row at the top (Customer, Customer PO, Order date, Deliver to)
and the lines form a table under it, one row per line: #, Item, Quantity, Due date, Price,
Value, Last ordered.

1. **Customer**: pick the account (type part of its name or code). Its credit status, credit
   limit and cash account flag show underneath, and so do the customer's **standing
   instructions** (what applies to every order) when it has any. The house account is not
   offered: it never orders. Once there are lines, remove them to pick another customer.
2. **Customer PO**: their purchase order number. If the customer already has an order with it, a
   warning links to that order, so the same PO isn't entered twice. You can still save: one PO is
   sometimes two orders. **Ordered by** (optional) is which of their contacts placed it.
3. **Order date**: today by default. Prices are as of this date, and new lines are due from it.
4. **Deliver to**: starts as the customer's default delivery address, else the billing
   (account) address. Each choice shows its street and town; pick another of its delivery addresses if needed (the pin button beside
   it, **New address**, adds one). An address with its own price list is priced from that list.
5. **Special instructions**, if any, for this order only. What the customer wants on every
   order belongs in its standing instructions on the customer's record.
6. Press **Add line** and pick the item. The search covers the customer's approved and live items
   and the **Stock items** ("Item, part number, their reference or description…"), last ordered
   first, the customer's own before stock items. A match with no approved version is listed under
   **Not approved yet, so can't be ordered**: pick it to open the item in a new tab, approve it
   there, and it joins the list here.
7. On the line, type the **Quantity**. The **Due date** starts at the order date plus the sales
   [lead time](../general/lead-times.md) (with 0 days, the order date itself) and follows the
   order date until you type a date of its own. The price fills in (see
   [How an order line is priced](how-a-line-is-priced.md)); type over it if you agreed another
   price. **Last ordered** shows when the customer last ordered the item and at what price (hover
   for the order and any increases since); **Use $…** there puts the last price plus those
   increases on the line.
8. Add more lines the same way. The same item on another date is another line, with its own job.
9. Add **Charges** if needed (plates, dies, freight): **Add charge**, a description and value,
   and tick **Every shipment** for one billed on each shipment.
10. Check the totals and press **Enter order**.

The order opens as "Order … entered", listing each line with links to its item and job. From
there: **Order acknowledgement** (send it next:
[Send an order acknowledgement](order-acknowledgement.md)), **Print job sheet** (or **Print 3 job
sheets**: every line's, in one run), **Open order**, **Another for** the same customer, or **Order
for another customer**.

## A new item

**New item** beside **Add line** makes a new item for this customer without leaving the order:
a description, their reference, style and flute, and sizes, then **Create item**. The item
starts **Pending**, so it can't go on the order yet: a note under the lines links to it (it opens
in a new tab). Add its board, route and prices there and approve it
([Approve an item](../estimating/approve-an-item.md)); then **Add line** finds it. Needs
permission to create items.

## Send for a board decision

Under each line that makes a job is **Send for a board decision**: ticked, the job goes to
[Board decisions](../purchasing-stock/decide-where-board-comes-from.md), where someone chooses stock sheets or an
order and the supplier. For a kit, its components' jobs go. It starts ticked or not as
[Document numbers](../general/document-numbers.md) says. A job that isn't sent goes to Board to
order.

## More on a line

The arrow button at the end of a line opens the line's options. A dot on it means there is a
price choice to make. It shows:

- Where the price came from, and the other prices on file: **Use quoted break of …**, **Use
  customer price list …**, **Back to …** after typing a price, and **Roll back** for an
  increase (with `prices.edit`).

- **Rush**: goes before others; shown on the job, the plan, the tablets, the job sheet and the
  delivery board.
- **Order type**: Make & sell (the default), Make only, Sell from stock.
- **Plan date** (empty: the due date), **Line PO** (empty: the order's PO), **Delivery
  reference**, **Description on documents**.
- For a kit: **Use component stock on hand before making more**.
- **Board required**: when the board is wanted (empty: the job's first planned step).
- With `purchasing.edit`: **Order the board now** raises the job's board PO with the order
  (free sheets of the job's own size are held for it instead of bought);
  **Raise the supplier PO now** for a bought-in item.
- **Call-offs**: see [Schedule call-offs](call-offs.md).

## Good to know

- **On stop**: the account can't take the order unless Accounts has given a credit override for
  one order. Other credit statuses are shown and don't block.
- **Prospect**: convert it first; the page offers **Convert to customer**
  ([Convert a prospect](convert-a-prospect.md)).
- **No PO** for a customer that requires one: a warning shows; press **Enter order** again to
  save without it. The goods can be made and shipped, but the invoice can't be issued without
  the PO unless accounts give a reason ([Issue and post
  invoices](../despatch-finance/issue-and-post-invoices.md)).
- A **Stock item** badge marks RL's own generic boxes, the items of the
  [house account](edit-a-customer.md#the-house-account). Any customer can order them. The
  first time a customer orders one it is priced from the item's quoted breaks, and that price
  starts the customer's own price list for it; other customers' prices are not used. Free stock
  of it shows on the line ("… in stock"); use **Sell from stock** to sell that stock.
- Only approved and live items can be ordered. "This customer has no approved or live item"
  means an item must be approved first ([Approve an item](../estimating/approve-an-item.md)).
- A line below its minimum order value needs **Take the line below the minimum** ticked.
- Each line raises its own job (works order), which production plans from the due date.
- If one line is refused, nothing is saved and the line at fault says why.
- Leaving the page before entering the order throws it away (it asks first).

## Coming from the old system

Replaces Sales Order entry (`PCKt014`, its line screen `PCKt014a`) and Batch Order Entry
(`PCKt030`). RL One enters the header, lines and charges on one screen
([departures](../../../../docs/departures.md), "A whole order is entered at once, one
line per job").

## Related

- [How an order line is priced](how-a-line-is-priced.md)
- [A sales order](sales-order-record.md)
- [Add lines to an open order](add-lines-to-an-order.md)
