---
title: Delete board orders
summary: Clear out old board order lines nothing needs any more, for a range of customers, ordered before a date.
screens: ["/purchasing/delete-board-orders"]
roles: [purchasing, manager, admin]
---

# Delete board orders

Old board POs whose jobs are long finished clutter the order book. This finds open board lines
with nothing received, for no live job or sales order, and clears them out together.

## Where

Purchasing → Board orders → **Print board orders**, then the **Delete board orders** button. Needs `purchasing.view` to look; deleting needs
`purchasing.edit`.

## Steps

1. Under **Which orders**, enter **Customer from** and **Customer to** (customer codes) and
   **Ordered before** (a date).
2. Click **Find orders**. **Board orders to delete** lists each line: **Ordered**, **PO /
   line**, **Supplier**, **Board**, **Still to come** and **For** (the job or order).
3. Check the list, then click **Delete N lines** and confirm **Delete lines** (or **Keep
   them**).

## Good to know

- Lines are **cancelled**, not removed: they stay on record on their POs, marked cancelled.
- Only lines still open with nothing received, whose job and sales order are finished,
  cancelled or gone, are listed. A line with goods received must be completed instead.

## Coming from the old system

Replaces Delete Board Orders (`PCKs003`), which deleted by customer ledger and code range. RL
One has one ledger, so the range is by customer code only.

## Related

- [Change or cancel a PO](change-or-cancel-a-po.md)
