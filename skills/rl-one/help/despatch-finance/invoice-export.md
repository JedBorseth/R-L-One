---
title: Export invoices for accounting
summary: Download issued and posted invoices and credit notes as a CSV file, one row per line, by invoice or posting date.
screens: ["/finance/export"]
roles: [accounts, manager, admin]
---

# Export invoices for accounting

A spreadsheet of invoice lines for accounting or for checking against QuickBooks.

## Where

Finance → **Invoice export**. Needs `invoicing.view`; money needs `prices.view` and costs
`costs.view`.

## Steps

1. Under **Extract invoice details**, set **From** and **To**.
2. **Date used**: **Invoice date**, or **Posting date** (then only invoices marked posted count).
3. Click **Download CSV**. RL One says "… invoice lines exported".

## What's in the file

One row per invoice line, with the invoice's values: invoice no, type, status, invoice date,
posting date, posting reference, period, customer code and name, currency, **exchange rate** (C$ per unit of the invoice's currency,
the rate of the order it bills; empty for C$), BOL, the invoice a
credit note credits, narrative, line, order no, customer PO, product, description, whether it
is a charge, the income account and its name (what to key the line to:
[income accounts and charge items](income-accounts-and-charge-items.md)), quantity, price, per, goods value, tax code, tax rate, tax value, cost price, and
the invoice's goods, tax and total.

## Good to know

- Credit notes count negative (quantity and money), so the lines' goods and tax values add up. The
  invoice's goods, taxes and total repeat on each of its lines, so don't add those: for GST and PST
  use [Sales tax](sales-tax.md).
- Pending (To issue) and void invoices are never in it.
- "No issued invoices or credit notes in those dates." means nothing to export.
- Posting a batch can download the same file for just that batch
  ([issue and post](issue-and-post-invoices.md)).
- It is a plain file. The link to QuickBooks itself is on [Setup → QuickBooks](quickbooks.md); it does not send invoices yet.

## Coming from the old system

Replaces Export Invoice Details (`PCKs013`).

## Related

- [Invoices](invoices.md)
- [Sales tax](sales-tax.md)
