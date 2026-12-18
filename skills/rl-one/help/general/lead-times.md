---
title: Lead times
summary: Set the days added to today to propose a due date for a new sales order line and for a purchase order line entered without one.
screens: ["/setup/sequences"]
roles: [admin, manager, sales, purchasing]
---

# Lead times

"Days added to today to propose the due date of a new sales order line, and of a purchase order
line entered without one. 0 proposes nothing."

## Where

Setup → **Document numbers**, the **Lead times** section under the series. (Search ⌘K for "lead
times".) Admin and Manager can change them; anyone can see them.

## Steps

1. Enter **Sales lead time (days)** and **Purchase lead time (days)**: whole days from 0 to 365.
2. Click **Save lead times**.

## Good to know

- The days are calendar days, not working days.
- It only proposes a date: you can change the due date on the order or PO line.
- 0 leaves the due date empty for you to fill in, which is how RL Packaging works today.

## Coming from the old system

The old system's lead times (`PCKs014`), kept with the system parameters.

## Related

- [Document numbers](document-numbers.md)
- [Enter a sales order](../sales/enter-a-sales-order.md)
