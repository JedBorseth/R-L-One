---
title: Trace a board PO
summary: For a recall, find every job and customer order that used board or rolls from a PO (as sheets, rolls, trim or rack trim), and what is left in stock.
screens: ["/stock/board-trace"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Trace a board PO

Board is kept by the sheet, and every lot of sheets remembers the PO it came in on. When a
supplier recalls board, trace the PO to the jobs and customer orders that used it. Rolls remember
their PO too, so a roll PO traces the same way.

## Where

Inventory → Trim, tracing and audit → **Trace a board PO**. Needs `stock.view`. Also **Trace this PO** on a received board
or roll [purchase order](purchase-order-page.md), the **PO** of a roll on [Roll stock](roll-stock.md), and **Trace** from a board part's **Sheets by PO**.

## Steps

1. Type the PO number from the load tag (for example `70012`; "PO 70012" works too, and so
   does the full number with its [item code](board-po-item-codes.md), `70012-Z1014A`).
2. Press Enter.

## What it shows

- The PO, its supplier when the PO is in RL One.
- **Jobs**: each job that used the PO's sheets: **Used as** sheets, rolls, trim or rack trim, the
  customer, order and line, **Customer PO**, item, board, **Quantity** (sheets, or pounds for a
  roll; blank for rack trim, which is not counted) and when it was first used. Click through to the job or order.
- **Still in stock**: the PO's sheets, rolls and trim not used yet, free or held for a job.
- **Moved or added to trim**: sheets of the PO moved to trim, from which job or stock board, and
  trim [added by hand](trim.md) with this PO, with the reason.

## Good to know

- Board that was in stock before RL One tracked POs shows as **PO unknown** unless its receipt
  was on a PO.
- Returns go back to the same PO, so they come off the job's sheets here.
- A job marked **Used rack trim** with this PO is listed even though nothing was counted.

## Related

- [Trim](trim.md)
- [Issue board](../production/issue-board.md)
- [Receive goods](receive-goods.md)
