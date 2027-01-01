---
title: On-time shipping
summary: Every delivery the dashboard's on-time figure counts, whether it was on time, late, not delivered or late and not all shipped.
screens: ["/reports/on-time-shipping"]
roles: [admin, manager, sales, purchasing, production, shopfloor, accounts, readonly]
---

# On-time shipping

The list behind **On-time shipping** on the dashboard: which deliveries were on time, and which
count against us.

## Where

Reports → Order reports → **On-time shipping**. Needs `despatch.view`. The dashboard's tile
opens it for this week.

## Steps

1. Set **Shipped from** and **To**. They start at the first of this month to today;
   **Period** sets both to last month, this year and so on.
2. Narrow it to one **Customer** if you like.
3. Read the share at the top ("44% · 4 of 9 on or before due"), then the rows, those against us
   first. **Why** says what kept each from being on time: "Came back: Customer closed. Going again
   01/04/27 on RT-103", "On no trip yet", "132 still to ship".
4. **Download CSV** opens the same rows in Excel. **Print** opens a landscape PDF.

## What counts

A delivery is an order line, or one call-off of a line called off in instalments. Each counts once:

- **On time**: the last of it reached the customer on or before the day it was due.
- **Late**: it got there after that day, or is still on its way past it.
- **Not delivered**: refused, or it came back and was returned.
- **Late, not all shipped**: due before the **To** date with some still to ship, however old.
  **To ship** says how much. It counts whatever dates you pick, until the rest goes.

When each kind of load counts as having reached the customer:

- **A carrier's load**: on its ship date, as nobody tells us when it arrives. If someone
  [records its delivery](record-delivery-from-the-office.md), that day counts instead.
- **Our own truck**: when the driver records the delivery.
- **A pickup**: when it is recorded as collected.
- **Shipped direct by the supplier**: the day on the PO's receipt.
- Any of them with a signed copy uploaded, or marked **Signed copy on file**, has arrived too.

Until then it is **Not delivered** on [BOLs](bols.md), **By shipped line**. It isn't counted here
before its due date, and is **Late** once that has passed.

## Good to know

- **Due** is the day first promised when we moved the date, unless the customer asked for the move
  or the first date was a mistake. For one not all shipped it is the day it is due now.
- Shipments brought over from the old system count by their ship date.
- **Off by** of a load still on its way goes by the soonest it can arrive: today, or the day of the
  trip it is on.
- **Why** is about the BOL that came last, and names it when that isn't the one in the **BOL** column.
- [BOLs](bols.md), **By shipped line** has a row for each load, so a line shipped in two loads is
  there twice. Its share on or before due is the same as here for the same dates.
- Only what is settled by today counts. With a **To** date still to come the report counts up to
  today, and says "up to today" beside the share. When **Shipped from** is after today there is no
  percentage: it says the dates haven't started yet, and lists only what is late now.
- Lines due before **Shipped from** and still not all shipped are said beside the share: "28 carried
  over from December, still not all shipped". They count against these dates, as they are late today. But
  while they are all there is, as in the first days of a month, there is no percentage.
- On a narrow screen To ship and Call-off are left out first, and **Why** is read by pointing at the
  result. They still print and are in the CSV; **Show them** under the table brings them back.
- Shipped and still to ship are as they stand today, also when the dates are in the past.

## Related

- [Dashboard panels and morning numbers](../general/dashboard-panels.md)
- [BOLs](bols.md)
- [Orders due](orders-due.md)
