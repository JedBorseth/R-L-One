---
title: Gross profit by job
summary: What each completed job sold for, what it was quoted to cost and what it cost, with its margin, by customer or rep.
screens: ["/reports/job-profit"]
roles: [manager, admin, estimating, accounts]
---

# Gross profit by job

The jobs completed between two dates: what each sold for, what it was quoted to cost, what it
really cost, and the profit left. Use it to find the jobs and customers that make less than they
were quoted to.

## Where

Reports → Production reports → **Gross profit by job**. Needs `costs.view` (Order desk, Quoting,
Purchasing, Accounts, Manager, Admin). Sales, gross profit and margins also need `prices.view`, so
Purchasing sees the costs alone.

## Steps

1. Set **Completed from** and **Completed to**. They start at the first of this month to today.
2. Narrow it to one **Customer** (by name) or one **Rep**'s customers.
3. **Group by** Customer or Rep for a subtotal each.
4. **Download CSV** opens the same rows in Excel. **Print** opens a landscape PDF.

## The columns

- **Sold**: what shipped. While the order line still has some to ship, what was ordered.
- **Sales**: Sold at the line's price.
- **Quoted cost**: Sold at the cost the item was quoted at when the line was ordered or last amended.
- **Material**, **Labour**, **Outwork and sundries** (work suppliers did, and things bought for the job
  on a [sundry PO line](../purchasing-stock/raise-a-purchase-order.md) that names it), **Landed
  charges** (its share of the freight, duty, tariff and other supplier charges on what was bought for
  it), and **Actual cost**, the four together: the same figures as the job's **Cost so far**.
- **Gross profit**: Sales less Actual cost. **Margin** is that as a share of Sales, and **Quoted
  margin** the share the quote expected.
- **Check**: why a job's cost looks short. **No material booked**: no board or other material was issued
  to it. **Under half the quoted cost**: something is probably still to book. **No costs recorded**:
  nothing at all was booked, so its profit isn't known.

## Good to know

- Everything is in Canadian dollars. A US dollar order is turned into Canadian at the order's own
  rate.
- Tax, order charges (plates, dies, pallets) and freight are not in Sales. Overheads and our own
  delivery are not in the actual cost, but a quoted cost can include overhead, so compare the two
  margins with that in mind.
- A dash means the cost isn't known: the item was never costed, or nothing was issued or booked on
  the job. Those jobs are left out of the total margin and gross profit, and a note above the list
  counts them. A total shows a dash too when none of its jobs has a cost.
- A note above the list counts the jobs with something under **Check**. Their margins, and the totals with
  them in, may read too high: issue the board or book the time on the job, and the figures correct
  themselves. The job's page says the same under **Margin**.
- Time booked on a machine with no labour rate costs $0.00, so the profit reads too high. A note names
  the machines. These notes are on the printed copy and in the CSV too.
- Extra made and kept in stock still counts in the job's cost, so a job that ran over looks dearer.
- A kit shows once, with its components in its material cost. Stock jobs, samples and **Make only**
  lines are left out: they have no sale.
- An order line whose job was split shows once, on its first job, with the costs of all its jobs. It
  appears once the last of them is completed, on that day.
- A cost booked later changes the job's figures here.
- The same figures for one job are under **Margin** on [the job's page](job-page.md).

## Coming from the old system

Replaces Gross Profit Analysis (`PCKp035`), which went by invoice.

## Related

- [Using the production reports](production-reports.md)
- [Reconcile a job](reconcile-job.md)
