---
title: Issue and post invoices
summary: Mark checked invoices as issued (sent to the customer), then posted once keyed into QuickBooks, with the export file.
screens: ["/invoices"]
roles: [accounts, manager, admin]
---

# Issue and post invoices

Two steps for accounts. **Issue** records that you have sent the invoice to the customer; it
then waits for QuickBooks. **Mark posted** records that it is in QuickBooks.

## Where

Delivery and invoicing → **Invoices**. Needs `invoices.issue` (Order desk, Accounts, Manager,
Admin).

## Issue

1. Open the **To issue** view. Check each invoice (open it; fix it with **Edit** if needed).
2. Print them ([print invoices](print-invoices.md)) and send them to the customers. Issuing
   emails nothing.
3. Tick them and click **Issue** in the bar at the bottom.
4. **Invoice date**: leave blank to keep each one's own date (a shipment invoice is dated the
   day it shipped), or set one date for all.
5. If a **Tax warning** names invoices sent to another province but taxed at the customer's code,
   check those first ([Correct a pending invoice](correct-a-pending-invoice.md)). You can issue
   them all the same.
6. If an invoice has no PO and its customer wants one on every order (**No PO** in the register),
   the dialog asks **Why issue without the customer's PO?** Add the PO with **Edit** instead if
   you have it. The reason, who gave it and when stay on the invoice.
7. If a **delivery warning** names invoices whose goods were short, damaged, refused or not
   delivered, open them and [deal with the delivery](deliveries-with-a-problem.md) first, or issue
   them all the same. **Mark posted** warns too.
8. Confirm **Issue**. RL One says "… documents issued". They move to **Awaiting posting**.

Each goes into an accounting period: the open period its date falls in, or the current one
if that period is closed. From now on a change needs an [amendment](amend-an-issued-invoice.md)
or a [credit note](raise-a-credit-note.md).

## An invoice that needs the signed BOL

Some customers want the signed bill of lading with each invoice (**Signed BOL required to
invoice** on [the customer](../sales/edit-a-customer.md)). Until the BOL has a proof of delivery,
their invoice shows **Needs signed BOL** and can't be issued; in a batch it is left out and named.
Upload the signed BOL on the BOL's page ([Proof of delivery](proof-of-delivery.md)), or wait for
the driver's receipt, then issue it. **With signed BOL** on the invoice's print page puts both in
one PDF to send ([Print invoices](print-invoices.md)).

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
- Posting cannot be undone here. A posted invoice is corrected only by a credit note.
- If the batch fails, nothing in it changes.
- An invoice whose tax code has no rate is refused ("uses tax codes with no rate"), so nothing
  goes out at 0% by mistake. Set the code's rate on Setup → Codes (0 for a zero-rated code)
  and issue again: lines raised at 0% on it are then charged its rate.
- Without an accounting calendar, posting with the period tick fails: untick it.

## Coming from the old system

Replaces printing and updating invoices to Sage (`PCKm012`, `SAGESOPs001`, `SAGESOPs008`).
RL One feeds QuickBooks by file and marks; it has no live link.

## Related

- [Invoice export](invoice-export.md)
- [Close a period](close-a-period.md)
