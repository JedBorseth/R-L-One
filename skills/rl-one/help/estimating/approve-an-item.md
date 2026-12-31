---
title: Approve an item
summary: Work through an item's Before approval checklist and approve it so it can be ordered; the Items to approve queue.
screens: ["/specs/$specNo", "/specs"]
roles: [estimating, manager, admin]
---

# Approve an item

An item is approved at its prices: approving says the customer has agreed them and the item can
be ordered. Only approved and live items can go on an order.

## Where

On the item page, or in the quick look that opens when you click a row of the
[Items list](items-list.md), **Approve**. Shown on the latest version of a pending or unapproved item to
staff with `quotes.approve` and `estimating.edit` (Quoting, Manager, Admin). Everyone else
who works on items or orders gets **Ask for approval** there instead
([Ask a colleague](../general/ask-a-colleague.md)).

The queue: the dashboard's **Items to approve** card opens Items filtered to Pending and
Unapproved, with each blank size shown. Click the first one, approve it in the quick look, and
use the arrows at the top to go to the next.

## The checklist

While an item can still change, the **Before approval** panel lists:

| Check | If missing |
| --- | --- |
| Checked after AI conversion (AI-read items only) | **Blocks approval.** Check it against its file and mark it checked. |
| A price at every quantity break | **Blocks approval.** An item is approved at its prices. |
| A price below its cost | Warning, for staff who see costs: the break sells for less than it costs to make. |
| Style and board of one flute | Warning, only when they differ: the style is for C flute and the board is B, say. The blank is worked out for the style's, so change one of them. The order line and the job sheet say it too. |
| Description | Warning: orders, the job sheet and the invoice name the item without one. |
| Size | Warning: the job sheet has no box size to make it to. |
| Board | Warning: its jobs never show on Board to order. |
| Route | Warning: its jobs have no steps, so Planning never sees them. |
| Pallet quantity | Warning: stock and labels can't be split into pallets. |

A bought-in item has no size, board or route checks.

## Steps

1. Open the item and read **Before approval**.
2. Fix what you can: prices ([Set prices](set-item-prices.md) or [Cost it](cost-an-item.md)),
   description, size, board and pallet quantity (**Edit**), route ([Set the route](set-an-item-route.md)).
3. Click **Approve**. With everything ticked it is approved at once. Otherwise a dialog lists what
   is missing: blockers must be fixed; with only warnings, **Approve anyway**.
4. A new version whose old version has free stock always gets the dialog: tick **Move the … in
   stock** to bring it to the new version, or leave it where it is
   ([Stock of the old version](change-an-approved-item.md)).

The status becomes **Approved** and the **New order** button appears.

## Other status moves

**Change status** offers what the status allows: a pending item can be **Mark unapproved**; an
unapproved one **Back to pending**; an approved one with no orders **Back to unapproved** (to
rework it). Any can be **Mark dead (lost)** with a lost reason: a dead item can't be ordered
and can be **Revive as pending** later. The first order makes an item **Live**.

## Good to know

- Once approved, the item's design, prices and charges change only by staff with `prices.edit`
  (Order desk, Quoting, Manager, Admin), or on a new version
  ([Change an approved item](change-an-approved-item.md)).
- Converting a quote with an order approves the item for you.

## Coming from the old system

Replaces Approve Prices (`PCKt015`). The old system let a Pending spec be ordered; RL One orders
only approved and live items.

## Related

- [Item page](item-page.md)
- [Check an AI-converted item or quote](check-an-ai-conversion.md)
