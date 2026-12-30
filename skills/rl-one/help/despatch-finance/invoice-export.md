---
title: Export invoices for accounting
summary: Download issued and posted invoices and credit notes as a CSV file, check its control totals against QuickBooks, see which files accounting was given and what changed since, and list void numbers for the auditor.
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
3. Leave **Note these as given to accounting** ticked when the file is for QuickBooks (see
   [below](#corrected-since-export)). Untick it for a file only you will read. Shown to staff with
   `invoices.issue`.
4. Click **Download CSV**. RL One says "… invoice lines exported".

## Control totals

Click **Control totals** (needs `prices.view`) to see what the file for those dates comes to: how many
invoices and credit notes, before tax, tax and total for each currency, then **By day**, **By account**
and **By tax code**. After keying, the same totals in QuickBooks should match.

**Look at these before keying** lists invoices with a line on no account or no tax code, no exchange
rate, lines that don't add up to the total, or **Changed since export**: it changed after accounting was
given it, with both dates, so QuickBooks may have the old values.

[Supplier invoices](../purchasing-stock/match-a-supplier-invoice.md) has the same button for bills.

## What's in the file

One row per invoice line, with the invoice's values: invoice no, type, status, invoice date,
terms and due date (as the invoice was issued; empty on credit notes),
posting date, posting reference, period, customer code and name, currency, **exchange rate** (C$ per unit of the invoice's currency,
the rate of the order it bills; empty for C$), BOL, the invoice a
credit note credits, whether it is on account and the old invoice no. typed on it, narrative, line, order no, customer PO, product, description, whether it
is a charge or takes tax only, the income account and its name (what to key the line to:
[income accounts and charge items](income-accounts-and-charge-items.md)), quantity, price, per, goods value, tax code, tax rate, tax value, cost price, and
the invoice's goods, tax and total.

## Corrected since export

RL One notes when accounting was given each invoice: by this file, or by being marked posted. If
one is amended or voided after that, QuickBooks has the old values.

1. Open **Invoices** → **Corrected since export**. The file's message says how many there are too.
2. Open each one and see **Amendments** for what changed. Correct it in QuickBooks.
3. Click **Corrected in QuickBooks** on the invoice, or tick several and click it in the bar at the
   bottom. They leave the list. Marking one posted takes it off too.

Downloading another file does not take them off. Files downloaded before 30 December 2026 weren't
noted, so invoices only exported before then don't show.

## Files given to accounting

Lists every file you noted as given to accounting, and every batch marked posted, for sales and
supplier invoices: when (**Given**), **What**, **How**, **By**, how many **Documents** it had, and
**Changed since**: the ones changed after it, to open and correct in QuickBooks. "Removed" means the
document is no longer in RL One. A document leaves the list once it is noted **Corrected in
QuickBooks**. Needs `invoices.issue`. The last 100 show, from 30 December 2026 on.

## Void numbers

**Void numbers**, on the same page, lists every void invoice and credit note number for an auditor
asking about gaps: type, date, customer, amount, **Reason**, whether it was issued, when it was
voided and by whom. Set **Void numbers from** and **to** (invoice dates; this year to start with).
**Export CSV** saves the list.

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
