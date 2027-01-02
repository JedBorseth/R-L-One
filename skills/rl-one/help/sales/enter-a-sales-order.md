---
title: Enter a sales order
summary: Take a customer's order for one or more items, each line with its own quantity, due date, price and job, and save it all at once.
screens: ["/orders/new", "/orders"]
roles: [sales, manager, admin]
words: [reorder, repeat order, repeat an order, enter an order, new order, place an order, order again]
---

# Enter a sales order

Take a customer's purchase order. Each line is one item with its own quantity, due date, price
and job (works order); the whole order is saved together or not at all.

## Where

Sales → Sales orders → **New order**. Also **New order** on a customer's record (the customer is
filled in), from an item's page (the item is the first line), or **Repeat order** on an earlier
order ([below](#repeat-an-order)). Needs `orders.edit` (Sales / CSR, Order desk, Manager, Admin).

## Steps

The order's details sit in one row at the top (Customer, Customer PO, Required by, Deliver to)
and the lines form a table under it, one row per line: #, Item, Quantity, Due date, Price,
Value, Last ordered.

1. **Customer**: pick the account (type part of its name or code). Its credit status, credit
   limit and cash account flag show underneath, and so do the customer's **standing
   instructions** (what applies to every order) when it has any. The house account is not
   offered: it never orders. Once there are lines, remove them to pick another customer.
2. **Customer PO**: their purchase order number. If the customer already has an order with it, a
   warning links to that order, so the same PO isn't entered twice. You can still save: one PO is
   sometimes two orders. **Attach the customer's PO** keeps the file they sent (several if need be):
   it goes on the order's **Files** when you enter the order. **Ordered by** (optional) is which of their contacts placed it.
3. **Required by**: the day the customer wants the order. It fills in the **Due date** of every line;
   a line whose due date you type yourself keeps its own. Until you pick a date it is the order date
   plus the sales [lead time](../general/lead-times.md) (with 0 days, the order date itself), so
   check it on every order.
   **Order date**, in the row below, is the day the customer placed the order: today by default, and
   prices are as of it. Leave it on today unless the order came in earlier. A date after today shows a
   warning, and so does a **Required by** or a line's due date that has already passed; you can still save.
   "The plant is closed that day" is a hint that the date is a weekend, a holiday or another closed day,
   with the next day it is open. Keep the date if the customer wants it.
4. **Deliver to**: starts as the customer's default delivery address, else the billing
   (account) address. Each choice shows its street and town; pick another of its delivery addresses if needed (the pin button beside
   it, **New address**, adds one). An address with its own price list is priced from that list.
5. **Special instructions**, if any, for this order only. What the customer wants on every
   order belongs in its standing instructions on the customer's record.
6. The order starts with one empty line. Type in its item box and pick the item; you can type the
   quantity and due date first if you like. The search covers the customer's approved and live items
   and the **Stock items** ("Item, part number, their reference or description…"), last ordered
   first, the customer's own before stock items. **Enter** takes the highlighted match: the item whose
   number or customer ref you typed in full, else the first. You can press it before the list has
   loaded. A match with no approved version is listed under
   **Not approved yet, so can't be ordered**: pick it to set it up beside the order and approve it,
   and it goes on the order ([A new item](#a-new-item)). If you can't approve items, picking it puts
   it on a line of its own: type the quantity and due date, and click **Ask for approval**
   ([Ask a colleague](../general/ask-a-colleague.md)). The line says who was asked and when, and becomes
   an ordinary line by itself once the item is approved. The order can't be entered while such a line
   waits: remove the line to enter the rest now, and add it later.
7. If some of the item is already in stock, the line says how many and offers **Sell from stock**: the
   line then sells that stock, with no job and no board to order. **Make them instead** goes back.
8. On the line, type the **Quantity**. The **Due date** follows **Required by** at the
   top until you type a date of its own. The price fills in (see
   [How an order line is priced](how-a-line-is-priced.md)); type over it if you agreed another
   price. One [below the quoted price](how-a-line-is-priced.md#below-the-quoted-price) asks why. **Last ordered** shows when the customer last ordered the item and at what price (hover
   for the order and any increases since); **Use $…** there puts the last price plus those
   increases on the line.
   Under the line, **Price per pallet** starts at the item's price, in the order's currency, with
   about how many pallets it makes. For a US dollar customer it also says where the price is
   from: the item's Canadian price at the exchange rate, or the standard US$ price per pallet when
   one is set ([Quoting rates](../estimating/quoting-rates.md)). With `prices.edit` (Order desk, Manager, Admin) you can type
   another for this order, such as 12 for US$12: it is not converted, and the item keeps its own.
   0 is free, blank is no pallet charge.
   Under the line, **Past problems** lists this customer's complaints, bad returns and redo jobs for
   the item, newest first, each a link that opens in a new tab. **Notes on job …** are the notes on
   the item's last job, such as a correction to make next time.
   **Below the first break of …: check the price** means nobody quoted so few.
9. Press **Add line**, under the lines, for each one more. The same item on another date, or to another ship-to, is another
   line, with its own job. Its lines share a price break
   ([Split deliveries](how-a-line-is-priced.md#good-to-know)).
10. Add **Charges** if needed (plates, dies, freight): **Add charge**, a description and value,
   and tick **Every shipment** for one billed on each shipment. **Work out freight** proposes the
   freight from the rate card ([Order charges](order-charges.md)).
11. Check the totals and press **Enter order**. A quantity, price or charge far outside what this item
    has been before is shown back: [Is that right?](#is-that-right)

The order opens as "Order … entered", listing each line with links to its item and job. From
there: **Order acknowledgement** (send it next:
[Send an order acknowledgement](order-acknowledgement.md)), its **Files** (add the customer's PO here
if you didn't on the form), **Print job sheet** (or **Print 3 job
sheets**: every line's, in one run), **Open order**, **Another for** the same customer, or **Order
for another customer**.

## Is that right?

Saving an order, a purchase order or a quote with a number that looks like a slip asks **Is that
right?**, with the figures: "40,000 is 40 times the most ever ordered of ZZB1000, 1,000." Nothing is
saved yet.

- **Go back and change it** returns to the form with everything as you typed it.
- **Yes, save it** saves it as it is. You are asked once, however many lines are in the question.

It asks about a quantity (above 5,000) or a price more than 10 times the highest before, a line over $250,000, a
single charge over $25,000, and a quantity over 100,000 or a price each over $1,000 on something never
ordered. On a quote or an item it also asks about more pieces a sheet than the
sheet can hold. Changing a date or a PO number on a big line doesn't ask again. A number too big to be meant
at all (a quantity over 10,000,000) is refused at the box, which says the most it takes.

## Repeat an order

1. Open the earlier order (from Sales orders, or the customer's Orders tab) and press **Repeat
   order**. Any order will do: open, complete or cancelled.
2. Tick the lines to order again and press **Repeat … lines**. An order of one line skips this.
3. Order entry opens with those lines: the item, quantity, order type, description, ship-to and
   instructions (exact quantity, disposable pallets, V on flats) of each, and the order's own **Deliver to** while that address is still in use.
4. Change the quantities, pick **Required by**, type the new **Customer PO**, and press **Enter order**.

Prices are today's, worked out like any other line's; the old price is not copied. Due dates start
from today's lead time. The old PO, special instructions, charges and call-offs are not copied. An
item with no approved or live version can't be ordered, so its line is left out and named above the
lines.

## A new item

**New item** beside **Add line** makes a new item for this customer without leaving the order:
a description, their reference, style and flute, and sizes, then **Create item**. The item
starts **Pending**, so it can't go on the order yet. A panel opens beside the order with what it
still needs: set its board, price breaks and route there and **Approve** it, or ask for its approval
([Approve an item](../estimating/approve-an-item.md)). Once it is approved it goes on the order as a
line, ready for its quantity, and what you had typed is still there. Close the panel to finish
later: a note under the lines says what the order is waiting for, **Set up …** opens the panel
again, and the cross leaves the item off. If someone else approves it while the order is open, it
joins just the same. **Enter order** saves without the items in that note. Creating an item needs
permission to create items; approving it, permission to approve prices.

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
- **Exact quantity**: ship no more than ordered, with no over/under allowance. It prints on the job
  sheet and the acknowledgement.
- **Disposable pallets**: prints on the job sheet, the acknowledgement and the BOL.
- **V on flats**: prints on the job sheet.
- **Order type**: Make & sell (the default), Make only, Sell from stock.
- **Plan date** (empty: the due date), **Line PO** (empty: the order's PO), **Delivery
  reference**, **Description on documents**.
- **Ship to**: **Same as the order**, or another of the customer's addresses for this line. It is
  priced as delivered there, and ships on a BOL of its own: one BOL per address.
- For a kit: **Use component stock on hand before making more**.
- **Board required**: when the board is wanted (empty: the job's first planned step).
- With `purchasing.edit`: **Order the board now** raises the job's board PO with the order
  (free sheets of the job's own size are held for it instead of bought), at the supplier's price on
  file or the last one paid them. The page after saving says the PO and its price. With no price
  known it says so, there and on the order, and the PO prints "Price to be confirmed" until somebody
  sets one (staff who see costs);
  **Raise the supplier PO now** for a bought-in item.
- **Call-offs**: see [Schedule call-offs](call-offs.md).

## Good to know

- **On stop**: the account can't take the order unless Accounts has given a credit override for
  one order. A **Pro forma** account's order is taken, but may have to be
  [paid for before it ships](orders-paid-before-shipping.md): the entry screen says so. Other credit
  statuses are shown and don't block.
- **Prospect**: convert it first; the page offers **Convert to customer**
  ([Convert a prospect](convert-a-prospect.md)).
- **No PO** for a customer that requires one: a warning shows; press **Enter order** again to
  save without it. The goods can be made and shipped, but the invoice can't be issued without
  the PO unless accounts give a reason ([Issue and post
  invoices](../despatch-finance/issue-and-post-invoices.md)).
- A **Stock item** badge marks RL's own generic boxes, the items of the
  [house account](edit-a-customer.md#the-house-account). Any customer can order them. The
  first time a customer orders one it is priced from the item's quoted breaks; other customers'
  prices are not used. Free stock
  of it shows on the line ("… in stock"); use **Sell from stock** to sell that stock.
- **Already in stock**: when some of the item is in stock and held for no job, the line says how many
  ("750 in stock, held for no job"). If that covers the quantity, **Sell from stock** sells it and
  raises no job; **Make them instead** goes back to making them. If it doesn't, the line makes them
  all: enter fewer to make, and sell the stock on a line of its own. The number doesn't take off
  what other orders are due to sell from stock.
- Only approved and live items can be ordered. "This customer has no approved or live item"
  means an item must be approved first ([Approve an item](../estimating/approve-an-item.md)).
- An amber note on a line says its item has no pieces, blank, board or route on file, so its job
  can't show it. You can still enter the order; **Complete the item** opens it
  ([Complete an item with something missing](../estimating/complete-an-old-item.md)).
- **Description on documents** holds 200 characters. It counts them as you get near, and says so
  when it is full.
- A line shows its item's minimum order, lead time and how often it is ordered, when the
  [item](../estimating/item-page.md) has them. Under the minimum order it warns, and takes the line.
- A line below its minimum order value needs **Take the line below the minimum** ticked.
- Each line raises its own job (works order), which production plans from the due date.
- If one line is refused, nothing is saved and the line at fault says why.
- If the order is entered but a file didn't upload, the next page says which. Upload it again there.
- Leaving the page before entering the order throws it away. It asks first, even when all you have
  typed is the PO or the instructions.
- By keyboard: once you pick the customer, the cursor goes on to **Customer PO**.

## Coming from the old system

Replaces Sales Order entry (`PCKt014`, its line screen `PCKt014a`) and Batch Order Entry
(`PCKt030`). RL One enters the header, lines and charges on one screen
([departures](../../../../docs/departures.md), "A whole order is entered at once, one
line per job").

## Related

- [How an order line is priced](how-a-line-is-priced.md)
- [A sales order](sales-order-record.md)
- [Add lines to an open order](add-lines-to-an-order.md)
