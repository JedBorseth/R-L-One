---
title: Adjust stock
summary: Correct the stock on a pallet, change several pallets at once, or add new pallets, with a reason for the audit.
screens: ["/stock", "/stock/$partId", "/stock/movements", "/stock/pallets", "/stock/locations", "/stock/board"]
roles: [purchasing, manager, admin]
---

# Adjust stock

Correct what the book says when it doesn't match the floor: a miscount, damage written off,
stock found. Stock boxes our own warehouse team used go out with
[Used in warehouse](used-in-warehouse.md) instead, so they aren't counted as corrections. Every adjustment and its reason go into the [Inventory audit](stock-audit.md). For a
full count, run a [stocktake](run-a-stocktake.md) instead.

## Where

Needs `stock.adjust` (Purchasing / Stores, Manager, Admin). Without it there is no **Adjust
stock** button; the Stock list, a part's page and the other stock screens say "Adjusting stock
needs Purchasing / Stores, Manager or Admin" where it would be. Ask one of them.

- Inventory → **Adjust stock** (or **Adjust stock** on a part's sheet): one pallet at a time.
- **Adjust stock** on the [Inventory audit](stock-audit.md), [Pallets](pallets.md),
  [Inventory by location](stock-by-location.md) and Board inventory screens, and on the material and
  finished stock reports: the same one-pallet adjustment.
- ⌘K → type "adjust": the same, from any screen.
- A part's page → **Adjust stock**: every pallet of the part at once.

The Inventory audit only lists movements; you can't change stock from its rows. Use **Adjust stock**
at the top of it.

## One pallet (Stock list)

1. Click **Adjust stock** and choose the **Part**.
2. **Change**: **Add stock** or **Remove stock**, and the **Quantity**.
3. Choose the **Pallet**. Adding can go on a **New pallet**: give its **Location**, **Pallet
   reference** and, if it belongs to a job, **Allocate to job** (blank = free stock).
4. Optionally a **Reason code**, then the **Reason** (for example "Stock count found 40 more on
   the pallet").
5. Board and bought-in parts are shared stock: tick **Confirm shared stock adjustment**.
6. Click **Save adjustment**.

## Several pallets (part's page)

**Adjust pallet stock** lists each pallet with its location, reference and job.

1. Type a new quantity on any pallet (0 empties it). Pallets you don't type on are left alone. If
   stock moved on one after you typed, saving is refused: check it and type its quantity again.
2. To add pallets: **Pallets** (how many, 1–100), **Quantity on each**, **Location**,
   **Reference**, **Allocate to job**, and **Cost per unit** (costs only).
3. **Reason code** (optional) and **Reason** (for example "Recounted the bay").
4. Tick **Confirm shared stock adjustment** for board and bought-in parts.
5. Click **Save adjustment**. All of it saves, or none.

## Good to know

- The reason is typed, not picked from a list; it must say why (at least a few words).
- Damaged goods recorded at goods in stay in stock until you adjust them out (or
  [return them](return-goods-to-supplier.md)).
- Production / Planning can't adjust stock; they can transfer and allocate.

## Coming from the old system

Replaces Adjust Pallet Stock (`PCKt010`).

## Related

- [Inventory audit](stock-audit.md)
- [Transfer and allocate stock](transfer-and-allocate-stock.md)
- [Used in warehouse](used-in-warehouse.md)
