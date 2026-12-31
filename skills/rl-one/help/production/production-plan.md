---
title: Production plan
summary: Jobs due by a date with their order, route and board, filtered to what can run now (board in stock) or what is waiting for board, or narrowed to one customer or one sales order.
screens: ["/production/plan"]
roles: [production, shopfloor, purchasing, manager, admin, readonly]
---

# Production plan

The production plan lists every job due by a date, with its order, route and board: the grade,
supplier, board PO, when the board is due and what is in stock. Use it to see what can run now
and what is waiting for board.

## Where

Production → **Production**, then the **Production plan** button. Needs `production.view`.

## Steps

1. **Due from**: leave blank for everything outstanding, late jobs included.
2. **Due by**: starts two weeks from today.
3. **Customer**: only one customer's jobs. Search by name or code; **All customers** takes it
   off. Without access to the customer list (the shop floor), type the account code.
4. **Sales order**: type an order number to see only the jobs made for that order.
5. **Board**: All jobs, **Board in stock** (can run now) or **Board short** (waiting).
6. **Current machine**: only the jobs now on one machine, or **Outwork** for jobs at a supplier.
7. **Rep** and **Starred only**: one rep's customers, or the orders you starred
   ([Follow orders](../sales/follow-orders.md)).
8. Press a job number to open it. **Download CSV** or **Print** the list.

## The columns

Planned, Due, Job, Order (PO and order/line, or Stock), Customer, Item, Customer ref,
Description, Printed (a printed box), Closure, Qty, Board, Board in (Yes / Short), Supplier,
Board PO, Board due, Sheets, Board inventory, Where, Route, Current machine, Pallets.

**Current machine** is where the job is now: the machine of its first step not done. A job not
started yet shows its first machine, a supplier's step shows **Outwork**, and it is blank once
every step is done.

## Good to know

- The filters work together. **Sales order** still looks only at outstanding jobs due by
  **Due by** that pass the other filters: if the order is not there, move **Due by** later or
  take the other filters off.
- A kit's component jobs show under the kit's sales order, though their own Order column reads
  "Stock". **Customer** goes by the Customer column: a component that is another account's item
  is listed under that account, so use **Sales order** to see a whole kit.
- The printed plan has the same facts as the screen, several to a cell: the customer under the
  order, the description under the item, the board's PO and place under its supplier. It says which
  customer or order it was narrowed to.
- Sheets count every component of a two-piece box.
- An amber note above the list counts the steps on it with **no run speed** and names their
  machines: those steps are planned at their setup hours only. Set the speed in Setup →
  [Machines](machines.md).
- **Board in** says Yes for a job cut from stock sheets only when enough are left after the jobs
  promised them first: the same free sheets never show as in stock for two jobs. See
  [Decide where a job's board comes from](../purchasing-stock/decide-where-board-comes-from.md).
- For buying the board, use Board to order (see the Purchasing help).

## Coming from the old system

Replaces the Production Plan (`PCKe026`, Planning → Production Planning). **Customer** is its
customer code box and **Sales order** its Find Order.

## Related

- [The planning board](planning-board.md)
- [Issue board to a job](issue-board.md)
