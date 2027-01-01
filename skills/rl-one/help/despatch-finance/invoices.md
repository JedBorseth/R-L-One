---
title: Invoices
summary: The invoice register, with what accounts still has to issue or post to QuickBooks, monthly figures and the batch actions.
screens: ["/invoices"]
roles: [accounts, manager, admin, sales, purchasing, readonly]
---

# Invoices

Every invoice, manual invoice and credit note, and accounts' work queue: what is waiting to be
issued and what is waiting to be posted to QuickBooks.

## Where

Delivery and invoicing → **Invoices**. Needs `invoicing.view`. Money shows only with
`prices.view`.

## What's on it

- **Not set up yet**, for staff who invoice: the GST number, How to pay, income accounts or accounting periods
  that are still empty, each with a link to where it is set
  ([Company details](../general/company-details.md#when-something-is-missing)).
- Figures: **To issue**, **Awaiting QuickBooks posting**, **Net invoiced** this month (against
  the same days of last month, with a 12-month sparkline) and **Credit notes** this month. Net invoiced,
  the credit notes, the chart and the month's table count issued and posted documents only, as the
  finance reports do: one still **To issue** is in its own figure until it is issued.
- **Invoiced by month**: goods invoiced and credited, last 12 months.
- **… so far**: this month by document type (Shipment invoices, Manual invoices, Credit notes),
  with Net goods, Tax and Gross.
- [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds all
  of these away and leaves the register.
- **Register**: the last 12 months, plus anything older still waiting on accounting. For older
  ones, set **Dated from** and **to** above the list: every invoice in those dates, however long ago.
  **Show the last 12 months** goes back.

## The register

Views: **All**, **To issue**, **Not sent** (issued, and neither emailed
from RL One nor [marked sent](issue-and-post-invoices.md#mark-sent)), **Awaiting posting**, **Posted** and **Corrected since export** (changed
after accounting was given them: [correct them in QuickBooks](invoice-export.md#corrected-since-export)). Search by number, customer or
PO; filter by Type, Customer or Status, or by **Terms: No payment terms** for those still to
issue whose customer has none. In To issue, sort **By customer** or **By BOL no.**

Columns: Number, Type (Invoice, Manual invoice, Credit note), Code, Customer, Date, Customer PO,
Order, BOL, Credits (the invoice a credit note credits, or On account), Total and Status (**To issue**,
**Issued**, **Posted**, **Void**). Beside a To issue status, **Price hold** means the invoice or its
order is held for a price dispute, and **No PO** that its customer wants a PO and it has none
([issue and post](issue-and-post-invoices.md)). **Not sent** marks one issued and not sent yet. Tick Email, Items, Goods excl. charges, Charges, Goods and Tax
under **View → Columns** to see them too.

An order's **All invoices** link opens the register for that order only, headed **Order 123**;
**Show all invoices** goes back to the whole register.

A part's **Invoices** button (on the part's page in Inventory) opens the register for that
part only, headed **By part**: every invoice and credit note with a line for it, whenever it
was raised.

Click a row to open it in a side sheet (lines, tax, totals, credit notes; **Open full page**). Its
lines show the income account each is charged to, when they have one.

## Billed, not shipped

Above the register when there are any: goods [billed ahead](raise-a-manual-invoice.md#invoice-from-an-open-order)
on an order line that closed or was cancelled before they shipped, and [deposits](deposits.md) left
on an order that has closed. The customer has been billed for something they won't get. Accounts also
see how many under **Waiting on you** on their dashboard, and the order shows its own.

**Credit the difference** (needs `invoices.credit`) opens a credit note for that invoice, with the
quantity and reason filled in. One still **To issue** has to be issued first. It leaves the list once
credited, or if the line is opened again. Nothing is credited on its own.

## Buttons

- **Print a range**: [print invoices](print-invoices.md) by number, date or customer.
- **New manual invoice**: [create one](raise-a-manual-invoice.md). Needs `invoicing.edit`.
- **New credit on account**: [credit a customer without an invoice](credit-on-account.md). Needs
  `invoices.credit`.
- Tick rows for the batch bar: **Issue**, **Mark posted**, **Email**, **Mark sent** and **Print**
  ([issue and post](issue-and-post-invoices.md)). A posted one can be ticked to email or print it
  again, or to mark it sent. The bar shows the total picked, credit notes
  taken off, one total for each currency ("$600.00 + $150.00 USD ($210.00 CAD)").

## Email several invoices

Needs `invoicing.edit`, `prices.view` and `contacts.view`.

1. Tick the invoices and credit notes. Only issued and posted ones can go; the count on **Email**
   says how many.
2. Click **Email**. RL One makes one email for each customer, with all of theirs in one PDF, and
   shows them one after another ("Email 1 of 3").
3. For each, check **To**, the message and the PDF. Untick a document to leave it out. **With
   signed BOLs** puts each signed BOL after its invoice; for a customer who requires them it is
   always on, and an invoice still waiting for its signed BOL is left out and named.
4. Click **Send email**, or **Skip** to go on without sending. **Stop here** ends the run.

Nothing goes that you haven't seen and sent. Each invoice's page lists the email.

## Good to know

- Shipment invoices are raised by the BOL; nothing here makes one.
- Totals on this page are in C$: a US$ invoice is counted at the rate of the order it bills
  ([Orders in US dollars](../sales/orders-in-us-dollars.md)).
- RL One never sends an invoice by itself: accounts email or print them, then post them to
  QuickBooks. An envelope beside the customer means it wants its invoices by email, not that
  one was sent.

## Coming from the old system

Replaces Invoices Not Updated (`PCKe013`) and Invoice/Credit Notes (`SOPe002`).

## Related

- [One invoice](invoice-page.md)
- [Which correction?](which-correction.md)
