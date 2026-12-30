---
title: Export invoices for accounting
summary: Download issued and posted invoices and credit notes as a CSV file, one row per line, and check its control totals by day, account and tax code against QuickBooks.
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

## Control totals

Click **Control totals** (needs `prices.view`) to see what the file for those dates comes to: how many
invoices and credit notes, before tax, tax and total for each currency, then **By day**, **By account**
and **By tax code**. After keying, the same totals in QuickBooks should match.

**Look at these before keying** lists invoices with a line on no account or no tax code, no exchange
rate, lines that don't add up to the total, or **Amended since it was issued**: a file you made before
that day has the old values.

[Supplier invoices](../purchasing-stock/match-a-supplier-invoice.md) has the same button for bills.

## What's in the file

One row per invoice line, with the invoice's values: invoice no, type, status, invoice date,
terms and due date (as the invoice was issued; empty on credit notes),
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
