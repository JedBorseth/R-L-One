---
title: Print invoices
summary: Print one invoice or credit note, a ticked batch, or a range by number, date or customer, marked "Copy" for reprints.
screens: ["/invoices/print", "/invoices/$invoiceNo/print"]
roles: [accounts, manager, admin, sales, readonly]
---

# Print invoices

## Where

- One: the invoice's page → **Print invoice** (or **Print credit note**).
- Several: tick them on **Invoices** → **Print** in the batch bar.
- A range, or one customer's: **Invoices** → **Print a range**.

Needs `invoicing.view`.

## Print a range

1. Click **Print a range**.
2. Pick a **Customer**, fill in **From invoice no.** / **To invoice no.**, or **Dated from** /
   **Dated to**. Any of them works on its own; together they narrow each other, so a customer
   and two dates prints that customer's invoices for the month. A number can have commas
   (700,007); one RL One can't read is named, and nothing is shown until you correct it.
3. Tick **Reprint: mark every page "Copy"** for documents already sent.
4. Click **Show invoices**. It says how many documents will print.
5. Click **Print**.

## Good to know

- Printing doesn't issue: a printed invoice stays To issue until accounts
  [issue it](issue-and-post-invoices.md).
- Each tax prints on its own line (GST and PST apart).
- The Tax column spells out each line's tax ("GST 5%", or "GST 5% + PST 7%"). Lines can have
  different tax codes: change one while the invoice is pending.
- A blank gap sets the charges apart from the goods. Move or remove gaps before the invoice is
  issued: [correct a pending invoice](correct-a-pending-invoice.md).
- Each line shows its own order and PO when the invoice covers more than one.
- A line prints "Your ref …" with what the customer calls the item (BOX32), from the item's
  customer ref.
- A customer on its own prints every invoice and credit note of theirs, lowest number first,
  void ones left out. Inactive customers can be picked too.
- "Too many to print at once": one run prints 100 documents at most. Narrow the range, or add
  dates to a customer.

## Coming from the old system

Replaces Print Invoices (`PCKm012`), Print Invoice Batch (`SOPp016`) and Reprint Invoices
(`SOPp043`), which reprints by invoice number range and customer.

## Related

- [Invoices](invoices.md)
