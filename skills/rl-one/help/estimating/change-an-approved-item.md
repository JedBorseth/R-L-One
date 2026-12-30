---
title: Change an approved item (new version)
summary: Raise a new version of an approved or live item to change its design or route, leaving the old version as it was ordered, and bring the old version's stock across.
screens: ["/specs/$specNo"]
roles: [estimating, sales, production, purchasing, manager, admin]
---

# Change an approved item (new version)

An approved or live item's design is frozen: it is what the customer signed off and what the
factory made. To change it, raise a new version. The old version stays as it was, with its orders.

Prices need no new version: [edit them on the item](set-item-prices.md) at any time.

## Where

On the item page, **New version**. Shown on the latest version of an approved or live item.
Needs `estimating.edit`.

## Steps

1. Click **New version**.
2. Give a **Reason** ("Customer asked for a deeper box"); it is kept in the version list.
3. Click **Raise version**. The new version (`ZZ1001` → `ZZ1001.1`) opens, **Pending**, as a
   copy of the old one.
4. Make the changes: **Edit** the design, the route, the price breaks, or **Recost**.
5. [Approve](approve-an-item.md) it.

## Stock of the old version

Stock stays on the version it was made to: a new version starts with none, and the **New
version** dialog says how much stays behind. When the old stock is good as the new version (the
change was a price, a note, a pallet quantity), bring it across:

- **When you approve the new version**: the approval dialog offers **Move the … in stock on
  `ZZ1001` to `ZZ1001.1`**. Tick it and approve.
- **Later**: on the new version's page, the **Stock** panel lists the older versions that have
  stock. **Move here**, then **Move stock**.

Either way only free stock moves; stock held for a job stays on the old version. Each pallet keeps
its location and cost, and the stock history of both versions shows the move ("TO `ZZ1001.1`", "FROM
`ZZ1001`"). Moving needs `estimating.edit` or `stock.edit` (Sales / CSR, Order desk, Quoting,
Production / Planning, Purchasing, Warehouse / Shipping, Manager, Admin).

Stock moves only to an approved or live version, and a version that has taken stock can no longer
go **Back to unapproved**. To move part of a pallet, or to another item, use
[Transfer stock](../purchasing-stock/transfer-and-allocate-stock.md).

## Good to know

- **Versions** on the item page lists every version; click one to view it. An older version
  shows **Go to latest**.
- An approved item that has never been ordered can instead go **Back to unapproved** (Change
  status) and be reworked in place.
- Price changes need no new version: **Edit** on **Price breaks** and **Additional charges**,
  **Minimums**, the price per pallet and a customer price increase all change an approved or live
  item in place.
- A requote won on an item already made becomes its next version.
- Open orders stay on the version they were ordered on, and so do their jobs and job sheets.
  Once the new version is approved, its page lists **Open orders still on an older version**,
  and the order and job pages show a notice: **Switch to latest version** moves a line and its
  unstarted job to it ([change the line's item](../sales/change-a-line-item.md)).

## Coming from the old system

The old system let staff save over a version a customer approved or that orders were made to. RL
One never does: a version's design is changed only while pending or unapproved and never ordered. Its
**Transfer Stock** tick on saving a new version is the tick on approving one here, because a new
version here is not in use until it is approved.

## Related

- [Item page](item-page.md)
- [Approve an item](approve-an-item.md)
