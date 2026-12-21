---
title: Inventory by location
summary: Where stock is, added up from its pallets: each part's stock at each location, or warehouse by warehouse and bin by bin with the oldest pallet.
screens: ["/stock/locations"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Inventory by location

Where stock is, added up from its pallets. Inventory → **Inventory by location**. Needs `stock.view`.

This one screen replaces the old **Location stock** and **Located stock** screens; links to
Located stock open the **By warehouse bin** view.

## Two views

Switch with **By part** / **By warehouse bin** above the table.

- **By part**: each part's stock at each location, sorted by part. Use it to see where a part is.
- **By warehouse bin**: warehouse, then location (bin), then part, with the **Oldest pallet** in
  each bin. Use it to see what is in a bay, or what has sat longest. A location at a customer's
  own site is marked **At customer**.

## Filters

**Stock** (finished or material), location, customer and **Part** (part number or description)
work in both views. **Warehouse** is in the warehouse bin view.

## Columns

**Part**, **Description**, **Kind**, **Customer**, **Location**, **Pallets**, **Physical**,
**Allocated**, **Free**, **Unit**. The warehouse bin view adds **Warehouse** first and **Oldest
pallet** last.

Click a location to see its [pallets](pallets.md) of that part.

## Buttons

- **Every pallet** opens [Pallets](pallets.md).
- **Customer location inventory** opens [Customer location inventory](customer-location-stock.md).
- **Adjust stock** corrects a pallet ([Adjust stock](adjust-stock.md)). Without `stock.adjust`
  the page says who can instead.

## Good to know

- Locations and warehouses are set up on Setup → Code tables.
- A new pallet made by an adjustment starts at your default location, else your default cost
  centre's.

## Coming from the old system

**By part** replaces Location Stock (`PCKp046`); **By warehouse bin** replaces Located Stock
(`PCKp078`).

## Related

- [Pallets](pallets.md)
- [Inventory](stock.md)
- [Adjust stock](adjust-stock.md)
