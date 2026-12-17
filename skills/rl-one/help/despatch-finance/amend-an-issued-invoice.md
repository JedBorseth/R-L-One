---
title: Amend an issued invoice
summary: Change an issued but unposted invoice's PO, date, notes, prices, per, tax codes or costs, with a reason that is kept.
screens: ["/invoices/$invoiceNo"]
roles: [accounts, manager, admin]
---

# Amend an issued invoice

After an invoice is issued and before it is posted, accounts can still fix it, but every
change is recorded with a reason.

## Where

The invoice → **Amend**. Shown on an **Issued** invoice or manual invoice. Needs
`invoices.amend` and `prices.view` (Accounts, Manager, Admin).

## Steps

1. Open the invoice and click **Amend**.
2. Change what's wrong: **Customer PO**, **Invoice date**, **Notes**, and on each line
   **Price**, **Per**, **Tax code** and **Cost**.
3. Type the **Reason for the amendment**. It is required.
4. Click **Save amendment**. RL One says "Invoice … amended" with the new total.
5. Reprint it and send the customer the new copy: they already have the old one.

## Good to know

- A new price or per works the line's goods and tax out again, and a new tax code its tax;
  a PO or cost alone leaves the billed values as they were. Totals follow.
- A tax code with no rate is refused: set its rate on Setup → Codes first.
- Each changed value is listed under **Amendments** on the invoice: when, who, what, old and
  new, and why.
- Changing the date can move the invoice to another accounting period.
- A line a credit note has credited keeps its price, per and tax code.
- Once posted, correct it with a [credit note](raise-a-credit-note.md).

## Coming from OrderlineBOX

Replaces Maintain Printed/Updated Invoices (`PCKs025`), which kept no record of changes.

## Related

- [Which correction?](which-correction.md)
