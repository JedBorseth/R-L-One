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

Needs `stock.adjust` (Production / Planning, Purchasing, Warehouse / Shipping, Manager, Admin).
Without it there is no **Adjust stock** button; the Stock list, a part's page and the other
stock screens say "Adjusting stock needs Production / Planning, Purchasing, Warehouse /
Shipping, Manager or Admin" where it would be. Ask one of them.

- Inventory → **Adjust stock** (or **Adjust stock** on a part's sheet): one pallet at a time.
- **Adjust stock** on the [Inventory audit](stock-audit.md), [Finished stock](finished-stock.md),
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
   reference** and, if it belongs to a job, **Allocate to job** (blank = free stock). Choose its
   **Pallet type** if you want one recorded (see below). A new pallet also takes a **Cost per
   unit** (costs only); leave it blank for the usual cost (see below).
4. **Date**: the day it happened (see below). Optionally a **Reason code**, then the **Reason** (for example "Stock count found 40 more on
   the pallet"): **Save adjustment** stays grey until there is one.
5. Board and bought-in parts are shared stock: tick **Confirm shared stock adjustment**.
6. Click **Save adjustment**.

## Several pallets (part's page)

**Adjust pallet stock** lists each pallet with its location, type, reference and job. The
**Type** column is there once pallet types are set up or a pallet has one.

1. Type a new quantity on any pallet (0 empties it). Pallets you don't type on are left alone. If
   stock moved on one after you typed, saving is refused: check it and type its quantity again.
2. To add pallets: **Pallets** (how many, 1–100), **Quantity on each**, **Location**,
   **Reference**, **Allocate to job**, **Pallet type** (see below), and **Cost per unit** (costs
   only; blank = the usual cost, see below).
3. **Date** (see below), **Reason code** (optional) and **Reason** (for example "Recounted the bay").
4. Tick **Confirm shared stock adjustment** for board and bought-in parts.
5. Click **Save adjustment**. All of it saves, or none.

## A new pallet's type

**Pallet type** says what kind of pallet the stock sits on. It is only asked for a new pallet,
and only when pallet types are set up ([Code tables](../general/code-tables.md), Pallet types).

- It starts at **No pallet type**. Leave it there if the type doesn't matter.
- The list has the pallet types in use. A retired type is not offered.
- On the part's page, every pallet added in one go gets the same type.
- Adding stock to a pallet that already exists keeps that pallet's type.

The type shows in the **Type** column of the pallet list on the part's page, on
[Finished stock](finished-stock.md), and on the part's sheet once one of its pallets has a type. Board is
kept by the sheet, so a board part's page (**Sheets by PO**) has no Type column: a type given
to board shows on Pallets, the part's sheet and the **Adjust pallet stock** list.

## What a new pallet costs

Stock reports value stock at each pallet's own cost, so a new pallet needs one. When **Cost
per unit** is left blank, or you can't see costs, RL One sets the cost when you save:

- **A finished part** takes its item's cost: the cost each at the quantity break at or below
  the pallet's quantity. A pallet smaller than every break takes the smallest break's cost.
  The blank field shows "Item's cost".
- **Board, rolls and other parts** take the part's own unit cost (set on Edit part), which the
  blank field shows. A finished part whose item was never costed takes its part's unit cost
  too.
- With neither, the pallet goes in at 0 and adds nothing to the stock value.

A cost you type is used as typed, 0 included. Adding stock to a pallet that already exists
keeps that pallet's cost. Each pallet's cost shows in the pallet list on the part's page (costs
only).

## Good to know

- A quantity far beyond the stock on hand (more than 10 times it) is asked about: **Is that
  right?**, with both figures. Press **Yes, save it** if it is, or correct it. Amending a stock
  receipt and correcting a booking ask the same way.
- Board and boxes are counted whole: 1.5 sheets is refused. Rolls, ink and glue may have decimals.
- **Date** is the day it happened, today unless you change it, never ahead. The stock value at a date
  goes by it, so stock used in December and keyed in January still counts in December.
- After a pallet's count changes (not board), the message offers **Load tag** to print its new tag
  ([Print load tags](load-tags.md)).
- The reason is typed, not picked from a list; it must say why (at least a few words).
- Damaged goods recorded at goods in stay in stock until you adjust them out (or
  [return them](return-goods-to-supplier.md)).
- Production / Planning can't adjust stock; they can transfer and allocate.

## Coming from the old system

Replaces Adjust Pallet Stock (`PCKt010`). Its "Cost/PO Price / Unit" is **Cost per unit**: the
old system filled in the spec cost for a finished part; RL One leaves the field blank and
uses the item's cost when you save. Its pallet type on **Add pallets** is **Pallet type**.

## Related

- [Inventory audit](stock-audit.md)
- [Transfer and allocate stock](transfer-and-allocate-stock.md)
- [Used in warehouse](used-in-warehouse.md)
