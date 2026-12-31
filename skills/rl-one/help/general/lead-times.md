---
title: Lead times
summary: Set the days added to the order date to propose a new sales order line's due date, and to today for a purchase order line entered without one.
screens: ["/setup/sequences"]
roles: [admin, manager, sales, purchasing]
---

# Lead times

"Sales: days added to the order date to propose a new sales order line's due date (0: the order
date itself). Purchase: days added to today for a purchase order line entered without one (0
proposes nothing)."

## Where

Setup → Company and access → **Document numbers**, the **Lead times** section under the series. (Search ⌘K for "lead
times".) Admin and Manager can change them; anyone can see them.

## Steps

1. Enter **Sales lead time (days)** and **Purchase lead time (days)**: whole days from 0 to 365.
2. Click **Save lead times**.

## Good to know

- The days are calendar days, weekends included. A closed day or holiday on the
  [production calendar](../production/production-calendar.md) isn't counted in the sales lead time,
  and a proposed date always lands on a day the plant is open: the next one, if it would be closed.
- It only proposes a date: you can change the due date on the order or PO line.
- A sales line's due date starts at the order date plus the sales lead time (lines added to a
  saved order: today plus it), so 0 makes it the order date, or the next day the plant is open. It follows the order date until you
  pick **Required by** at the top of the order, or type a due date on the line.
- An order raised by [converting a quote](../estimating/convert-a-quote.md) starts at today plus
  the quote's own lead time when it has one, else the sales lead time.
- A purchase lead time of 0 leaves the due date empty for you to fill in.

## Coming from the old system

The old system's lead times (`PCKs014`), kept with the system parameters.

## Related

- [Document numbers](document-numbers.md)
- [Enter a sales order](../sales/enter-a-sales-order.md)
