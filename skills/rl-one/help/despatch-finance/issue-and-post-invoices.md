---
title: Issue and post invoices
summary: Mark checked invoices as issued, record when they were sent to the customer, then mark them posted once keyed into QuickBooks, with the export file.
screens: ["/invoices"]
roles: [accounts, manager, admin]
words: [invoice, issue an invoice, invoice an order]
---

# Issue and post invoices

Two steps for accounts. **Issue** records that the invoice is final; it then waits for
QuickBooks. **Mark posted** records that it is in QuickBooks. **Mark sent** records when it went to
the customer.

## Where

Delivery and invoicing → **Invoices**. Needs `invoices.issue` (Order desk, Accounts, Manager,
Admin).

## Issue

1. Open the **To issue** view. Check each invoice (open it; fix it with **Edit** if needed).
2. Print them ([print invoices](print-invoices.md)) and send them to the customers. Issuing
   emails nothing.
3. Tick them and click **Issue** in the bar at the bottom. For one, **Issue** is on its own page
   too.
4. **Invoice date**: leave blank to keep each one's own date (a shipment invoice is dated the
   day it shipped), or set one date for all. If an invoice is dated in a
   [closed month](close-a-period.md#after-it-is-closed), the box names it: it is issued dated today
   instead, and its due date follows. "There is no accounting period for January 2027" means next year
   hasn't been made yet ([Accounting periods](accounting-periods.md#next-year)): you can issue, and it
   counts in no month until somebody makes it.
5. If a **Tax warning** names invoices whose tax code may be wrong for where the goods went,
   check those first ([Correct a pending invoice](correct-a-pending-invoice.md)). You can issue
   them all the same. "PST was added to … because its goods went to BC" asks one thing: is that
   customer PST exempt? If not, the tax is right.
   A **Deposit warning** means one takes off a [deposit](deposits.md) the customer hasn't been billed
   for yet: issue the deposit too.
   **No payment terms** names customers whose invoices will print no terms and no due date: set the
   terms on the customer first. **Not set up yet** means the company has no GST number to print.
6. If an invoice has no PO and its customer wants one on every order (**No PO** in the register),
   the dialog asks **Why issue without the customer's PO?** Add the PO with **Edit** instead if
   you have it. The reason, who gave it and when stay on the invoice.
7. If a **delivery warning** lists invoices whose goods were short, damaged, refused or not
   delivered, each with its BOL and what happened, open them and [deal with the delivery](deliveries-with-a-problem.md) first, or issue
   them all the same. **Mark posted** warns too.
8. A **not delivered yet** note says which invoices bill goods nobody has recorded as delivered: on a
   trip that has not left or is still out, on no trip, a pickup not collected, a carrier's load with
   no delivery or signed BOL recorded, or goods their supplier has not delivered in full. Invoicing
   when goods ship is normal, so it only tells you. Look twice at a supplier's: the quantity may
   still change ([ship direct](ship-direct-from-supplier.md#what-the-customer-is-billed)).
9. A note says when an invoice bills freight on a **Collect** or **Third party** load, which somebody
   else pays the carrier for, and why if anyone said. If it is a mistake,
   [take the freight off](change-delivery-or-freight.md) first.
10. Confirm **Issue**. RL One says "… documents issued". They move to **Awaiting posting**.

Each goes into an accounting period: the open period its date falls in. From now on a change needs an [amendment](amend-an-issued-invoice.md)
or a [credit note](raise-a-credit-note.md).

## An invoice that needs the signed BOL

Some customers want the signed bill of lading with each invoice (**Signed BOL required to
invoice** on [the customer](../sales/edit-a-customer.md)). Until the BOL has a proof of delivery,
their invoice shows **Needs signed BOL** and can't be issued; in a batch it is left out and named.
Upload the signed BOL on the BOL's page ([Proof of delivery](proof-of-delivery.md)), or wait for
the driver's receipt, then issue it. **Signed copy on file** isn't enough, as there is no file to send. **With signed BOL** on the invoice's print page puts both in
one PDF to send ([Print invoices](print-invoices.md)).

## Mark sent

One **emailed** from RL One ([Email](invoices.md)) is recorded as sent by itself once the email has
gone. Record here what went another way: your own email, the post or a customer's portal.

1. Open the **Not sent** view: everything issued that has not been emailed from RL One
   or marked sent. Tick them and click
   **Mark sent**, or open one and click **Mark sent**.
2. **Sent by**: Email, Post, Customer portal or Another way. For one document, **Sent to** starts at
   the customer's email.
3. Tick **The signed BOL went with it** if it did, and click **Mark sent**.

The invoice shows when it was sent, by whom and how. Mark it again each time it is sent again: every
time is kept. Invoices brought over from the old system are not listed as not sent.

## Post

1. Key the invoices into QuickBooks.
2. Open **Awaiting posting**, tick them and click **Mark posted**.
3. **QuickBooks reference**: optional, e.g. the batch or journal number.
4. **Only where the period matches (…)**: ticked when every invoice is in the current period.
   Ticked, a batch holding an invoice from another period is refused and nothing is posted;
   untick to post them as well.
5. **Download the export file (CSV of the invoice lines)**: tick for the file of this batch.
6. Confirm **Mark posted**. RL One says "… documents marked posted to QuickBooks".

## Good to know

- An invoice [on hold for a price dispute](../sales/hold-for-a-price-dispute.md), or billing an
  order that is, can't be issued: the dialog names it. Clear the hold, or leave it out of the
  batch.
- Only To issue documents are issued and only Issued ones posted; a mixed selection shows the
  count each button will act on.
- Once posted, an invoice is corrected by a credit note, unless it was marked posted by mistake
  (below).
- **Mark posted** warns when a document was
  [corrected since accounting was given it](invoice-export.md#corrected-since-export).
- If the batch fails, nothing in it changes.
- An invoice whose tax code has no rate is refused ("uses tax codes with no rate"), so nothing
  goes out at 0% by mistake. Set the code's rate on Setup → Codes (0 for a zero-rated code)
  and issue again: lines raised at 0% on it are then charged its rate.
- Without an accounting calendar, posting with the period tick fails: untick it.

## Marked posted by mistake

Open the invoice or credit note and click **Undo posting** (needs `invoices.issue`). Type the
**Reason** and confirm. It goes back to **Awaiting posting**, its posting date and reference are
cleared, and it can be amended again. Who undid it and why is listed under **Amendments**.

Nothing changes in QuickBooks: if it was keyed there, take it out or correct it there too.

## Coming from the old system

Replaces printing and updating invoices to Sage (`PCKm012`, `SAGESOPs001`, `SAGESOPs008`).
RL One feeds QuickBooks by file and marks; it has no live link.

## Related

- [Invoice export](invoice-export.md)
- [Close a period](close-a-period.md)
