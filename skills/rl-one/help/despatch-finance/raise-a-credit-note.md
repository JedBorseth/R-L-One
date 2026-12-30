---
title: Raise a credit note
summary: Credit some or all of an issued or posted invoice, by quantity or as a price credit, never more than was invoiced.
screens: ["/invoices/$invoiceNo", "/invoices"]
roles: [accounts, manager, admin]
---

# Raise a credit note

A credit note takes money off what the customer owes, against an invoice already issued or
posted.

## Where

The invoice → **Raise credit note**. Shown on an **Issued** or **Posted** invoice or manual
invoice. Needs `invoices.credit` (Accounts, Manager, Admin).

## Steps

1. Open the invoice (say 500456 for ZZACME) and click **Raise credit note**.
2. Under **Lines to credit**, each line shows **Invoiced** and **Left to credit**. Enter a
   **Credit** quantity on the lines to credit, or click **Credit everything left**.
3. **At price**: leave blank to credit at the invoiced price. Type a price to make a **price
   credit** (an overcharge): it credits that quantity at that price, kept to 3
   decimals and per the same unit as the invoice line.
4. **Credit reference** (optional), **Customer PO** (starts as the invoice's), **Reason**
   (printed on the credit note, e.g. "200 cartons damaged in transit") and **Credit date**.
5. Tick **Goods are coming back** only for goods with no BOL (see below).
6. Check Goods, Tax and **Credit total**, then click **Raise credit note**.
7. RL One says "Credit note … raised … It waits for accounting to issue." and opens it.

The credit note is **To issue**; [issue and post it](issue-and-post-invoices.md) like an
invoice. It is listed under **Credit notes against this invoice**.

## Good to know

- You can't credit more than was invoiced, or more value than is left to credit.
- **Goods are coming back** puts each credited item back in stock on a new pallet at its cost.
  For goods back from a BOL, [record a return](record-a-customer-return.md) on the BOL instead:
  it can scrap goods or reopen the order line, and raises the credit note for you.
- A pending invoice can't be credited: [correct it](correct-a-pending-invoice.md), void the
  manual invoice, or [cancel the BOL](cancel-a-bol.md).
- A credit note can't be credited. While **To issue** it isn't edited either: void it and raise
  another. Once **Issued** it can be [amended](amend-an-issued-invoice.md#an-issued-credit-note) or
  [voided](void-an-invoice.md) until it is posted.
- A credit note is in its invoice's currency, at its rate: a US$ invoice is credited in US
  dollars ([Orders in US dollars](../sales/orders-in-us-dollars.md)).

## Coming from the old system

Replaces Create Manual Credit (`PCKt013`). RL One checks the credit against the invoice.

## Related

- [Which correction?](which-correction.md)
