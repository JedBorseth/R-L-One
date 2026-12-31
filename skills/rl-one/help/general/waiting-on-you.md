---
title: Waiting on you
summary: The dashboard's work queues, what each count means, and the list each one opens.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Waiting on you

The **Waiting on you** panel at the top of the dashboard counts the work that is your turn at
each hand-off from quote to invoice. Click a count to open the list behind it, already filtered.
Clear the work there and the count drops by itself.

## The queues

"Held by" is who gets the queue besides Admin and Manager: the roles that can do the work that
clears it. A queue listed on your dashboard but not held by your role isn't shown to you, and
a queue you hold shows only on a dashboard that lists it. Order desk opens on the Overview
dashboard and Warehouse / Shipping (Warehouse below) on the Purchasing dashboard.

| Queue | Means | Opens | On dashboards | Held by |
| --- | --- | --- | --- | --- |
| Customer requests | quotes and orders asked for by customers | Customer requests, new ones | Overview, Sales, Quoting | Sales, Order desk, Quoting |
| Quote requests to price | no quote sent for them yet | Quote requests | Overview, Quoting | Sales, Order desk, Quoting |
| Quote requests late | past the day the price was due | Quote requests, late | Overview, Sales, Quoting | Sales, Order desk, Quoting |
| My follow-ups due | your CRM tasks due today or overdue | CRM tasks, yours | Sales | Sales, Order desk, Quoting, Accounts |
| Quotes out | sent, waiting for the customer | Quotes, sent | Sales, Quoting | Sales, Order desk, Quoting |
| Quotes to convert | won, waiting for an item and order | Quotes, to convert | Overview, Sales, Quoting | Sales, Order desk, Quoting |
| Quotes to approve | waiting for your approval | Quotes, approval | Overview, Sales, Quoting | Quoting |
| Items to approve | pending or unapproved | Items, awaiting | Overview, Sales, Quoting | Quoting |
| Samples to make | asked for, no job yet | Samples, pending and to make | Quoting | Sales, Order desk, Quoting |
| Samples to send | made, not sent to the customer | Samples, pending and made | Quoting | Sales, Order desk, Quoting |
| Samples out | sent, waiting for the customer's verdict | Samples, pending and sent | Quoting | Sales, Order desk, Quoting |
| Orders to acknowledge | not sent, or changed since | Sales orders, to acknowledge | Overview, Sales | Sales, Order desk |
| Overdue steps | steps planned before today, not done | Planning, the overdue steps | Production | Order desk, Production |
| Jobs with no route | on no machine's plan, or with a quoted step nobody chose a machine for | Planning, at those jobs | Production | Order desk, Production |
| Board decisions | stock sheets or order: yours to decide | Board decisions, decide | Overview, Production, Purchasing | Purchasing |
| Board decisions sent back | the decider has a question | Board decisions, returned | Overview, Sales | Sales, Order desk |
| Board decisions to process | decided: raise the PO or print | Board decisions, process | Overview, Purchasing | Order desk, Purchasing |
| Jobs needing board | to order, or short of it | Board to order | Overview, Production, Purchasing | Order desk, Purchasing |
| Stock board below min | sheet sizes to re-order | Board inventory, to re-order | Purchasing | Order desk, Purchasing |
| Roll stock to order | widths below min or short for jobs | Roll stock to order | Purchasing | Order desk, Purchasing |
| Ink to order | inks short for open jobs | Ink to order | Purchasing | Order desk, Purchasing |
| Ink below minimum | stock ink to re-order | Ink to order | Purchasing | Order desk, Purchasing |
| Stock board orders to print | raised, not printed or sent | Print board orders, Stock board tab | Purchasing | Order desk, Purchasing |
| Job board orders to print | raised, not printed or sent | Print board orders, Job orders tab | Purchasing | Order desk, Purchasing |
| Bought-in lines to order | order lines bought from suppliers | Board to order, bought-in | Overview, Purchasing | Order desk, Purchasing |
| Tooling to order | new dies and plates won quotes need | Tooling to order | Overview, Purchasing | Order desk, Purchasing |
| Tooling POs not sent | dies and plates not sent to the maker | Purchase orders, open tooling POs not sent | Purchasing | Order desk, Purchasing |
| Shop floor problems | reported from the tablets, not fixed | Shop floor problems | Overview, Production, Shop floor, Purchasing | Order desk, Production, Shop floor, Purchasing |
| Tooling to repair | dies and plates needing repair that orders need, no repair PO yet | Tooling to order, Repairs | Overview, Production, Purchasing | Order desk, Purchasing |
| Sundry POs not sent | raised, not marked as sent | Purchase orders, open sundry POs not sent | Purchasing | Order desk, Purchasing |
| Goods due in today | PO lines expected today, still to come in here | Expected deliveries, today's | Purchasing | Purchasing, Warehouse |
| PO lines overdue | expected before today (the supplier's last date, else the due date), not received | PO chase list, overdue | Overview, Purchasing | Order desk, Purchasing |
| Supplier follow-ups | raised at goods in, not cleared | Goods received, at the follow-ups | Purchasing | Order desk, Purchasing |
| Board in, not issued | pallets of board waiting for their jobs | Pallets, board to issue | Overview, Production, Shop floor | Production, Shop floor, Purchasing, Warehouse |
| Jobs to book to stock | made, not all booked in yet (or finished with nothing counted) | Production, to stock | Overview, Production, Shop floor | Production, Shop floor |
| Lines ready to ship | order lines and call-offs with stock that no order due first needs | Shipping | Overview, Production, Purchasing | Order desk, Production, Warehouse |
| Trips today | planned or on the road | Trips, today | Purchasing | Order desk, Production, Warehouse |
| Pickups waiting | ready, not collected | BOLs, pickups ready and not collected | Overview, Sales, Purchasing | Sales, Order desk, Production, Warehouse |
| Proofs of delivery missing | shipped, not signed for | BOLs, proof missing | Overview, Purchasing | Order desk, Production, Warehouse |
| Deliveries with a problem | short, damaged or refused, not dealt with | BOLs, delivery problem to deal with | Overview, Sales, Purchasing, Accounts | Sales, Order desk, Production, Warehouse, Accounts |
| Orders waiting for payment | can't ship until it is recorded | Sales orders, waiting for payment | Overview, Accounts | Accounts |
| Returns to credit | goods back, no credit note yet | Customer returns, to credit | Overview, Accounts | Accounts |
| Collected pallets to credit | BOLs with empty pallets brought back | Customer pallets | Accounts | Accounts |
| Invoices to issue | raised, not issued yet | Invoices, to issue | Accounts | Order desk, Accounts |
| Invoices to post | issued, not in QuickBooks yet | Invoices, to post | Accounts | Order desk, Accounts |
| Billed, not shipped | goods or deposits to credit on closed orders | Invoices, at the billed, not shipped list | Accounts | Accounts |
| Supplier invoices to post | entered, not posted yet | Supplier invoices, entered | Accounts | Order desk, Accounts |

## Good to know

- What colleagues asked your role for is in **Asked of you**, above this panel
  ([Ask a colleague](ask-a-colleague.md)).
- **Deliveries with a problem** counts a BOL until it has a credit note, a customer return that is credited
  or needs no credit, or a reason why nothing is needed
  ([Deliveries with a problem](../despatch-finance/deliveries-with-a-problem.md)).
- You only see a queue if you can do the work that clears it. A production planner sees
  **Board decisions** only if they also hold Purchasing. Read-only users act on
  nothing, so they don't get the panel; admins and managers see every queue on Overview.
- **Sundry POs not sent** counts open sundry POs no one has marked as sent (or printed). A PO
  drops off once it is [marked as sent](../purchasing-stock/send-a-purchase-order.md). POs
  brought over from the old system are left out: they were sent from there.
- The panel is hidden when none of its queues apply to you.
- A count and the list it opens are worked out the same way, so they agree. Filters you add in
  the list make it shorter than the count.
- Counts update by themselves as work moves on.

## Related

- [Your dashboard](dashboard.md)
- [Dashboard panels](dashboard-panels.md)
