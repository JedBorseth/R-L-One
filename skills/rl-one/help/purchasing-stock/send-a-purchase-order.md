---
title: Print or send a purchase order
summary: Print a PO or download its PDF for the supplier, and record that it was sent and how.
screens: ["/purchasing/$poNo", "/purchasing/$poNo/print"]
roles: [purchasing, manager, admin]
---

# Print or send a purchase order

RL One sends no email itself. Print the PO or download its PDF, send it your usual way, then
record that it went.

## Where

The PO's page → **Print** and **Mark as sent**, or a row of Purchasing → **To order** →
[**POs not sent**](to-order.md#pos-not-sent), which lists every PO not yet printed or sent.
Marking sent needs `purchasing.edit`.

## Steps

1. On the PO's page click **Print**. The PO opens as a PDF, made by RL One, in the browser's
   PDF viewer.
2. Click **Print** to print that PDF, or **Download PDF** and email the file to the supplier's
   **PO email**.
3. Click **Mark as sent** (on the print page or the PO's page).
4. Choose **Sent by**: Email, Phone, Post or Other; enter the email address or the name or
   number it went to, and an optional **Note**.
5. Click **Mark as sent**. The header now shows **Sent** with the date.

On a tooling PO, **Mark as sent** also lists the files that go with it (old revisions of a CAD or
artwork left out), each a link to download and attach to your email, and warns for each die or
plate line that has no approved CAD or artwork. The send records which files and revisions went;
they show under **Sent to the supplier**. See
[Order dies and plates](tooling-to-order.md#send-it).

## Good to know

- Marking a PO sent (or marking it printed on [Print board orders](print-board-orders.md))
  **locks** it, because the supplier now has a copy. See
  [Change or cancel a PO](change-or-cancel-a-po.md) to unlock it.
- Board lines print the grade and sheet size in inches, width × length, and the **MSF**
  ordered, with the order's total MSF at the foot. No millimetres, part numbers or square feet
  a sheet go on the PO.
- A job's board line whose item has mill scores prints **Mill scores …** in inches, or **No mill
  scores** when ordered plain ([with or without mill scores](order-board-with-or-without-mill-scores.md)).
- Printing alone records nothing. Until a sundry or tooling PO is marked sent, it counts on
  the Purchasing dashboard's **Sundry POs not sent** or **Tooling POs not sent**
  ([Waiting on you](../general/waiting-on-you.md)).
- A PO can be sent again after a change (**Mark as sent again**); each send is kept.
- A cancelled PO can't be printed.
- A PO fits one page when it can stay readable: full size, then with its spacing closed up,
  then shrunk a little. A PO of ten lines or fewer is always one page. A longer one, board
  orders included, prints full size over several pages: the column headings repeat on each
  page, a line is never split, the last lines stay with the totals and notes, and each page is
  numbered at the foot ("Purchase order 90101 · Page 2 of 3").

## Coming from the old system

The old system locked a board order when it was printed (`PCKp005`) and emailed from `POPt001e`.
RL One keeps a send log instead and locks on the first send or on Mark printed.

## Related

- [A purchase order's page](purchase-order-page.md)
- [Print board orders](print-board-orders.md)
- [PO order book](po-order-book.md): tick Ack when the supplier confirms
