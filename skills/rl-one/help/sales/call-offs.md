---
title: Schedule call-offs
summary: Split an order line into planned delivery instalments, each with a date, quantity and the customer's call-off reference, and shipped and invoiced on its own.
screens: ["/orders/$orderNo", "/orders/new"]
roles: [sales, manager, admin]
---

# Schedule call-offs

A customer orders 10,000 boxes but wants them 2,000 at a time. Enter one line for the whole
quantity and give it a **call-off schedule**: the job makes everything up front, the pallets are
held for the customer, and each instalment (call-off) ships and invoices on its own date.

## Where

- While entering an order: on the line, **Call-offs, line PO, ship-to, board and job options** →
  **Call-offs**.
- On a saved order: Sales → Sales orders → the order → **Call-off schedules** panel → **Schedule
  call-offs**, or **Edit schedule** beside a line already scheduled.

Needs `orders.edit` (Sales / CSR, Order desk, Manager, Admin).

## Steps

1. Pick the **Line** (when the order has more than one open line).
2. **Add instalment** for each call-off and fill in its **Due** date, **Quantity** and **Customer
   reference** (their release or call-off number). Each new one starts with the last one's quantity,
   a week later: change what differs.
   For a regular release, fill them all in at once: a **quantity**, every **week**, **2 weeks** or
   **month**, and the first due date, then **Fill in …**. The last takes what is left over.
3. Check "n of m scheduled" under the rows.
4. Press **Save schedule** (or **Enter order** when entering the order).

## What you see afterwards

For each scheduled line: **Ordered**, **Scheduled**, **Unscheduled**, **Shipped** and
**Remaining**, and each instalment with its due date, reference, quantity, shipped, to deliver
and status (To deliver, Part shipped, Shipped).

## Rules

- The instalments together can't exceed the line's quantity. What isn't scheduled is the
  **unscheduled** balance, still to be called off.
- Quantities are whole numbers.
- If someone else saves the schedule while you have it open, your save is refused, so nobody's
  instalments are wiped. Close it, open it again and check.
- A cancelled or completed line has nothing **Remaining**: what was not shipped reads
  **Cancelled** or **Closed**.
- An instalment can't be cut below what has been shipped against it, or removed once anything
  has. One that shipped a little over keeps its quantity, and the later ones can still be changed.
- **Unscheduled** is what is left to ship that no instalment covers, so a release that shipped over
  leaves less of it.
- The line's quantity can't be cut below its schedule.
- Instalments are numbered in date order.
- The job is for the line's whole quantity, due on the line's due date. Set the line's due date
  to the first instalment's when the stock is needed by then.
- The shipment list shows one row per instalment on its date, plus one for the unscheduled
  balance ("Not scheduled").
- The line is **late** when its next unshipped instalment's date has passed.
- The invoice line reads "… (call-off REF)" so the customer can match it.
- The acknowledgement lists each instalment with its quantity, date and reference, then how many are
  still to be called off.
- What is still to be called off isn't on the
  [Delivery schedule](../despatch-finance/delivery-schedule.md), as it has no day yet.
- The customer's status page lists the instalments with their progress and ETA.

## Good to know

- If the customer wants a separate production run per delivery, enter each run as its own line
  instead.
- Reports → Inventory reports → **Customer stock status** shows stock held for customers
  ([Inventory reports](../purchasing-stock/stock-reports.md)).

## Coming from the old system

The old system's delivery slots on a line (`PCKt001es`) were switched off at RL Packaging. RL One's
call-offs work the same way: one job for the whole quantity.

## Related

- [Enter a sales order](enter-a-sales-order.md)
- [A sales order](sales-order-record.md)
- [Shipping](../despatch-finance/despatch-screen.md)
