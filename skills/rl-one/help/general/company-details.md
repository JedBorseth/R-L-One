---
title: Company details
summary: RL Packaging's name, address, contact details, tax registrations, payment details, the stock board overage, the yield tolerance for finished jobs, how often ink is counted, how many first orders a pro forma customer prepays and the revenue-per-labour-hour target, as printed on invoices, credit notes and BOLs.
screens: ["/setup/company"]
roles: [admin, manager, sales, estimating, production, purchasing, accounts, readonly]
---

# Company details

RL Packaging's own details, printed on the documents RL One makes.

## Where

Setup → Company and access → **Company**. Anyone who can view setup can look; **only an Admin can change it**
(managers can't, because these are the company's legal and tax details). **Accounts** can change the **Tax
registrations** too (`company.tax`), and nothing else here: how to pay stays with an Admin.

## What's on it

- **Name and address** ("Printed under the logo"): Company name, Address lines, City, Province
  or state, Postal code, Country, Phone, Email. Printed at the top of every invoice, credit
  note and customer's copy of a quote, and as "Shipped from" on BOLs.
- **Tax registrations** ("Printed in the footer of invoices and credit notes"): a name (such as
  GST) and number for each; **Add registration** for another, up to six. A tax code's own
  registration number (on [Code tables](code-tables.md) → Tax codes) wins for that tax.
- **Payment details**: **How to pay**, printed on invoices under "Remit to", after the address,
  with the due date from the customer's terms.
- **Invoices to the United States**: **Origin** ("Product of Canada") and **Maker**
  ("Manufactured by …"), printed on every invoice whose goods ship to a United States address
  ([what prints](../despatch-finance/print-invoices.md#goods-for-the-united-states)). Empty, that
  line isn't printed.
- **Issuing stock board**: **Stock board overage (%)**, 5 unless changed. A job cut from stock
  sheets is issued this many percent more sheets than it needs, rounded up, unless whoever
  issues it chooses another percent for the job. Board bought for a job gets none. 0 issues
  exactly what jobs need; up to 10, the most that can be chosen. See [Issue board to a job](../production/issue-board.md).
- **Checking finished jobs**: **Yield tolerance (%)**, 5 unless changed, up to 50. When a job's
  last booking to stock, or its reconciliation, is further than this from what the board issued
  should give (sheets × number up), whoever books it is asked why. See
  [Book to stock](../production/book-to-stock.md) and [Reconcile a job](../production/reconcile-job.md).
- **Counting ink**: **Count ink every (days)**, 30 unless changed, from 1 to 365.
  [Ink to order](../purchasing-stock/ink-to-order.md) flags an ink whose on hand hasn't been
  counted in that many days as **Count due**.
- **New customers paying first**: **First orders paid for before shipping**, 2 unless changed, from 1 to 99. A
  customer put on credit status **Pro forma** starts with this number; customers already on it keep
  theirs. See [Orders paid for before they ship](../sales/orders-paid-before-shipping.md).
- **Morning numbers**: **Revenue per labour hour target ($)**, which the dashboard compares
  with invoiced goods per labour hour booked, month to date. Leave it empty for no target.
  Only shown to staff who can see selling prices.

## Steps

1. Change the fields.
2. Click **Save company details**. "Company details saved".

## When something is missing

**Invoices**, an invoice's page, **Sales tax** and **Invoice export** show **Not set up yet** while the GST
number, How to pay, the [income accounts](../despatch-finance/income-accounts-and-charge-items.md) or the
[accounting periods](../despatch-finance/accounting-periods.md) they need are empty, with a link to where
each is set. The note goes once it is filled in.

## Good to know

- Leaving the screen with changes you haven't saved asks first.
- Two admins can edit it at once: each save changes only the fields that person changed.
- The company needs a name; each tax registration needs both a name and a number.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](record-history.md)).

## Related

- [Dashboard panels and morning numbers](dashboard-panels.md)
- [Code tables](code-tables.md)
