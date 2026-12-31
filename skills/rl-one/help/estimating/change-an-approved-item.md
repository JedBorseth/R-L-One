---
title: Change an approved item
summary: Edit an approved or live item in place, what that does to its jobs, papers, costing and route, or raise a new version and bring the old version's stock across.
screens: ["/specs/$specNo"]
roles: [estimating, sales, production, purchasing, manager, admin]
---

# Change an approved item

Two ways:

- **Edit** changes the item itself, whatever its status. Jobs nobody has started follow it; started
  jobs and papers already sent stay as they were.
- **New version** leaves the item as it is, with its orders, and makes a copy to change and approve.

Edit it for a correction, or for packing, references and addresses. Raise a new version when the
customer has to approve the change, or when the orders in hand should be made the old way.

## Edit it

On the item page, **Edit** at the top or on the **Design** panel; also in the item's quick look from
the Items list. On an approved, live or older version it needs `prices.edit` (Order desk, Quoting,
Manager, Admin). An archived item can't be edited: restore it first.

1. Click **Edit** and change what you need: everything on the Design panel is there.
2. Changing **packing, pallet, bundles, customer ref, alt ref, contact, deliver to,
   classification or notes**: click **Save**. Nothing more is asked.
3. Changing **what is made** (size, style, board, joint, closure, glue flap, blank, scores, sheet,
   die, print, hand holes, bought in) or the **selling price unit** on an item that has been
   ordered: a band at the bottom says what it affects and asks for a **Reason**. Give one and click
   **Save**, or **Save as a new version** to put the same change on a new version instead.

What saving does:

| | |
| --- | --- |
| Jobs not started | Follow the item. A printed job sheet is void if anything on it changed: print it again. Production is told. **CAD ready** comes off if the drawing changes. |
| Started, finished and cancelled jobs | Stay as they were made, job sheet included. |
| Board already on order | Isn't changed. The window and the job's notice name the PO: check it. |
| BOLs and invoices already sent | Stay as sent. |
| Acknowledgements of open orders | Print the item as it is now; if one was already sent, the order asks for it to be sent again. |
| Prices | Orders already entered keep their prices and price unit. A new price unit applies to the item's breaks as they stand, so check them ([Set prices](set-item-prices.md)). |
| Stock | Stays on the item. |

**History** keeps the reason, and each field's old and new value with who and when.

The lamination panel's **Change** works the same way.

## Costing and route

RL One doesn't cost the item again or change its route by itself. When something they were worked
out from changed, an amber note on the **Costing** or **Route** panel says what changed. Then:

- **Costing**: **Recost** puts new costs and prices on the breaks and leaves the blank and scores as
  they are. Pinned prices stay.
- **Route**: **Edit** opens on the Route panel (staff with `production.edit` can change it at any
  time). Jobs already raised keep their own steps: change
  those on the job.
- **Still right**: it was checked and needs no change. The note goes.

## Raise a new version

**New version** shows on the latest version of an approved or live item. Needs `estimating.edit`.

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
- Without `prices.edit`, a design can be changed only on the latest version, while it is pending or
  unapproved and has never been ordered.
- If someone else saves the design while you have it open, what they changed comes into your
  window and what you typed stays. Where you both changed the same thing, choose **Keep what I
  typed** or **Use theirs**.
- While a sample is being made, what is made can't be changed on that version.
- A requote won on an item already made becomes its next version.
- Open orders stay on the version they were ordered on, and so do their jobs and job sheets.
  Once the new version is approved, its page lists **Open orders still on an older version**,
  and the order and job pages show a notice: **Switch to latest version** moves a line and its
  unstarted job to it ([change the line's item](../sales/change-a-line-item.md)).

## Coming from the old system

The old system let staff save over a version, and every old order and job sheet then showed the new
design. RL One lets you save over it too, but started jobs and papers already sent keep the old one.
Its **Transfer Stock** tick on saving a new version is the tick on approving one here, because a new
version here is not in use until it is approved.

## Related

- [Item page](item-page.md)
- [Approve an item](approve-an-item.md)
