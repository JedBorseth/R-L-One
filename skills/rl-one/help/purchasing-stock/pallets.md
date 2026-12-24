---
title: Pallets
summary: Every pallet by part, job and location, including board held for jobs and waiting to be issued.
screens: ["/stock/pallets"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Pallets

Every pallet by part, job and location. Finished goods, rolls and other stock are held on
pallets: each is one part, one quantity, at one location, free or allocated to a job. Board is
kept by the sheet instead: each row of board is the sheets of one size from one PO (a lot), with
no location.

## Where

Inventory → **Pallets**. Needs `stock.view`.

## Filters

- **Location** (a location code) and **Job** (a job number).
- **Stock**: finished stock or material.
- **Free only**: pallets not allocated to a job.
- **Board to issue**: board held for an outstanding job that has had none issued yet (the
  dashboard's queue for production).
- **Include closed**: emptied pallets too.

## Columns

**Part**, **Description**, **Kind**, **PO** (board: the PO the sheets came in on, or PO
unknown), **Location**, **Type**, **Reference**, **Quantity**, **Job** (or Free), **Created**,
**Closed**. With costs: **Unit cost** and **Value**.

## Split a pallet

A finished-goods pallet can be split in two, for example to ship part of it or to fit a truck.
Needs `stock.edit` (Purchasing / Stores, Manager, Admin).

1. Press **Split** on the pallet (here, on the part's page or on the job page).
2. **Boxes coming off**: how many go on the new pallet; the rest stays on this one.
3. Press **Split pallet**. Then **Print both load tags**, so the counts on the tags are right.

The new pallet keeps the job, location, type and cost. The part's movements show the split
("Split pallet 123", out of one and into the other). Board can't be split: it is one total of
sheets. Shipping part of a pallet on a BOL already leaves the rest on it; the BOL page then
offers **Print its new load tag**.

## Good to know

- **Inventory by location** jumps to [Inventory by location](stock-by-location.md), which sums pallets per
  part and location, or per warehouse bin.
- **Adjust stock** corrects a pallet ([Adjust stock](adjust-stock.md)).
- Each pallet keeps the cost it came in at; valuations use it.
- Pallet labels are printed from the job (see the [production area](../production/README.md)).

## Related

- [Inventory](stock.md)
- [Adjust stock](adjust-stock.md)
- [Transfer and allocate stock](transfer-and-allocate-stock.md)
