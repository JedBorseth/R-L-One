---
title: Change or cancel a purchase order
summary: Edit a PO's header or lines, complete a line short, cancel a line or the whole PO, and unlock a printed PO.
screens: ["/purchasing/$poNo"]
roles: [purchasing, manager, admin]
---

# Change or cancel a purchase order

## Where

The PO's page. Needs `purchasing.edit` (Order desk, Purchasing, Manager, Admin).

## Change the header

Click **Edit** to change the **Supplier**, the **Order address**, **Deliver to** (Our works, or No
address: arranged with the supplier), the exchange rate (foreign POs) and **Notes** (they print on
the supplier's copy).
Click **Save**. On a US$ PO with no exchange rate, the Bank of Canada's latest rate is shown
under the field: click **Use it** to fill it in.

The **Supplier** can change until the PO is first sent. The lines keep their prices and part
numbers, so check them. A PO with board lines, or priced in another currency than the new supplier's,
must have its lines taken off first. Once sent, cancel the PO and raise a new one.

**Add standard note** beside **Notes** adds a note kept on Setup →
[Code tables](../general/code-tables.md) → Standard PO notes, after what is already there. The
button shows only when there is a standard note with text; Admin and Manager add the notes.
This is how a PO raised from another screen (board from
Board to order or **Order the board now**, rolls, kit parts, outwork) gets a standard note
before it is printed; once printed it is locked, so **Unlock** it first.

A sundry PO also has **Sales order**: the order it is bought for. Type another order's number
to move it, or clear the field to take the PO off the order. The order must exist. A PO
raised for a job (from **Send to a supplier**, or kit parts to order) has no Sales order
field: its lines stay with their job's order.

A back-to-back PO also offers **Customer's delivery address**: the supplier delivers to where
its sales order goes (the order's delivery address, or the customer's account address when the
order has none). The PO follows the order: if the order is moved to another address, the PO
shows and prints the new one. If the PO had already gone to the supplier, it says **Changed since
sent** with the old address and the new: tell them, then send it again or mark it as sent again. A
printed PO must be unlocked before **Deliver to** can be changed.

## Change a line

1. Open the line's menu (**Line actions**) and choose **Edit**.
2. Change the quantity, price, discount, due date or other fields, and **Save**. A board line
   for a job whose item has mill scores has **With mill scores**: untick it to order plain
   sheets ([with or without mill scores](order-board-with-or-without-mill-scores.md)). Board is
   ordered in whole sheets. A line that has a price needs one: type 0 for none. A board line's
   **Job** is the job its sheets are for (blank for stock sheets); the PO prints that job's
   [item code](board-po-item-codes.md) after the PO number. A **Due** date after that job runs says
   so as you type it, here and on **Add line**: "The job runs 12/23/26, before this."

Saving a complete line keeps it complete, unless you raise its quantity above what was
received, which reopens it.

## Complete or cancel a line

- **Complete**: closes a line that will get no more, for example one that came in short and the
  rest is not wanted. Confirm with **Complete line**. Tick **Ask the supplier for the …** only if you
  still want what didn't come: a [follow-up](supplier-follow-ups.md) then asks for it.
- **Cancel line**: cancels a line. Confirm with **Cancel line**.

## Cancel the whole PO

Click **Cancel PO** and confirm with **Cancel PO** (or **Keep PO**). Every line is cancelled, the supplier is
asked for nothing more, and the PO stays on record, marked Cancelled.

If goods have come in, say what happens to them:

- **Keep the goods that came**: they stay in stock and are still to be paid for. Their lines close at
  what came, and the rest is cancelled.
- **Cancel the receipt too**: the goods come out of stock again, as [cancelling the
  receipt](cancel-a-goods-receipt.md) does. It names the GRNs. Refused, with the reason, if one can't be
  cancelled: it is on a supplier invoice, or the goods are used. Needs `goods.receive`.

## Unlock a printed PO

A PO that has been printed or marked sent is locked: **Edit** and **Add line** disappear and
lines can't be edited (they can still be completed or cancelled, and goods can still be
received).

The job a sundry was bought for is the exception, as the supplier never sees it. Open the line's menu
and choose **Name a job** (or **Change job**), type the job number, or clear it, and press **Save**.
The PO stays locked and needn't be sent again. It works on a complete line too.

1. Click **Unlock** on the locked banner.
2. Confirm with **Unlock PO** (or **Keep locked**).
3. Make your changes, then print or send it again: it locks again.

The PO records who unlocked it and when.

## Good to know

- If someone else changes the PO while you have its details, charges or a line open, nothing is
  lost: their change comes into your form, and where you both changed the same thing you choose
  **Keep what I typed** or **Use theirs**.
- Changing a back-to-back sales line can change its PO line too, when you confirm it on the
  sales side; a PO line with goods received, or on a locked PO, is never changed from there.
- To clear out many old board lines at once, use [Delete board orders](delete-board-orders.md).

## Coming from the old system

Unlock replaces Unlock Printed PO (`PCKs016`): anyone who can edit POs can unlock, and it is
recorded.

## Related

- [A purchase order's page](purchase-order-page.md)
- [Send a PO](send-a-purchase-order.md)
