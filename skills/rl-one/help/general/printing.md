---
title: Printing
summary: How documents print from RL One (quotes, acknowledgements, job sheets, labels, POs, BOLs, invoices), save as PDF, and print as soon as they're ready.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Printing

Every document RL One makes (quotes, order acknowledgements, job sheets and pallet labels,
purchase orders, BOLs, invoices and credit notes, return notes, trip sheets, price increase
letters) prints from your browser. There is no print server. A quote's customer copy, the order
acknowledgement, invoices and credit notes, BOLs (with draft BOLs), job sheets, pallet labels,
production tags, purchase orders, price increase letters, trip sheets, the reports and the printed
lists (work-to lists, the morning sheet, a machine's outstanding jobs, the balance list, count
sheets) are PDFs that RL One makes in the browser; the other documents are print pages.

## Steps

1. On the record, click its print button (**Print**, **Job sheet**, **Labels**,
   **Acknowledgement** and so on). A print page opens: the document as it will look, with a
   toolbar above it.
2. Click **Print** in the toolbar (or press ⌘P / Ctrl+P). Your browser's print dialog opens.
3. Pick the printer, or choose **Save as PDF** to email it yourself. The browser names the PDF
   after the tab.

A PDF is different: the page (or, for a report or list, a window over the screen) shows the
PDF itself, with **Print** and **Download PDF**. It sets its own pages, so there is nothing to
set in the print dialog (see [Customer's copy](../estimating/quote-customers-copy.md),
[Send an order acknowledgement](../sales/order-acknowledgement.md),
[Print invoices](../despatch-finance/print-invoices.md),
[Print a BOL](../despatch-finance/print-a-bol.md),
[Print job sheets](../production/print-job-sheets.md),
[Print pallet labels](../production/pallet-labels.md),
[Production tags](../production/production-tags.md),
[Print or send a purchase order](../purchasing-stock/send-a-purchase-order.md),
[Print price increase letters](../sales/price-increase-letters.md) and [Reports](reports.md)).

To print a batch (several job sheets, the day's invoices, POs), use the area's print screen
(for example Purchasing → Print board orders), tick what you want and print once.

## Good to know

- Documents print on US Letter, portrait unless the document says otherwise. Labels print one to
  a page on an ordinary office printer.
- The sidebar, top bar and dark mode never print: the page prints on white.
- The browser's own date, page title, web address and page count don't print, in Chrome or Edge.
  Reports and lists say "Page 1 of 3" in the bottom right corner. In another browser, turn off
  **Headers and footers** in the print dialog.
- RL One doesn't store the printed copy; printing again prints the record as it is now. Some
  documents record that they were printed, and a reprint can be marked "Copy" when asked.
- **Print immediately**: an admin can set your preferences so the print dialog opens by itself
  as soon as a document is ready ([Your preferences](your-preferences.md)).
- **This device's printer**: on the job sheet and production tag pages, **Set this device's
  printer** remembers which printer this device should use (on a shop floor tablet, say), and
  the button then reminds you to pick it. Chrome started with `--kiosk-printing` skips the
  dialog and prints straight to the default printer. See
  [Print job sheets](../production/print-job-sheets.md#from-the-shop-floor-tablet).
- Quotes can be emailed from orders@ with their PDF attached ([Send a quote](../estimating/send-a-quote.md)).
  Download an acknowledgement's, invoice's, BOL's, purchase order's or price increase letter's
  PDF to attach it to your own email; for other documents, save as PDF.
- Prices print only for staff who can see them.

## Coming from the old system

The old system spooled PDFs and CSVs through its own print server and output pop-up (print, email,
EDI). RL One uses the browser's print dialog, and makes the PDFs (quotes, acknowledgements,
invoices, BOLs, job sheets, labels, tags, purchase orders, letters, trip sheets, reports and
printed lists) in the browser.

## Related

- [Your preferences](your-preferences.md)
