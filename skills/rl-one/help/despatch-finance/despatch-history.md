---
title: Shipping history
summary: What shipped, line by line, and whether each line went early, on time or late.
screens: ["/despatch/history"]
roles: [purchasing, manager, admin, sales, accounts, production, readonly]
---

# Shipping history

Every shipped line with its due date and on-time result. Use it to answer "when did that
go?" and to check on-time delivery (OTIF).

## Where

Delivery and invoicing → Shipping lists → **Shipping history**. Needs `despatch.view`.

## What's on it

**Shipped lines**: Shipped, BOL, Customer PO / order, Customer, Customer ref, Item, Due,
Quantity, Value (or Weight (lb)) and **On time** (Early, On time or Late, with how many days).

Above the table: "… lines: … early, … on time, … late · …% on or before the due date".

Filters: **Customer**, **Shipped from** / **To**, **Sales order**, **BOL**, **Style** (e.g.
0201), **Order by** (Date or Order), **Show** (Value or Weight), **Late only** and **Bought-in
only**.

## Good to know

- Due is the call-off instalment's date when there is one, else the order line's.
- Weight is the line's share of the BOL's net weight (gross if no net was keyed), by quantity;
  a BOL with no weight shows none.
- Without `prices.view` it shows weight only.

## Coming from the old system

Replaces Despatch History (`SOPe018`).

## Related

- [BOLs](bols.md)
