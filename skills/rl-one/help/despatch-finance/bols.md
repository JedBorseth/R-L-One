---
title: BOLs
summary: Every shipment, by BOL or line by line, filtered by customer, status, order, dates, missing proof of delivery, or late.
screens: ["/despatches"]
roles: [purchasing, manager, admin, sales, accounts, production, shopfloor, readonly]
---

# BOLs

Everything that has shipped. Use it to find a BOL to reprint, chase a missing proof of
delivery, answer "when did that go?" or check on-time delivery (OTIF).

## Where

Delivery and invoicing → **BOLs**, or **Past BOLs** at the top of Shipping. Needs
`despatch.view`.

## What's on it

The switch at the top right picks the view. Both take **Customer**, **Sales order** and the
dates, which stay as you switch.

**By BOL**, one row per BOL, newest first: BOL, Date, Customer, Lines, Quantity, Delivery
(method and carrier), Trip, Invoice, Invoice total (with `prices.view`), Status (Confirmed or
Cancelled) and Proof of delivery. **Search** finds part of a BOL or invoice number, or a
customer's code or name. Also filters by **Status** and **Proof of delivery: Missing**, for
confirmed BOLs with no signed proof yet. More rows load as you scroll. Click a row to open
[its page](bol-page.md).

**By shipped line**, one row per line shipped: Shipped, Due, BOL, Customer PO / order,
Customer, Customer ref, Item, Quantity, Value (or Weight (lb)) and **On time** (Early, On time
or Late, with how many days). Above the table: "… lines: … early, … on time, … late · …% on or
before the due date". Also filters by **BOL**, **Style** (e.g. 0201), **Late only** and
**Bought-in only**; **Order by** sorts by date, BOL or order, and **Show** picks value or weight.

## Good to know

- Due is the call-off instalment's date when there is one, else the order line's.
- Weight is the line's share of the BOL's net weight (gross if no net was keyed), by quantity;
  a BOL with no weight shows none.
- Without `prices.view` the shipped lines show weight only.
- This screen took over from Shipping history and the Shipping screen's History tab. Old links
  to Shipping history open the By shipped line view.

## Coming from the old system

Replaces Despatch History (`SOPe018`).

## Related

- [Proof of delivery](proof-of-delivery.md)
- [Print a BOL](print-a-bol.md)
