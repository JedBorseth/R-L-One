---
title: Void a manual invoice or credit note
summary: Cancel a manual invoice before it is issued, or a credit note before it is posted; it keeps its number.
screens: ["/invoices/$invoiceNo", "/invoices"]
roles: [accounts, manager, admin]
---

# Void a manual invoice or credit note

## Where

The manual invoice or credit note → **Void**. Shown on a manual invoice while it is **To issue**,
and on a credit note while it is **To issue** or **Issued**. Needs `invoices.credit` (Accounts,
Manager, Admin).

## Steps

1. Open it and click **Void**.
2. Type the **Reason** ("Raised against the wrong customer").
3. Click **Void manual invoice** (or **Void credit note**). RL One says "… voided".

## What happens

It keeps its number but no longer counts towards sales or what the customer owes, and never
goes to accounting. Voiding cannot be undone.

Voiding a credit note leaves the invoice owing what it credited, so it can be credited again. If
the credit note put goods back into stock, they come out again. An **Issued** credit note has
reached the customer: tell them it no longer stands. Who voided it and why is listed under
**Amendments**.

Every void number, with why and who, is listed under **Void numbers** on
[Invoice export](invoice-export.md#void-numbers), for the auditor.

## When you can't

- A **shipment invoice** is voided by [cancelling its BOL](cancel-a-bol.md), which also puts
  the stock and order back.
- An **issued** or **posted** invoice is corrected by a [credit note](raise-a-credit-note.md)
  (or [amended](amend-an-issued-invoice.md) while issued).
- An **issued** credit note dated in a [closed month](close-a-period.md#after-it-is-closed) stands: bill
  the amount back on a manual invoice.
- A **posted** credit note stands: bill the amount back on a
  [manual invoice](raise-a-manual-invoice.md).
- Goods the credit note put back into stock have been used since.
- A one-off charge it credited has been billed again since: the customer would pay twice.

## Related

- [Which correction?](which-correction.md)
