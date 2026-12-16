---
title: Stock by location (Location stock and Located stock)
summary: Each part's stock summed per location, and stock per warehouse bin with the oldest pallet.
screens: ["/stock/locations", "/stock/located"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Stock by location

Two views of where stock is. Both need `stock.view`.

## Location stock

Stock → **Location stock**. Physical stock of each part at each location, allocated to jobs and
free.

- Filters: **Stock** (finished or material), location, customer, and **Part** (part number
  or description).
- Columns: **Part**, **Description**, **Kind**, **Customer**, **Location**, **Pallets**,
  **Physical**, **Allocated**, **Free**, **Unit**.
- **Every pallet** opens [Pallets](pallets.md).

## Located stock

Stock → **Located stock**. Stock in each warehouse bin: warehouse, then location, then part.
Locations at a customer's own site are marked.

- Filters: **Stock** (finished or material), **Warehouse** and location.
- Columns: **Warehouse**, **Location**, **Part**, **Description**, **Kind**, **Customer**,
  **Pallets**, **Physical**, **Allocated**, **Free**, **Unit**, **Oldest pallet**.
- **Customer location stock** opens [Customer location stock](customer-location-stock.md).

## Good to know

- Locations and warehouses are set up on Setup → Code tables.
- A new pallet made by an adjustment starts at your default location, else your default cost
  centre's.

## Coming from OrderlineBOX

Location Stock replaces `PCKp046`; Located stock replaces `PCKp078`.

## Related

- [Pallets](pallets.md)
- [Stock](stock.md)
