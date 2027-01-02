---
title: Finished stock
summary: Finished boxes on hand, pallet by pallet, with pallet quantities and the job they're for; board and other material one filter away.
screens: ["/stock/pallets"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Finished stock

Finished boxes on hand, pallet by pallet: how many are on each pallet, where it is, and the job
it's for (or Free). Each row is one pallet: one part, one quantity, at one location.

This screen used to be called **Pallets**. Its address didn't change, so pins and bookmarks to
it still open it. A single pallet is still a pallet; the empty pallets RL counts and orders are
a different thing from this list.

## Where

Inventory → **Finished stock**. Needs `stock.view`. Tabs at the top open the same stock
[by location](stock-by-location.md) and at [customer locations](customer-location-stock.md).

## Board, rolls and bought-in parts

The list starts on finished boxes. Choose **Board and material** under **Stock** for board,
rolls and bought-in parts, or **All stock** for everything. Board is kept by the sheet: each row
of board is the sheets of one size from one PO (a lot), with no location, and its **PO** column
says which PO they came in on, or PO unknown.

Board also shows on its sheet size's page (sheets by PO) and, as totals per size, on
[Board inventory](reorder-stock-sheets.md).

The list shows every kind of stock without choosing when it is opened for one part (from a
part's page or [Inventory by location](stock-by-location.md)) or from the dashboard's **Board
in, not issued** queue.

## Filters

- **Pallet**: a pallet's number, `274` or `#274`. It finds the pallet whatever stock it is and even
  if it is used up. **Ctrl+K** finds a pallet by its number too, and says where it is.
- **Location** (a location code, in any capitals, with or without spaces) and **Job** (a job number).
- **Customer** (by name) and **Part**.
- **Stock**: Finished boxes (the start), Board and material, or All stock.
- **Free only**: pallets not allocated to a job.
- **Board to issue**: board held for an outstanding job that has had none issued yet (the
  dashboard's queue for production). Ticking it shows the board whatever **Stock** says.
- **Include closed**: emptied pallets too.

## Columns

**Pallet**, **Part**, **Description**, **Customer**, **Kind**, **Location**, **Warehouse**, **Type**,
**Reference**, **PO** (board only), **Quantity**, **Job** (or Free), **Created**, **Closed**. With
costs: **Unit cost** and **Value**.

## Print several load tags

Tick the pallets (the box in the heading ticks every one shown), then press **Print N load tags**
above the list: one tag for each, up to 200 at a time. Board has no load tag, so it can't be ticked.

## Move a pallet

Puts a whole pallet somewhere else. Its item, job and count stay the same, and the
[stock audit](stock-audit.md) shows the move. Needs `production.book` or `stock.edit` (Shop floor,
Production / Planning, Purchasing, Warehouse / Shipping, Manager, Admin).

1. Press **Move** on the pallet (here or on the part's page).
2. Press the location it goes to. Type part of its code or name to shorten the list, or scan
   the location's label.

To move several at once, tick them (the box in the heading ticks every one shown), press **Move N
pallets** above the list and pick the location: they all go, or none does. **Undo** in the message
puts them back where each was.

If somebody else has moved a pallet since your list showed it, nothing is moved. The dialog says
where the pallet is now, who took it there and when; pick the location again to move it from there.

The forklift driver does the same with **Move a pallet** on the
[Forklift screen](../production/forklift.md). Board has no location, so it can't be moved. A customer's
location takes only that customer's finished stock. To move part of a pallet, split it first.

## Split a pallet

A finished-goods pallet can be split in two, for example to ship part of it or to fit a truck.
Needs `stock.edit` (Production / Planning, Purchasing, Warehouse / Shipping, Manager, Admin).

1. Press **Split** on the pallet (here, on the part's page or on the job page).
2. **Boxes coming off**: how many go on the new pallet; the rest stays on this one.
3. Press **Split pallet**. Then **Print both load tags**, so the counts on the tags are right.

The new pallet keeps the job, location, type and cost. The part's movements show the split
("Split pallet 123", out of one and into the other). Board can't be split: it is one total of
sheets. Shipping part of a pallet on a BOL already leaves the rest on it; the BOL page then
offers **Print its new load tag**, for stock added by hand too.

## Load tags

**Load tag** on a pallet prints its tag, whatever it came from: bought in, counted, adjusted in or
made. **Load tag by hand**, at the top, is for a pallet that isn't in RL One. See
[Print load tags](load-tags.md).

## Good to know

- **Inventory by location** jumps to [Inventory by location](stock-by-location.md), which sums
  pallets per part and location, or per warehouse bin.
- **Adjust stock** corrects a pallet ([Adjust stock](adjust-stock.md)).
- Each pallet keeps the cost it came in at; valuations use it.
- A job's own pallets can all be labelled at once from the job
  ([Print pallet labels](../production/pallet-labels.md)).

## Related

- [Inventory](stock.md)
- [Adjust stock](adjust-stock.md)
- [Transfer and allocate stock](transfer-and-allocate-stock.md)
