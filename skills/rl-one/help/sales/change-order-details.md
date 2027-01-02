---
title: Change an order's PO, delivery or line details
summary: Correct the customer's PO, the order date, where an order is delivered and its special instructions, or a line's own PO, delivery reference, description and flags.
screens: ["/orders/$orderNo"]
roles: [sales, manager, admin]
---

# Change an order's PO, delivery or line details

Fix what an order says without touching quantities or prices: the customer's PO when it arrives
late, a new delivery address, or what a line prints on documents.

## Where

Sales → Sales orders → the order. Needs `orders.edit` (Sales / CSR, Order desk, Manager, Admin). Not
on a cancelled order.

## The customer's PO

1. In **Details**, press the pencil beside **Customer PO**.
2. Type their purchase order number, or clear it. If another of the customer's orders has it, a
   warning links to that order.
3. When the order has shipped and its invoice isn't issued yet, **Also put it on invoice …** is
   ticked. Leave it ticked for the PO to go on those invoices too.
4. Press **Save PO**.

It is copied onto the open lines and printed on the acknowledgement, job sheets, BOLs and
invoices raised from now on. On an invoice not issued yet it fills in a missing PO, or replaces
the order's old one; another PO already there is left alone. On an issued invoice, accounts
[amend it](../despatch-finance/amend-an-issued-invoice.md).

## Order date, delivery, who ordered and special instructions

1. In **Details**, press the pencil beside **Delivery**.
2. **Order date**: the day the customer placed it (a date after today shows a warning). It decides which prices on file the order is entered at; goods
   that ship on or after a price increase's date still bill the new price.
   With a new date, tick **Re-price the lines as of …** to put the open lines on the prices on file
   that day; otherwise they keep theirs. Prices typed by hand, rolled back or waiting for approval
   stay either way. The date can't change once any of the order has shipped, and the lines can't be
   re-priced once an invoice bills it.
3. **Deliver to**: the account address or one of its delivery addresses. If a supplier is taking the
   goods straight there, see [When a supplier delivers it](#when-a-supplier-delivers-it).
4. **Ordered by**: which of the customer's [contacts](customer-contacts.md) placed it. It prints on
   the acknowledgement, and the [proof of delivery](../despatch-finance/email-proof-of-delivery.md)
   goes to them when the delivery address has no email.
5. **Special instructions**: for this order. Shipping sees them when they make the BOL, on the
   delivery board and on the trip; the driver sees them on the stop; and they print on the
   acknowledgement, job sheet and BOL.
6. Press **Save**.

The address and instructions are used for what ships from now on. The lines keep their prices, even if the new address has
its own price list. A line with a **Ship to** of its own stays where it is.

## A line's details

1. Click the line and choose **Edit PO, ship-to or description…** (open lines only).
2. Change any of:
   - **Line PO**: the line's own PO, when the customer sent a separate one for it;
   - **Delivery reference** (a dock booking, their release number): printed on the
     acknowledgement, the BOL and the invoice;
   - **Ship to**: where this line goes when not where the order goes. **Same as the order** puts
     it back. The price stays as it is;
   - **Description on documents**;
   - **Price per pallet** (needs `orders.edit` and `prices.edit`: Order desk, Manager, Admin):
     in the order's currency, billed for the pallets each shipment uses; 0 for free, blank for no
     pallet charge (also **Edit pallet price** on the order's Charges panel);
   - **Flags**: **Exact quantity** (ship no more than ordered: no over/under allowance),
     **Disposable pallets**, **V on flats**, which print on the job sheet, and **Rush** (goes before others: shown on its job,
     the plan, the tablets, the job sheet and the delivery board; it moves no dates).
3. Press **Save**.

## Good to know

- Lines that ship to different addresses go on separate BOLs, one per address. The order's lines
  show **Ships to** when one of them has an address of its own.
- A line's own PO wins over the order's wherever the line is shown.
- Changing **Exact quantity**, **Disposable pallets** or **V on flats** voids a job sheet already
  printed and tells Production; print it again.
- These changes mark the acknowledgement **Changed since sent** when they change what it says.
- To change quantity, date or price, see [Amend an order line](amend-an-order-line.md).
- To put the order on another account, see
  [Change an order's customer](change-an-orders-customer.md).
- If someone else changes the order while you have one of these forms open, their change comes into
  it and what you typed stays. Where you both changed the same thing, choose **Keep what I typed**
  or **Use theirs**.
- **History** on the order shows every change with who made it.

## Coming from the old system

Replaces amending the header and line details on Sales Order (`PCKt014`, `PCKt014a`).

## When a supplier delivers it

When the order's supplier delivers straight to the customer (a back-to-back PO with **Deliver
to** on **Customer's delivery address**), the PO goes wherever the order goes. Change **Deliver
to** here and the PO shows and prints the new address.

If the PO was already sent, the supplier has the old address, and would take the goods there. Saving
says so, **A supplier has the old address**, with the PO to open; press **OK** to close it. The order
keeps a yellow line saying the same. Tell the supplier (or ask purchasing to), then
[send the PO again or mark it as sent again](../purchasing-stock/send-a-purchase-order.md): the line
goes. The same message comes when you change a line's **Ship to**, the order's customer, the
[delivery address](delivery-addresses.md) itself or the customer's own address, or make a BOL that
moves the order.

## Related

- [A sales order](sales-order-record.md)
- [Send an order acknowledgement](order-acknowledgement.md)
