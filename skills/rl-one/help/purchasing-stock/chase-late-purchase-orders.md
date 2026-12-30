---
title: Chase a late purchase order
summary: Find PO lines that are overdue or due soon, see who to call and what for, and record what you learn.
screens: ["/purchasing/chase"]
roles: [purchasing, manager, admin, accounts, estimating, sales, production, readonly]
---

# Chase a late purchase order

The PO chase list shows purchase order lines still to come that are late or due soon, latest
first, so you know whom to call.

## Where

Purchasing → Tracking → **PO order book**, then the **Chase list** tab. Needs `purchasing.view`.

## Steps

1. Choose **Take**: **Overdue only**, **Due in 3 days**, **Due in 7 days** (the default) or
   **Due in 14 days**.
2. Narrow to one **Supplier code**, or tick **Not acknowledged only**.
3. Read each line: **Due**, **When** (how late or how soon), **PO / line**, **Supplier**,
   **Part**, **Product**, **To come**, **Customer** and **Job** (what it is for) and
   **Acknowledged** (the date, or No).
4. Call the supplier. Then:
   - If they confirm the order, tick **Ack** on the [PO order book](po-order-book.md).
   - If the date moves, edit the line's **Due** date on the [PO's page](change-or-cancel-a-po.md).
   - If it is a collection, set its status on the [Collection schedule](collection-schedule.md).

## Good to know

- The PO list's **Overdue lines** tile and each supplier's **Overdue lines** count the same lines.
- RL One keeps no chase notes per line: the old system's PO progress tasks were not in use at RL.

## Coming from the old system

Replaces PO Progress Chase List (`PCKe011`).

## Related

- [Purchase orders](purchase-orders.md)
- [Outstanding purchase orders report](purchasing-reports.md)
