---
title: Customer returns
summary: The list of goods customers sent back against a BOL, restocked or scrapped, and whether they are credited yet.
screens: ["/returns", "/returns/$returnNo", "/returns/$returnNo/print"]
roles: [purchasing, manager, admin, accounts, sales, readonly]
---

# Customer returns

Every return recorded against a BOL: what came back, why, what happened to the goods and
whether the customer has been credited.

## Where

Delivery and invoicing → **Customer returns**. Needs `despatch.view`. **Record return** at the top,
for staff with `despatch.edit`, asks for the BOL and
[records a return](record-a-customer-return.md) on it.

## The list

Columns: Return, Returned on, Code, Customer, BOL, Items, Order / line, Quantity, Goods (Back to
stock, Scrapped or both), Scrapped value (with `costs.view`), Reason, Ships again, Credit note
(its number, "To credit" while it waits, or "Not needed") and Credit status. A return of several lines lists its items and orders
on one line; hover to see them all.

Filters: **Customer**, **Credit note** (Credited or To credit) and **From** / **To**.
"To credit" is accounts' to-do list, also counted as **Returns to credit** under
[Waiting on you](../general/waiting-on-you.md).

## One return

Click a return number. It shows the customer and BOL, Invoice, Returned on, Reason, Notes,
Restocked to, Ships again, Credit note, Total quantity, Scrapped value and Recorded, then the
lines (Order / line, Item, Description, Quantity, Goods, Made again by, Pallet, Unit cost and Value with
`costs.view`).

**Documents** keeps photos and the customer's letter, **Comments** what is said about it and
**History** who changed it ([A record's tabs](../general/record-tabs.md)).

Buttons:

- **Print returns note**: the returns note, with labels for restocked pallets.
- **Credit the return**: raise or link the credit note ([credit a return](credit-a-return.md)).
  Needs `invoices.credit` (Accounts, Manager, Admin); gone once credited, or
  once its goods came off an invoice not issued yet.
- **No credit needed…**: say why the customer isn't credited; it leaves the list. Taking the goods
  [off an invoice not issued yet](correct-a-pending-invoice.md#bill-only-what-arrived) does this by
  itself. **Needs a credit after all** puts it back. Needs `invoices.credit`.
- **Make them again**: raise the job for scrapped goods the customer still wants
  ([how](record-a-customer-return.md#raise-the-job-later)). Needs `orders.edit`; gone once a job
  makes them.
- **Cancel return**: undo a return
  [recorded by mistake](record-a-customer-return.md#recorded-by-mistake). Needs `despatch.edit`.
- **Raise complaint**: start a [complaint](../sales/complaints.md) with this return linked. Needs
  `orders.edit`.

A cancelled return stays listed with **Return cancelled** under Goods. It counts for nothing and
is left out of "To credit".

## Reasons

Damaged, Wrong item sent, Quality fault, Delivered too many, Not ordered, Other.

## Coming from the old system

The old system has no customer return, only a "Return Goods" tick on a manual credit (`PCKt013`).

## Related

- [Record a customer return](record-a-customer-return.md)
- [Credit a return](credit-a-return.md)
