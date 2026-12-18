---
title: Print board orders
summary: Print every board order not printed yet in one run, one a page, and mark them printed.
screens: ["/purchasing/print"]
roles: [purchasing, manager, admin]
---

# Print board orders

Prints the day's board POs in one go instead of opening each one.

## Where

Purchasing → Board orders → **Print board orders**. Needs `purchasing.view`; **Mark N printed** needs
`purchasing.edit`.

## Steps

1. Narrow the batch if you need to: **Supplier** (or Every supplier), **Ordered from**,
   **Ordered to**, and **Include orders already printed** for a reprint.
2. Click **Show orders**. The page lists "N orders to print", each with a tick.
3. Untick any order to leave it out of this run (**Back to the whole batch** puts them back).
4. Click **Print**. Each order prints on its own page.
5. Click **Mark N printed** (N is the orders in the run not printed before): they are marked
   printed and locked.

## Good to know

- With nothing left: "Every board order that matches has been printed."
- Locked POs can't be edited until unlocked; see [Change or cancel a PO](change-or-cancel-a-po.md).
- Emailing stays outside RL One: save as PDF and attach it.

## Coming from the old system

Replaces Board Orders Batch (`PCKp005`) and Select (`PCKp045`).

## Related

- [Print or send a purchase order](send-a-purchase-order.md)
- [Board to order](board-to-order.md)
- [Linerboard combination](../estimating/linerboard-combination.md): printed under each board line
