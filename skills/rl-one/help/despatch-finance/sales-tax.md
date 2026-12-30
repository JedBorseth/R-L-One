---
title: Sales tax for a filing period
summary: The GST, PST and other tax charged on invoices between two dates, less credit notes, each invoice counted once, for the tax returns.
screens: ["/finance/sales-tax"]
roles: [accounts, manager, admin, sales]
---

# Sales tax for a filing period

What to put on the GST and PST returns for the tax you charged.

## Where

Finance → **Sales tax**. Needs `prices.view`.

## Steps

1. Set **From** and **To**, or click **Last month** or **Last quarter** (calendar quarters). It
   opens on last month.
2. Read any note at the top: pending invoices dated in the period aren't counted until they are
   issued, so issue them first.
3. **Tax to report** has a row for each tax (GST, PST…): **Sales it applies to** and **Tax
   charged**, after credit notes. The last row is all sales, taxed or not.
4. **By tax code** breaks it down, with invoiced and credited amounts apart. **Export CSV** saves it.

## Good to know

- It counts issued and posted invoices by **invoice date**, not by accounting period or posting date.
- Everything is in Canadian dollars. A US dollar invoice counts at its own exchange rate; one with no
  rate is named at the top and left out.
- Each invoice counts once. Don't add up the tax columns of the
  [invoice export](invoice-export.md): they repeat the invoice's tax on every one of its lines.
- A tax code of two taxes (GST + PST) has a row for each, over the same sales, so don't add the
  sales of those rows together.
- Tax you paid suppliers isn't recorded in RL One. Take input tax credits from QuickBooks.

## Coming from the old system

New: the old system had no tax total for a period.

## Related

- [Invoice export](invoice-export.md)
- [Close a period](close-a-period.md)
- [Code tables](../general/code-tables.md) (tax codes)
