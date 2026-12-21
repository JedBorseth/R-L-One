---
title: Change an approved item (new version)
summary: Raise a new version of an approved or live item to change its design, route or prices, leaving the old version as it was ordered.
screens: ["/specs/$specNo"]
roles: [estimating, sales, manager, admin]
---

# Change an approved item (new version)

An approved or live item is frozen: it is what the customer signed off and what the factory
made. To change it, raise a new version. The old version stays as it was, with its orders.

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

## Good to know

- **Versions** on the item page lists every version; click one to view it. An older version
  shows **Go to latest**.
- An approved item that has never been ordered can instead go **Back to unapproved** (Change
  status) and be reworked in place.
- Two changes need no new version: a customer price increase changes the prices of approved and
  live items in place, and **Minimums** can be set at any status.
- A requote won on an item already made becomes its next version.
- Open orders stay on the version they were ordered on, and so do their jobs and job sheets.
  Once the new version is approved, its page lists **Open orders still on an older version**,
  and the order and job pages show a notice: **Switch to latest version** moves a line and its
  unstarted job to it ([change the line's item](../sales/change-a-line-item.md)).

## Coming from the old system

The old system let staff save over a version a customer approved or that orders were made to. RL
One never does: a version is changed only while pending or unapproved and never ordered.

## Related

- [Item page](item-page.md)
- [Approve an item](approve-an-item.md)
