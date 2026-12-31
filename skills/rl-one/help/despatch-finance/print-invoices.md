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

Needs `invoicing.view` and `prices.view`: the copies show selling prices. Anyone else is told who can
print them.

## Print a range

1. Click **Print a range**.
2. Pick a **Customer**, fill in **From invoice no.** / **To invoice no.**, or **Dated from** /
   **Dated to**. Any of them works on its own; together they narrow each other, so a customer
   and two dates prints that customer's invoices for the month. A number can have commas
   (700,007); one RL One can't read is named, and nothing is shown until you correct it.
3. Tick **Reprint: mark every page "Copy"** for documents already sent.
4. Click **Show invoices**. It says how many documents will print, and shows them as one PDF,
   each starting a new page.
5. Click **Print**, or **Download PDF** to keep or attach the file. One invoice's file is named by
   the customer's PO, the items, the invoice number and its date; a batch's by the invoice numbers,
   or how many there are when it holds more than five. Emailed, it has the same name.

## Print an invoice with its signed BOL

On one invoice's print page, tick **With signed BOL**. The PDF then has the signed BOL after the
invoice, ready to send as one file. For a ticked batch or a range, **With signed BOLs** puts each
one after its own invoice, and names the invoices that have none to send, or whose file can't be
read. The tick shows only when an invoice is for a shipment whose BOL has a [proof of delivery](proof-of-delivery.md), and for staff with `contacts.view`. A
delivery our driver recorded goes in as the customer's copy: the signature, never the photo or the
driver's note.

To email it from RL One instead, use **Email invoice** on
[the invoice's page](invoice-page.md#email-it-to-the-customer).

## Goods for the United States

An invoice whose goods ship to a United States address also prints, with nothing to tick:

- **Product of Canada** and **Manufactured by …**, in the words on
  [Company details](../general/company-details.md). An item whose **Customs** name another country
  says "Product of" that country, and goods we buy in don't print a maker. A bought-in item with no
  country of origin prints neither: fill it in on [the item's page](../estimating/item-page.md).
- **Weight per pallet**: the BOL's gross weight over its pallets, called an average when there are
  several. It needs both on the BOL ([Correct BOL](bol-page.md#correct-a-bol) adds them).

Credit notes and manual invoices don't print them.

## Good to know

- A line that shipped on a BOL prints how it sits on its pallets ("Pallets: 3 × 3,200, 1 × 3,204"),
  when that is known.
- The print page shows the PDF itself, made in your browser, with **Print** and **Download PDF**.
  **Mark as copy** at the top switches the "Copy" mark on or off and makes the PDF again; it
  waits until the documents have loaded.
- An invoice amended after it was issued prints marked **Amended**, with the date ("Amended copy"
  when it is marked as a copy), so the customer can tell it from the one they have.
- Each document fits one page when it can: the spacing tightens first, then it shrinks a little,
  never below readable type. One with more than ten lines that still doesn't fit runs over
  several pages: the column headings repeat, a line never splits, the last lines go over with
  the totals, and each page says "Invoice … · Page 2 of 3".
- Printing doesn't issue: a printed invoice stays To issue until accounts
  [issue it](issue-and-post-invoices.md).
- Each tax prints on its own line (GST and PST apart), as its rate on everything it is charged on.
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
