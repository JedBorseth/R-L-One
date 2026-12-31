---
title: Inventory by location
summary: Where stock is, added up from its pallets: each part's stock at each location, or warehouse by warehouse and bin by bin with the oldest pallet. Downloads as CSV and prints.
screens: ["/stock/locations"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Inventory by location

Where stock is, added up from its pallets. Inventory → **Finished stock**, then the
**By location** tab. Needs `stock.view`.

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

Click a location to see its pallets of that part on [Finished stock](finished-stock.md).

Every row that matches is listed, however many there are. A long list arrives a page at a
time: the line over the table says how many rows have come so far, then the total.

## Download and print

The line over the table says which view and filters the list is for, and how many rows it has.

- **Download CSV** saves the view you are on as a file for Excel: the columns on screen, every
  row. The warehouse bin file has an **At customer** column with the customer whose site the
  location is. The file is named for the view and today's date.
- **Print** opens the table as a landscape PDF, with that line and the date above it, to
  **Print** or **Download PDF**. Board is named by its grade and size in inches, where the file
  has its part number. It has the CSV's columns, so a column the screen left out to
  fit is still printed.

Both wait until the whole list has loaded.

## Buttons

- **Finished stock** opens [Finished stock](finished-stock.md).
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

- [Finished stock](finished-stock.md)
- [Inventory](stock.md)
- [Adjust stock](adjust-stock.md)
