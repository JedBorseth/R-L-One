---
title: Read stock valuations
summary: Material and finished stock valued as at any day, at pallet cost, rebuilt from the stock audit.
screens: ["/reports/material-stock-valuation", "/reports/finished-stock-valuation", "/stock/valuation"]
roles: [purchasing, accounts, manager, admin, estimating]
---

# Read stock valuations

What stock was worth at the end of a day. Every valuation uses each pallet's own unit cost (what
it was received, booked or adjusted at), rebuilt from the [stock audit](stock-audit.md), so any
past day can be run. All need `costs.view`.

## Material stock valuation

Reports → Inventory reports → **Material stock valuation**. Board, rolls and bought-in material on hand at the end
of a day.

1. Pick **As at**.
2. Optionally **Kind**, and **Include**: All material, Stock sheets only or Custom sheets only
   (board bought for one job).
3. Tick **List each pallet** for the detailed report (one row per pallet with its
   **Location**, **Reference** and **Unit cost**); otherwise each part shows its **Average cost**.
4. Read **Total value** and **Parts** at the top; print or download CSV.

## Finished stock valuation

Reports → Inventory reports → **Finished stock valuation** (the page is titled "Finished parts stock valuation").
Customers' finished stock on hand at the end of a day.

1. Pick **As at**, and optionally a customer and location.
2. Columns: **Customer**, **Part**, **Item**, **Quantity**, **Average cost**, **Value**, **Last
   movement**. **Total value** and **Parts** at the top.

Stock at a customer's own site is included: it is still RL's. The location is where the stock was
at the end of the day picked, not where it is now.

## On screen

Inventory → [Valuation and minimums](valuation-and-minimums.md) shows the same value per part as at
any date, next to the parts below their minimum.

## Good to know

- How RL values stock at month end is still an open question for the owner. Until it is
  decided, the valuations use the cost the system holds.
- A job's finished stock goes in at its cost price, adjusted by what the board issued to it
  actually cost a sheet.

## Coming from the old system

Replaces Finished Parts Valuation (`PCKp016`, which could value at selling price, board cost or
spec cost) and Material Valuation (`PCKp017`).

## Related

- [Stock lists](stock-reports.md)
