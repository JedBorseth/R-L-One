---
title: Recost items
summary: Cost many items again from today's price books, quoting rates and exchange rate, preview the before and after, and apply with a reason.
screens: ["/specs/recost"]
roles: [estimating, manager, admin]
---

# Recost items

After a supplier's price book, a quoting rate or the exchange rate changes, recost the items
that were costed on the quote engine so their costs and prices follow. Each one is costed again
with the inputs saved when it was last costed.

## Where

Sales → Pricing → **Recost items**. Needs `costs.view` to open and preview (Order desk, Quoting,
Purchasing, Accounts, Manager, Admin); applying needs `prices.edit` (Order desk, Quoting, Manager,
Admin).

Also reached from:

- Setup → Machines: **Recost** on a machine, or **Recost items** after saving one (items whose
  route runs on that machine).
- A board stock part's page: **Recost items** (items made from that board).

## Steps

1. Under **What to recost**, narrow it if you like: **Machine on the route** (or Any machine) and
   **Customer** (or All customers). Coming from a board part, a "Made from board …" chip limits it
   to that board; click its ✕ to drop it.
2. Click **Preview**. It says how many items can be recosted and lists each with a line
   for every quantity break: the old and new cost per 1000 and price each, and **Pinned** where the
   price is fixed.
3. Untick any you want to leave alone.
4. **Left as they are** lists items skipped and why. Items never costed on the quote engine are
   counted: cost those first with [Cost it](cost-an-item.md).
5. Give a **Reason** (kept with the old and new prices) and click **Recost n items**.

## What it touches

- Only the latest version of an item that can still change: pending or unapproved and never
  ordered.
- Approved and live items keep their prices; those change through customer price increases.
- A pinned (fixed) price stays; only its markup moves.
- No new version is raised.

## Past recosts

**Past recosts** lists each recost: when, which items, how many, the reason and who. **Show**
opens its items with the prices before and after.

## Good to know

- Changing a stock sheet price or a machine's rates on Setup › Machines costs no item by itself:
  items cost from the price books and the quoting rates' machine rows, which take a machine's hourly
  rates from Setup › Machines once it has any.
- Chipboard, roll, laminating and kitting labour rates the item's quote copied from Setup are
  brought up to today's too. A figure somebody typed for the item stays, and so do its margin and
  waste %.
- An item whose board no price book prices any more is skipped, with the reason: its cost would
  leave the board out.

## Coming from the old system

Replaces Spec Rate Change (`PCKs008`) and the recost actions on Stock Board Prices (`PCKm007`)
and Machines (`WIPm002`). The old system kept no record of the old values.

## Related

- [Cost an item on the quote engine](cost-an-item.md)
- [Board price books](board-price-books.md)
- [Quoting rates and settings](quoting-rates.md)
