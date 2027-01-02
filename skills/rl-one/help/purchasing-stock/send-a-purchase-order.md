---
title: Print or send a purchase order
summary: Email a PO to the supplier with its files, or print or download it, and record that it was sent and how.
screens: ["/purchasing/$poNo", "/purchasing/$poNo/print"]
roles: [purchasing, manager, admin]
---

# Print or send a purchase order

Email the PO from RL One, which records the send for you, or print or download it, send it your
usual way and record that it went.

## Where

The PO's page → **Email supplier**, **Print** and **Mark as sent**, or a row of Purchasing → **To order** →
[**POs not sent**](to-order.md#pos-not-sent), which lists every PO not yet printed or sent.
Emailing and marking sent need `purchasing.edit`.

A line with no price prints **Price to be confirmed**, never $0.00, and a note under the total says
which lines it leaves out. The PO's page, its print page and **Mark as sent** name those lines
first. Set the price; if the supplier isn't charging for the line, say so in the PO's **Notes**.

## Email it to the supplier

1. On the PO's page (or its print page) click **Email supplier**.
2. Check **To**: the supplier's contact marked **Gets purchase orders**
   ([contacts](supplier-contacts-and-addresses.md)), else the supplier's **PO email**, else its
   own email. Separate addresses with commas.
3. Under **Files to send with it**, tick the PO's files to attach. On a tooling PO the CADs and
   artwork start ticked, and a line with no approved one is named; on any other PO nothing is ticked.
   Old revisions are never offered.
4. Check the subject, the message and the PDF. A **Note** is kept with the send, not in the email.
5. Click **Send email**.

Nothing goes until you press **Send email**. It goes from orders@rlpackaging.ca; you get a copy,
and replies come to you. Once it has gone, the send is recorded under **Sent to the supplier** and the
PO is locked. If it doesn't go, the dialog says why and nothing is recorded; the try shows there too.

Files over 2.2 MB in all can't be attached, so the largest go as a link the supplier opens without
signing in, for 30 days. The dialog says which before you send.

## Email several POs

1. On [Purchase orders](purchase-orders.md), tick the POs (up to 100) and click **Email
   suppliers**. Or click it on a run of [board orders](print-board-orders.md).
2. RL One makes one email for each supplier, with all of theirs in one PDF, and shows them one after
   another ("Email 1 of 3"). Check each as above.
3. Click **Send email**, or **Skip** to go on without sending. **Stop here** ends the run.

Each PO records its own send and is locked once its email has gone.

## Send it yourself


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
- Board lines print the grade, the liner (**Kraft liner**, **White liner** or **Coated liner**, read
  from the grade), the sheet size in inches, width × length, and the **MSF** ordered, with the order's total MSF at the foot. No millimetres, part numbers or square feet
  a sheet go on the PO.
- A job's board line whose item has mill scores prints **Mill scores …** in inches, or **No mill
  scores** when ordered plain ([with or without mill scores](order-board-with-or-without-mill-scores.md)).
- Printing alone records nothing. Until a sundry or tooling PO is marked sent, it counts on
  the Purchasing dashboard's **Sundry POs not sent** or **Tooling POs not sent**
  ([Waiting on you](../general/waiting-on-you.md)).
- A PO changed after it was sent says **Changed since sent**, here and on the
  [PO list](purchase-orders.md), until you send it again (**Mark as sent again**). Each send is kept.
  That includes a PO that goes straight to the customer whose
  [address moved](../sales/change-order-details.md#when-a-supplier-delivers-it): only POs sent since
  this was added know which address they went with.
- The PO prints units in words ("12 cases", "500 pcs"), a price with all its decimals ($61.255), and
  "Prices are before tax" under the total.
- **Notes** print on it. So does the customer's PO ("Their PO"), only when the supplier delivers to
  the customer: their dock takes the goods in by it.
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
