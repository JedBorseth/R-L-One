---
title: Sales tax for a filing period
summary: The GST, PST and other tax charged on invoices between two dates, less credit notes, and the tax paid to suppliers, for the tax returns.
screens: ["/finance/sales-tax"]
roles: [accounts, manager, admin, sales]
---

# Sales tax for a filing period

What to put on the GST and PST returns for the tax you charged, and the tax you paid suppliers.

## Where

Finance → **Sales tax**. Needs `prices.view`.

## Steps

1. Set **From** and **To**, or pick **Last month**, **This year** and so on under **Period**, or click
   **Last quarter** (calendar quarters). It opens on last month.
2. Read any note at the top: pending invoices dated in the period aren't counted until they are
   issued, so issue them first.
3. **Tax to report** has a row for each tax (GST, PST…): **Sales it applies to** and **Tax
   charged**, after credit notes. The last row is all sales, taxed or not.
4. **By tax code** breaks it down, with invoiced and credited amounts apart. **Export CSV** saves it.
5. **Tax paid to suppliers** (needs `costs.view`) has the tax on the supplier invoices that count in
   the period, less their credit notes. It says how many have no tax recorded: open those and **Edit** them.

## Good to know

- It counts our issued and posted invoices by **invoice date**, not by accounting period or
  posting date.
- A supplier's bill counts by its invoice date too, unless it came in after its own month was
  closed: then by the **Counted on** date its page shows, so a closed month's figures stay as they were.
- Everything is in Canadian dollars. A US dollar invoice counts at its own exchange rate; one with no
  rate is named at the top and left out.
- Each invoice counts once. Don't add up the tax columns of the
  [invoice export](invoice-export.md): they repeat the invoice's tax on every one of its lines.
- A tax code of two taxes (GST + PST) has a row for each, over the same sales, so don't add the
  sales of those rows together.
- Tax paid counts only bills [matched in RL One](../purchasing-stock/match-a-supplier-invoice.md). One
  keyed only in QuickBooks isn't in it. Which of it you can claim back is for accounting to say.

## Coming from the old system

New: the old system had no tax total for a period.

## Related

- [Invoice export](invoice-export.md)
- [Close a period](close-a-period.md)
- [Code tables](../general/code-tables.md) (tax codes)
