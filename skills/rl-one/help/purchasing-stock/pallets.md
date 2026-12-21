---
title: Pallets
summary: Every pallet by part, job and location, including board held for jobs and waiting to be issued.
screens: ["/stock/pallets"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Pallets

Every pallet by part, job and location. Stock is held on pallets: each is one part, one
quantity, at one location, free or allocated to a job.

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

**Part**, **Description**, **Kind**, **Location**, **Type**, **Reference**, **Quantity**, **Job**
(or Free), **Created**, **Closed**. With costs: **Unit cost** and **Value**.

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
