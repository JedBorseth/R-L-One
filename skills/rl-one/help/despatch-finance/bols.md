---
title: BOLs
summary: Every BOL, newest first, filtered by customer, status, order, dates or missing proof of delivery.
screens: ["/despatches"]
roles: [purchasing, manager, admin, sales, accounts, production, shopfloor, readonly]
---

# BOLs

The full list of despatches. Use it to find a BOL to reprint, chase a missing proof of
delivery or check what went to a customer.

## Where

Despatch and invoicing → **BOLs**. Needs `despatch.view`.

## What's on it

Columns: Note (the BOL number), Date, Customer, Lines, Quantity, Delivery (method and
carrier), Invoice, Invoice total (with `prices.view`), Status (Confirmed or Cancelled) and
Proof of delivery.

Filters: **Customer**, **Status**, **Sales order**, **From** / **To** dates, and **Proof of
delivery: Missing** for confirmed BOLs with no signed proof yet.

Click a BOL number to open [its page](bol-page.md).

## Good to know

- The Despatch screen's History tab shows the same BOLs in a quicker list with a side sheet.
- Line-by-line history with on-time results is on [Despatch history](despatch-history.md).

## Related

- [Proof of delivery](proof-of-delivery.md)
- [Print a BOL](print-a-bol.md)
