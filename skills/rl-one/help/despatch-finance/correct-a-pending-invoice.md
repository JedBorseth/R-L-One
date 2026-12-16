---
title: Correct a pending invoice
summary: Change a To issue invoice's customer PO, notes, and each line's price, tax code and PO before it is issued.
screens: ["/invoices/$invoiceNo", "/invoices"]
roles: [accounts, manager, admin]
---

# Correct a pending invoice

Before an invoice is issued it can be corrected freely, with no record needed.

## Where

The invoice (page or side sheet) → **Edit**. Shown on an invoice or manual invoice that is
**To issue**. Needs `invoicing.edit` and `prices.view` (Accounts, Manager, Admin).

## Steps

1. Open the invoice and click **Edit**.
2. Change the **Customer PO** and **Notes**, and on each line the **Price**, **Tax code** and
   PO.
3. Check Goods, Tax and Total at the bottom.
4. Click **Save invoice**. RL One says "Invoice … saved" with the new total.

## Good to know

- Quantities come from the BOL: to change what shipped, [cancel the BOL](cancel-a-bol.md) and
  despatch again.
- The invoice date is set when it is issued.
- A credit note can't be edited: void it and raise another.

## Related

- [Which correction?](which-correction.md)
