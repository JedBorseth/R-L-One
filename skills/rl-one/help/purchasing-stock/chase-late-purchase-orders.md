---
title: Chase a late purchase order
summary: Find PO lines that are overdue or due soon, see who to call and what for, and record what you learn.
screens: ["/purchasing/chase"]
roles: [purchasing, manager, admin, accounts, estimating, sales, production, readonly]
---

# Chase a late purchase order

The PO chase list shows purchase order lines still to come that are late or expected soon, latest
first, so you know whom to call. A line goes by the last date the supplier gave (its **ETA**), or
its due date until they give one.

## Where

Purchasing → Tracking → **PO order book**, then the **Chase list** tab. Needs `purchasing.view`.

## Steps

1. Choose **Take**: **Overdue only**, **Due in 3 days**, **Due in 7 days** (the default) or
   **Due in 14 days**.
2. Narrow to one **Supplier** (by name), or tick **Not acknowledged only**.
3. Read each line: **Expected** (with the date it was due, and whether the supplier confirmed),
   **When** (how late or how soon), **Phone** (the supplier's), **PO / line**, **Supplier**,
   **Part**, **Product**, **To come**, **Customer** and **Job** (what it is for) and
   **Acknowledged** (the date, or No).
4. Call the supplier. Then:
   - If they confirm the order, tick **Ack** on the [PO order book](po-order-book.md).
   - If the date moves, click **New date**, pick the day the supplier gave, tick **Supplier
     confirmed this ETA** if they are sure, add a note and click **Save ETA**. It works on a sent
     PO, whose due date is locked. A day after the job runs says so under the date.
   - If it is a collection, set its status on the [Collection schedule](collection-schedule.md).

## What a new date changes

- The line leaves the overdue ones until that day passes: here, on the PO list's figures and on
  the dashboard's **PO lines overdue**.
- [Expected deliveries](expected-deliveries.md) shows it on the new day, with who changed it.
- The order it was bought for shows it as **Expected**, and the customer's
  [status page](../sales/order-status-links.md) moves to it when it is after the order's due date.
- If the goods will now come after the order is due, whoever watches the order is told. Then give
  the order line a [new date](../sales/amend-an-order-line.md) and tell the customer.

## Good to know

- The PO list's **Overdue lines** tile and each supplier's **Overdue lines** count the same lines.
- RL One keeps no chase notes per line: the old system's PO progress tasks were not in use at RL.

## Coming from the old system

Replaces PO Progress Chase List (`PCKe011`).

## Related

- [Purchase orders](purchase-orders.md)
- [Outstanding purchase orders report](purchasing-reports.md)
