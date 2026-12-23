---
title: Production plan
summary: Jobs due by a date with their order, route and board, filtered to what can run now (board in stock) or what is waiting for board.
screens: ["/production/plan"]
roles: [production, purchasing, manager, admin, readonly]
---

# Production plan

The production plan lists every job due by a date, with its order, route and board: the grade,
supplier, board PO, when the board is due and what is in stock. Use it to see what can run now
and what is waiting for board.

## Where

Production → **Production plan** (also a button on Production). Needs `production.view`.

## Steps

1. **Due from**: leave blank for everything outstanding, late jobs included.
2. **Due by**: starts two weeks from today.
3. **Board**: All jobs, **Board in stock** (can run now) or **Board short** (waiting).
4. **Current machine**: only the jobs now on one machine, or **Outwork** for jobs at a supplier.
5. **Rep** and **Starred only**: one rep's customers, or the orders you starred
   ([Follow orders](../sales/follow-orders.md)).
6. Press a job number to open it. **Download CSV** or **Print** the list.

## The columns

Planned, Job, Order (PO and order/line, or Stock), Customer, Item, Customer ref, Description,
Printed (job sheet), Closure, Board, Board in (Yes / Short), Supplier, Board PO, Board due,
Sheets, Board inventory, Where, Route, Current machine, Pallets.

**Current machine** is where the job is now: the machine of its first step not done. A job not
started yet shows its first machine, a supplier's step shows **Outwork**, and it is blank once
every step is done.

## Good to know

- Sheets count every component of a two-piece box.
- For buying the board, use Board to order (see the Purchasing help).

## Coming from the old system

Replaces the Production Plan (`PCKe026`, Planning → Production Planning).

## Related

- [The planning board](planning-board.md)
- [Issue board to a job](issue-board.md)
