---
title: Amend an issued invoice
summary: Change an issued but unposted invoice's or credit note's PO, date, notes, quantities, prices, per, tax codes or costs, with a reason that is kept.
screens: ["/invoices/$invoiceNo"]
roles: [accounts, manager, admin]
---

# Amend an issued invoice

After an invoice is issued and before it is posted, accounts can still fix it, but every
change is recorded with a reason.

## Where

The invoice or credit note → **Amend**. Shown while it is **Issued**. Needs
`invoices.amend` and `prices.view` (Accounts, Manager, Admin).

## Steps

1. Open the invoice and click **Amend**.
2. Change what's wrong: **Customer PO**, **Invoice date**, **Notes**, and on each line
   **Income account**, **Quantity**, **Price**, **Per**, **Tax code**, **Cost** and **PO**.
   If it was issued with the wrong address, terms or tax number, correct the customer (or the
   delivery address) first, then tick **Use the customer's address, terms and tax number as they
   are now**.
   **Goods**, **Tax** and **Total** under the lines show what it comes to, with the old figure struck
   through. A dash is worked out when you save (a price per ft² or per pound), or waits for a number
   that can be read.
3. Type the **Reason for the amendment**. It is required.
4. Click **Save amendment**. RL One says "Invoice … amended" with the new total.
5. Reprint it and send the customer the new copy: they already have the old one. It prints marked
   **Amended**, with the date it was amended. (A new cost or income account doesn't mark it: neither
   prints.)

## Good to know

- A new quantity, price or per works the line's goods and tax out again, and a new tax code its tax;
  a PO or cost alone leaves the billed values as they were. Totals follow.
- Tax is worked out on the invoice's total, for each tax, as QuickBooks does. An invoice issued when
  each line's tax was rounded by itself can move by a cent or two when you amend a quantity, price, per
  or tax code; it keeps its tax otherwise.
- The invoice can't be dated later than a credit note against it.
- Prices are kept to 3 decimals. A price per ft², per 1000 ft² (MSF), per pound or per pallet is
  saved as the price per 1,000 pieces it comes to, from the item's blank size, weight or quantity
  per pallet, so the line then reads per 1,000 (THO). It is refused when the item doesn't have
  that figure, and is not offered on a line without an item. Changing only **Per** keeps the
  number in **Price** and reads it per the new unit.
- A new quantity changes only what is billed. The BOL, the order and stock stay as they were. If
  goods came back, [record a return](record-a-customer-return.md) instead. 0 bills nothing for
  the line. The pallets it shipped on no longer print on the line, as they hold another quantity.
- A tax code with no rate is refused: set its rate on Setup → Codes first.
- Each changed value is listed under **Amendments** on the invoice: when, who, what, old and
  new, and why.
- Changing the date can move the invoice to another accounting period, but not into or out of a
  [closed one](close-a-period.md#after-it-is-closed). An invoice dated in a closed month keeps its
  quantities, prices and tax too: credit it and bill it again. The box says so at the top.
- A line a credit note has credited keeps its quantity, price, per and tax code.
- One already given to accounting goes on
  [Corrected since export](invoice-export.md#corrected-since-export) until QuickBooks is corrected.
- Once posted, correct it with a [credit note](raise-a-credit-note.md).

## An issued credit note

It is amended the same way, with less to change:

- **Quantity** on a line credited by quantity, and **Price** on a line credited by price. Neither
  can go past what its invoice line has left to credit.
- **Per** and **Tax code** are the invoice line's, so they stay. A line credited by quantity keeps
  the invoiced price.
- **Quantity** 0 takes a line off. To take them all off, [void it](void-an-invoice.md).
- A line that put goods back into stock keeps its quantity: void the credit note and raise it
  again.

## Coming from the old system

Replaces Maintain Printed/Updated Invoices (`PCKs025`), which could not change a quantity and kept no
record of changes.

## Related

- [Which correction?](which-correction.md)
