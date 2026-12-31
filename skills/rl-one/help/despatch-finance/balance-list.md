---
title: Print a balance list
summary: For one customer, print what goes now and what each line still owes after it.
screens: ["/despatch/balance-list"]
roles: [purchasing, manager, admin, sales, readonly]
---

# Print a balance list

A one-page sheet for a customer (or the warehouse) showing what is going and the balance still
owed on each line. Nothing is saved.

## Where

Delivery and invoicing → Shipping lists → **Balance list**. Needs `despatch.view`.

## Steps

1. **Customer**: pick one (ZZACME).
2. **Delivery address**: All addresses, Account address, or one delivery address.
3. **Due by**: lines due by this date are listed, stock or not.
4. Tick the lines that go, and change each one's **Ship qty** if needed. It starts at what is **In
   stock** for the line, so a line not made yet starts at 0; two lines of one item share its stock,
   the ticked ones first. Each line shows its
   call-off (when any line has one), Customer PO, Deliver to, Item, Customer ref and Description;
   its order number opens the order.
5. Click **Print balance list**. The list opens as a PDF to **Print** or **Download PDF**; a long
   list runs onto a second page, headings repeated.

The sheet shows Customer, Deliver to, Due by and Printed, then for each line: Due, Order /
line, Customer PO, Customer ref, Item, **Required**, **Ship** and **Balance**.

## Good to know

- Printing changes nothing: make the BOL on the [Shipping screen](despatch-screen.md).
- "Pick a customer" shows until a customer is chosen; "Nothing outstanding" when there is
  nothing due by that date.

## Coming from the old system

Replaces Balance List (`PCKt031`).

## Related

- [Part shipments and over/under](part-shipments-and-over-under.md)
