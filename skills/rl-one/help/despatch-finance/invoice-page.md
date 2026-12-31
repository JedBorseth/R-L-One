---
title: An invoice's page
summary: One invoice or credit note: totals, details, lines, amendments, credit notes against it and goods returned.
screens: ["/invoices/$invoiceNo"]
roles: [accounts, manager, admin, sales, purchasing, readonly]
---

# An invoice's page

## Where

Click an invoice number anywhere, or **Open full page** in the register's side sheet. Needs
`invoicing.view`.

## What's on it

- **Tax warning**: on a To issue invoice for goods sent to another province but taxed at the
  customer's code instead of that province's, or whose tax code has no rate or is not the one for the
  place it is charged in. It stays above the tabs. See [Correct a pending invoice](correct-a-pending-invoice.md).
- **Deposit warning**: a To issue invoice takes off a [deposit](deposits.md) that is still to issue
  itself. Issue the deposit first, or both together.
- **On hold for a price dispute**: the invoice, or an order it bills, is held, so it can't be
  issued. **Clear hold** releases the invoice; an order's hold is cleared on the order. See
  [Hold an order or invoice for a price dispute](../sales/hold-for-a-price-dispute.md).
- **No PO**: the customer wants a PO on every order and this invoice has goods without one. Add it
  with **Edit**, or give a reason when issuing. The reason then shows here.
- **No payment terms**: the customer has none, so the invoice prints no terms and no due date. Set
  them on the customer.
- **Delivery warning**: the goods it bills were short, damaged, refused or not delivered, and nothing
  has been returned or credited yet. One that came back on our own truck says it waits for another trip. Open the BOL it names to
  [deal with it](deliveries-with-a-problem.md). You can still issue and post the invoice. It warns the same way
  when goods it bills came back and are [not credited yet](credit-a-return.md), or when it bills goods a
  second time after they came back and shipped again.

- **Amended after accounting was given it**: QuickBooks has the old values. Correct it there, then
  click **Corrected in QuickBooks** ([Corrected since export](invoice-export.md#corrected-since-export)).
- **On account**: a [credit on account](credit-on-account.md), not checked against an invoice.

Under the header are the invoice's tabs: **Details** (below), **Comments** and **History** (who
changed what). See [A record's tabs](../general/record-tabs.md). On **Details**:

- **Totals**: Goods, each tax on its own line, Total and currency (with `prices.view`), a US$
  one with its C$ figure beside it. A US$
  invoice carries its order's US$ prices and rate, never converted again
  ([Orders in US dollars](../sales/orders-in-us-dollars.md)).
- **Details**: Customer, Date, BOL, Customer PO, Sales order ("Several: see the lines" for a
  BOL of more than one order), Rep, Terms, Due, Credits invoice (on a credit note), **Replaced by**
  and **Raised after credit** (a credit note and the invoice raised in its place), **Deposit for**,
  **Deposit taken off on** and **Deposit left** (a [deposit](deposits.md)), Issued, **Sent**, Posted,
  **Accounting period**, Posting reference, Narrative, **Goods back** (credit notes: whether the goods
  came back), Invoice
  only (manual invoices) and Created, and the BOL's shipping details (Shipped on, Carrier,
  weights, volume, pallets, and the weight per pallet on goods for the United States).
- **Lines**: Line, Part, Description (charges marked), Customer PO, Order, Quantity, Price,
  Goods, Tax code, Tax and **Income account** (the account accounting keys the line to; never
  printed: see [income accounts and charge items](income-accounts-and-charge-items.md)). The
  part opens the item at the version invoiced (a stock part opens its stock page). Under a line that
  shipped on a BOL, how it sits on its pallets ("3 × 3,200, 1 × 3,204"), when that is known.
- **Prints on this invoice to the United States**: the origin and maker lines
  ([below](print-invoices.md#goods-for-the-united-states)).
- **Emails**: who the invoice was emailed to, when and by whom, and any try that didn't go out.
- **Sent to the customer**: each time, when it was emailed or
  [marked sent](issue-and-post-invoices.md#mark-sent) more than once.
- **Amendments**: each change made after issue, a void or an undone posting, with when, who, what, old and new value and
  the reason.
- **Credit notes against this invoice**, **Returns it credits** and **Goods returned against
  its BOL**.

An issued invoice keeps the customer's address, terms (so its due date) tax number and rep, and the
delivery address, from the day it was issued: changing the customer later doesn't change it. One
still To issue follows the customer.

## Buttons

Shown only where they apply:

| Button | When | Needs |
| --- | --- | --- |
| **Issue** | To issue, not waiting for a signed BOL | `invoices.issue` |
| **Edit** | To issue | `invoicing.edit`, `prices.view` |
| **Issue**, then **Mark posted** | To issue, then Issued | `invoices.issue` |
| **Price hold** | To issue, not a credit note, not held already | `invoicing.edit` |
| **Amend** | Issued | `invoices.amend`, `prices.view` |
| **Raise credit note** | Issued or Posted, not a credit note | `invoices.credit` |
| **Void** | A manual invoice, To issue; a credit note, To issue or Issued | `invoices.credit` |
| **Email invoice** / **Email credit note** | Issued or Posted | `invoicing.edit`, `prices.view`, `contacts.view` |
| **Mark sent** | Issued or Posted | `invoices.issue` |
| **Replaced by** | A credit note, not void | `invoices.credit` |
| **[Bill another customer](raise-a-credit-note.md#the-wrong-customer-was-billed)** | A credit note against an invoice, not void, that names no replacement yet | `invoices.credit`, `invoicing.edit`, `prices.view` |
| **Undo posting** | Posted | `invoices.issue` |
| **Print invoice** / **Print credit note** | Always | `invoicing.view` |

## Email it to the customer

1. Click **Email invoice** (or **Email credit note**).
2. Check **To**. The customer's contact marked for **Invoices and credit notes** is filled in
   ([contacts](../sales/customer-contacts.md)), else the account's own email. Separate addresses
   with commas.
3. **With signed BOL** puts the shipment's signed BOL after the invoice, in the same PDF. It is
   offered when the BOL has a [proof of delivery](proof-of-delivery.md). For a customer who requires
   it, it is always on.
4. Check the **Subject**, the **Message** and the PDF beside them, then click **Send email**.
   The PDF has the name it downloads as: the customer's PO, the items, the number and the date.

Nothing goes until you press **Send email**. It goes from orders@rlpackaging.ca; you get a copy,
and replies come to you. If it doesn't go, the dialog says why and nothing is recorded as sent.

A PDF over 2.2 MB, usually with a long scanned BOL, can't be attached: the email has a link to it
instead, which the customer opens without signing in, for 30 days. The dialog says so before you
send. "This PDF is too big to email from here" means over 12 MB: **Download PDF** in the dialog and
send it from your own mailbox.

To email several at once, tick them in the
[register](invoices.md#email-several-invoices).

## Related

- [Correct a pending invoice](correct-a-pending-invoice.md)
- [Amend an issued invoice](amend-an-issued-invoice.md)
- [Raise a credit note](raise-a-credit-note.md)
