---
title: Fix a wrong shipment or invoice (which correction?)
summary: Pick the right fix for a wrong BOL or invoice: cancel, edit, amend, credit or void, depending on its status.
screens: ["/invoices", "/despatches/$despatchNo"]
roles: [accounts, purchasing, manager, admin]
---

# Fix a wrong shipment or invoice (which correction?)

What you do depends on what is wrong and how far the invoice has got.

| Situation | Do this | Needs |
| --- | --- | --- |
| Goods didn't go, or went on the wrong BOL, invoice still **To issue** | [Cancel the BOL](cancel-a-bol.md): stock back, line reopened, invoice voided | `despatch.edit` |
| Price, tax code or PO wrong, invoice **To issue** | [Edit](correct-a-pending-invoice.md) | `invoicing.edit` |
| Quantity billed, price, per, tax, cost, PO, date or notes wrong, invoice **Issued** | [Amend](amend-an-issued-invoice.md) with a reason | `invoices.amend` |
| Only the tax is wrong, invoice **Posted** | [Credit note, tax only](raise-a-credit-note.md#tax-only) | `invoices.credit` |
| Marked posted by mistake; it isn't in QuickBooks | [Undo posting](issue-and-post-invoices.md#marked-posted-by-mistake) with a reason | `invoices.issue` |
| The customer is given a percentage off, invoice **Issued** or **Posted** | [Credit note, percentage](raise-a-credit-note.md#a-percentage) | `invoices.credit` |
| Goods were billed ahead and won't ship, or a deposit is left over | [Billed, not shipped](invoices.md#billed-not-shipped): **Credit the difference**, or [move the deposit](deposits.md#what-is-left-over) | `invoices.credit` |
| Credit owed on an invoice from the old system, or for goodwill | [Credit on account](credit-on-account.md) | `invoices.credit` |
| The wrong customer was billed, invoice **Issued** or **Posted** | [Credit it, then bill the right customer](raise-a-credit-note.md#the-wrong-customer-was-billed) | `invoices.credit`, `invoicing.edit` |
| Anything else wrong, invoice **Posted** | [Credit note](raise-a-credit-note.md), and a manual invoice if more is owed | `invoices.credit` |
| The driver couldn't deliver and brought the load back, to go again | [Not delivered](not-delivered.md), then put the BOL on another trip | `despatch.edit` |
| Fewer goods arrived than were billed, invoice **To issue** | [Edit](correct-a-pending-invoice.md#bill-only-what-arrived) the quantity billed, with why | `invoicing.edit` |
| The load was short, damaged or refused | [Deal with the problem](deliveries-with-a-problem.md): a return, a credit note, or say why neither is needed | `despatch.edit`, `invoices.credit` |
| Who received it, or how the delivery went, is recorded wrong | [Correct delivery record](change-a-delivery-record.md) on the BOL | `despatch.edit` |
| The customer sent goods back | [Record a return](record-a-customer-return.md) on the BOL, then [credit it](credit-a-return.md) | `despatch.edit`, `invoices.credit` |
| Manual invoice raised in error, **To issue** | [Void](void-an-invoice.md) | `invoices.credit` |
| Credit note raised in error, **To issue** or **Issued** | [Void](void-an-invoice.md) | `invoices.credit` |
| Quantity, price credited, PO, date or notes wrong on an **Issued** credit note | [Amend](amend-an-issued-invoice.md#an-issued-credit-note) with a reason | `invoices.amend` |
| Credit note wrong, **Posted** | Bill the amount back on a [manual invoice](raise-a-manual-invoice.md) | `invoicing.edit` |
| Customer return recorded by mistake | [Cancel return](record-a-customer-return.md#recorded-by-mistake) | `despatch.edit` |
| Supplier return recorded by mistake | [Cancel](../purchasing-stock/return-goods-to-supplier.md#recorded-by-mistake) on the receipt | `purchasing.edit` |
| The customer complained | Raise a [complaint](../sales/complaints.md) and link what you did about it | `orders.edit` |
| Ship date, pallets, weights or notes on the BOL wrong | [Correct BOL](bol-page.md#correct-a-bol); the ship date only until the invoice is issued | `despatch.edit` |
| Freight wrong, invoice **To issue** | [Change freight](change-delivery-or-freight.md) on the BOL | `despatch.edit` |
| Carrier, method or window wrong | [Change delivery](change-delivery-or-freight.md) on the BOL | `despatch.edit` |

## Good to know

- An issued shipment invoice means the BOL stands: it can't be cancelled.
- Quantities on a shipment invoice come from the BOL. If the BOL is wrong, cancel and ship again
  before issue. If the goods left but didn't all arrive, edit the quantity billed before issue or
  amend it after (the BOL and stock don't change) or, once posted, credit it.
- Every amendment is kept on the invoice with who, when and why.

## Related

- [Invoices](invoices.md)
