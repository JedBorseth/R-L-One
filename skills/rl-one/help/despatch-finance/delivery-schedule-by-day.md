---
title: Delivery schedule by day
summary: Ten working days of deliveries due, in one list by day with anything overdue first, and lines covered by stock shaded.
screens: ["/trips/by-day"]
roles: [purchasing, manager, admin, sales, production, readonly]
---

# Delivery schedule by day

The week and a half ahead at a glance, to print for the shipping office wall.

## Where

Trips → **By day** tab. Needs `despatch.view`.

## What's on it

Ten of the plant's working days from **From**, one list with a heading and totals for each day:
Due, Order, Customer, Zone, Customer PO, Item (its description under the number), Quantity,
Pallets, Where and Flags (Late, board flags). Until you pick a **From**, everything still owed from
before today comes first, under **Overdue**. Days with nothing due are named below the list. A line stock covers is shaded; stock goes to
the orders due first, so the same boxes never cover two. **Rep** and **Starred only** narrow it, and the star beside an order follows it
([Follow orders to delivery](../sales/follow-orders.md)). **Print** opens it as a PDF, a table a day, to print or download.

## Good to know

- A day works when the plant calendar (else the company's week) gives it hours.
- What a line has still to be [called off](../sales/call-offs.md) isn't here: it has no day yet.
- A line due on a day the plant is shut shows on the working day before.
- Post code colours from [Freight setup](freight-setup.md) show as a stripe down the row.

## Coming from the old system

Replaces Delivery Schedule By Day (`PCKe016`).

## Related

- [Delivery schedule](delivery-schedule.md)
