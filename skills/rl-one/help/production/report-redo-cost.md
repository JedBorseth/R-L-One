---
title: Redo cost
summary: What the material issued to jobs that make goods again cost each week, by job, with the return or complaint behind it.
screens: ["/reports/redo-cost"]
roles: [manager, admin, estimating, purchasing, accounts]
---

# Redo cost

The material that went into making goods a second time, week by week, and why.

## Where

Reports → Production reports → **Redo cost**. Needs `costs.view` (Manager, Admin, Quoting,
Purchasing, Accounts). **Redo material** on the dashboard opens it for this week.

## Steps

1. Set **Issued from** and **Issued to**. They start at the first of this month to today.
2. Narrow it to one **Customer** (the account code) if you like.
3. Read the total for each week, and the total at the bottom.
4. **Download CSV** opens the same rows in Excel. **Print** opens a landscape PDF.

## Which jobs count

A job is a redo when:

- it was raised from a [customer return](../despatch-finance/customer-returns.md) with **Make them
  again**; or
- a [complaint](../sales/complaints.md) links it as the **Redo job**, or links its order as the
  **Redo order**.

A job split off a redo is one too. A job nobody linked can't be known as a redo, so link it on the
complaint.

## The columns

- **Because of** and **Reason**: the return or complaint, and why.
- **First order**: the order the goods were for the first time.
- **Material**: the board and other material issued to the job that week, at the cost of the pallets
  it came from, less what was put back.

## Good to know

- A job shows once for each week it was issued material. One raised in the dates with nothing issued
  yet shows at $0.00, until it is cancelled.
- Labour, outwork and freight are not in it. They are under **Cost so far** on [the job's
  page](job-page.md).
- Everything is in Canadian dollars.

## Related

- [Using the production reports](production-reports.md)
- [Gross profit by job](report-job-profit.md)
- [Which correction?](../despatch-finance/which-correction.md)
