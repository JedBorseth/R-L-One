---
title: Void a manual invoice or credit note
summary: Cancel a manual invoice or credit note raised in error, before it is issued; it keeps its number.
screens: ["/invoices/$invoiceNo", "/invoices"]
roles: [accounts, manager, admin]
---

# Void a manual invoice or credit note

## Where

The manual invoice or credit note → **Void**. Shown only while it is **To issue**. Needs
`invoices.credit` (Accounts, Manager, Admin).

## Steps

1. Open it and click **Void**.
2. Type the **Reason** ("Raised against the wrong customer").
3. Click **Void manual invoice** (or **Void credit note**). RL One says "… voided".

## What happens

It keeps its number but no longer counts towards sales or what the customer owes, and never
goes to accounting. Voiding cannot be undone.

## When you can't

- A **despatch invoice** is voided by [cancelling its BOL](cancel-a-bol.md), which also puts
  the stock and order back.
- An **issued** or **posted** document is corrected by a [credit note](raise-a-credit-note.md)
  (or [amended](amend-an-issued-invoice.md) while issued).

## Related

- [Which correction?](which-correction.md)
