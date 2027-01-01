---
title: BOLs
summary: Every shipment, by BOL or line by line, filtered by customer, status, order, dates, missing proof of delivery, or late; print or export the list, or reprint its BOLs in one run.
screens: ["/despatches"]
roles: [purchasing, manager, admin, sales, accounts, production, shopfloor, readonly]
---

# BOLs

Everything that has shipped. Use it to find a BOL to reprint, chase a missing proof of
delivery, answer "when did that go?" or check on-time delivery (OTIF).

## Where

Delivery and invoicing → **BOLs**, or **Past BOLs** at the top of Shipping. Needs
`despatch.view`.

## What's on it

The switch at the top right picks the view. Both take **Customer**, **Sales order** and the
dates, which stay as you switch.

**By BOL**, one row per BOL, newest first: BOL, Date, Code, Customer, Customer PO, Lines, Quantity, Delivery
(method and carrier), Trip, Invoice, Invoice status, Invoice total (with `prices.view`), Status
(Confirmed or Cancelled) and Proof of delivery. **Search** finds part of a BOL, invoice,
customer PO or carrier's PRO number, or a customer's code or name. Also filters by **Status** and **Proof of delivery: Missing**, for
confirmed BOLs with no signed proof yet ([clear many at once](proof-of-delivery.md#clear-many-at-once)), and **Delivery problem: To deal with**, for
[deliveries that went wrong](deliveries-with-a-problem.md), which adds a **Problem** column, and **Customer pickup: Ready, not collected**, for
[pickups still waiting](customer-pickup.md), which adds a **Waiting** column. More
rows load as you scroll. Click a row to open
[its page](bol-page.md).

To print several, tick them and click **Print … BOLs** above the list; the ticks stay while you
search or filter, and **Clear … ticked** takes them off. With nothing ticked, the button prints every
BOL in the list once you have narrowed it down (a day, a customer, a search). A cancelled BOL can't be
ticked and is left out.

**By shipped line**, one row per line shipped: Shipped, Due, BOL, Customer PO, Order, Code,
Customer, Customer ref, Item, Description, Quantity, Value (or Weight (lb); a US dollar order's value says USD, with the Canadian beside it), **On time** (Early,
On time, Late or Not delivered, against the day first promised when we moved the date) **Off by** (how many days early or late) and **Why** a line is late or not delivered: "Came back:
Customer closed. Going again 01/04/27 on RT-103", "On no trip yet", "Not collected yet", "Arrived
01/04/27". Above the table: "… lines: … early, … on time, … late, … not delivered", then the share
on time: "76.9% · 30 of 39 on or before due". On a narrow screen Customer
ref, Description and Code are left out to fit, and **Why** is read by pointing at the result. The
rest always show, and the list scrolls sideways if it must. Also filters by **BOL**, **Style** (e.g. 0201), **Late only** and
**Bought-in only**; **Order by** sorts by date, BOL or order, and **Show** picks value or weight.

Three buttons sit above the shipped lines (**By shipped line**):

- **Print … BOLs** opens every BOL in the list in one print run, lowest number first, a page
  each ([print a BOL](print-a-bol.md)). Filter first: a day's shipments, one customer, one order.
- **Export CSV** saves every shipped line that matches the filters as a file Excel opens, with
  each line's dates, BOL, order, customer PO, customer, item, style, quantity, value and
  its currency, weight, whether it was early, on time or late, and why.
- **Print list** opens a landscape PDF of every shipped line that matches the filters, with
  the filters and the on-time count above it. Every column prints, including any the screen left
  out to fit.

## Good to know

- **On time** goes by the day the customer took the goods, so a load counts only once its arrival is
  recorded: our driver's delivery, a pickup
  [recorded as collected](record-delivery-from-the-office.md), a signed copy uploaded or marked
  **Signed copy on file**, or the supplier's receipt for goods shipped direct. Until then it is
  **Not delivered**, whatever its ship date, and turns Late once its due date passes. With only a
  signed copy, the ship date counts.
- **A carrier's load** counts by its ship date, from that day on: nobody has to record its delivery.
  If someone does, that day counts instead.
- A refused load is **Not delivered**, and so is one brought back until it goes again. Shipments
  brought over from the old system count by their ship date.
- A line shipped in two loads has two rows here, and the counts are of rows. The share under them is
  counted as the dashboard and the [On-time shipping](report-on-time-shipping.md) report do, so for
  the same dates all three agree: each order line once, late ones not shipped too, and none that
  isn't due yet. With no **To** date, or one still to come, it counts up to today; for one still to
  come it says "up to today". When **Shipped from** is after today there is no percentage: it says the
  dates haven't started yet. Lines late since before **Shipped from** are said as carried over, and
  alone they give no percentage either. It isn't shown for one BOL or with **Late
  only**, or while nothing is due.
- Due is the call-off instalment's date when there is one, else the order line's.
- Weight is the line's share of the BOL's net weight (gross if no net was keyed), by quantity;
  a BOL with no weight shows none.
- Without `prices.view` the shipped lines show weight only, and the export has no Value column.
- Click any heading to sort the whole list by it. On a long one it loads the rest of the rows first.
- More lines load as you scroll. The early, on time and late counts, Print list and Export CSV
  cover every line that matches, loaded or not.
- One print run takes 100 BOLs at most. **Print BOLs** is greyed out when the list holds more,
  or says so when you press it: narrow the list down.
- This screen took over from Shipping history and the Shipping screen's History tab. Old links
  to Shipping history open the By shipped line view.

## Coming from the old system

Replaces Despatch History (`SOPe018`). Its Print, Export and Batch Reprint are Print list,
Export CSV and Print … BOLs; to reprint one BOL, open it and click **Print BOL**.

## Related

- [Proof of delivery](proof-of-delivery.md)
- [Print a BOL](print-a-bol.md)
