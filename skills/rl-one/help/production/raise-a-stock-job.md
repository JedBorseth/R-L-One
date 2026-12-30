---
title: Raise a stock job
summary: Make an item for stock, with no sales order, using the item's route.
screens: ["/production"]
roles: [production, manager, admin]
---

# Raise a stock job

Most jobs are raised for you when a sales order is saved: one job per order line. Raise a stock
job when you want to make an item for stock with no order.

## Where

Production → **Production** → **New stock job**. Needs `production.edit` (Order desk, Production /
Planning, Manager, Admin).

## Steps

1. **Part**: search by part number or description and pick the item.
2. **Quantity**: how many to make.
3. **Due**: the date it should be done.
4. **Job notes** (optional).
5. Press **Raise job**. RL One says "Job 10234 raised for stock" and opens it.

## Good to know

- The job takes the item's route and is planned on its suggested days straight away (see
  [Plan the week](plan-the-week.md)); move steps on the [planning board](planning-board.md).
- Its stock goes in at the item's cost for that quantity.
- A job with no steps shows under **Jobs with no route** on Planning. Add steps on the job (see
  [Change a job's route](change-a-job-route.md)) and set the item's route for next time.
- To make a sample for a customer, use **Make sample** on the sample request instead: the item need
  not be approved and nothing goes into stock. See
  [Request a sample](../estimating/request-a-sample.md).
- Order jobs are raised from Sales orders (see the Sales help).

## Coming from the old system

Stock jobs no longer carry the customer `STOCK`: they show as "Stock job".

## Related

- [Plan the week](plan-the-week.md)
- [Print job sheets](print-job-sheets.md)
