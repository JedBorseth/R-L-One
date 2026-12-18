---
title: Print invoices
summary: Print one invoice or credit note, a ticked batch, or a range by number or date, marked "Copy" for reprints.
screens: ["/invoices/print", "/invoices/$invoiceNo/print"]
roles: [accounts, manager, admin, sales, readonly]
---

# Print invoices

## Where

- One: the invoice's page → **Print invoice** (or **Print credit note**).
- Several: tick them on **Invoices** → **Print** in the batch bar.
- A range: **Invoices** → **Print a range**.

Needs `invoicing.view`.

## Print a range

1. Click **Print a range**.
2. Fill in **From invoice no.** / **To invoice no.**, or **Dated from** / **Dated to**.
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
- "Too many to print at once": narrow the range.

## Coming from the old system

Replaces Print Invoices (`PCKm012`), Print Invoice Batch (`SOPp016`) and Reprint Invoices
(`SOPp043`).

## Related

- [Invoices](invoices.md)
