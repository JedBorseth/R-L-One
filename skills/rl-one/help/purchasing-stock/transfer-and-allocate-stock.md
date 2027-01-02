---
title: Transfer and allocate stock
summary: Move free stock to another part, or hold a pallet for a job and free it again.
screens: ["/stock", "/stock/$partId"]
roles: [purchasing, production, manager, admin]
---

# Transfer and allocate stock

## Where

A part's sheet on Stock, or its page → **Transfer** or **Allocate**. Needs `stock.edit`
(Production / Planning, Purchasing, Warehouse / Shipping, Manager, Admin).

## Transfer stock to another part

Moves free stock off one pallet onto a new pallet of another part of the same kind: a new
version of the item, or the same box under another customer's part number.

1. Click **Transfer**.
2. **From pallet**: choose one (only free pallets are offered), or scan its load tag.
3. **Quantity**: up to what is on the pallet.
4. **To part**: the part to move it to.
5. Optional: **Pallet reference** (printed on the new pallet; blank shows where it came from),
   **To location** (or scan its label), **To warehouse** (blank = same as the pallet).
6. Click **Transfer**.

"Every pallet of this part is allocated to a job" means there is no free stock to move.

## Allocate a pallet to a job

Holds a pallet for a job, so it no longer counts as free stock.

1. Click **Allocate**.
2. Choose the **Pallet** (each shows Free or its job).
3. Choose the **Job** (search by job number, part or customer; this part's own jobs first).
4. Click **Allocate**.

To free a pallet again, choose an allocated pallet and click **Free pallet**.

## Good to know

- Transfer always moves stock to a different part; it is refused for the same part. To put a pallet
  at another location, use [Move](finished-stock.md#move-a-pallet). A
  customer's finished stock is moved between locations on
  [Customer location inventory](customer-location-stock.md).
- Board bought for a job is allocated to it at goods in.

## Coming from the old system

Replaces Transfer Spec Stock (`PCKt012`).

## Related

- [Inventory](stock.md)
- [Adjust stock](adjust-stock.md)
