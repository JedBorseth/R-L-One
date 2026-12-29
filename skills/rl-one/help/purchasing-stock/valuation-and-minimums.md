---
title: Valuation and minimums
summary: Stock value as at any date, by part, and the parts below their minimum.
screens: ["/stock/valuation"]
roles: [purchasing, accounts, manager, admin, production, estimating, sales, shopfloor, readonly]
---

# Valuation and minimums

Stock value as at any date, and the parts below their minimum.

## Where

Inventory → **Inventory**, then the **Valuation and minimums** button. Needs `stock.view`. The valuation shows only with
`costs.view`; everyone else sees the minimums only.

## Stock valuation

1. Pick **As at** (today by default) and, optionally, the **Kind**.
2. **Stock valuation as at …** lists each **Part**, **Kind**, **Description**,
   **Quantity** and **Value**.

The value is rebuilt from the [stock audit](stock-audit.md) as at the end of that day, at each
pallet's own unit cost (what it was received, booked or adjusted at).

## Below minimum

Parts whose free stock plus what is on order for stock is below their minimum: **Part**, **Kind**,
**Minimum**, **Re-order**, **Physical**, **Free**, **On order** and **Shortfall**.

## Good to know

- For printable versions use the [stock valuation reports](stock-valuation-reports.md) and the
  [Minimum stock list](stock-reports.md).
- How RL values stock at month end is still an open question for the owner; until it is
  decided every valuation uses pallet cost.

## Coming from the old system

The old system valued finished stock at selling price, board cost or total spec cost (`PCKp016`);
RL One uses pallet cost for everything.

## Related

- [Set minimum stock](set-minimum-stock.md)
- [Inventory](stock.md)
