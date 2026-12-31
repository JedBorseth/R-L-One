---
title: Print board orders
summary: See the board POs not yet printed, on a Stock board tab and a Job orders tab, and print one, the ones you tick, or a whole tab in one run.
screens: ["/purchasing/board-orders", "/purchasing/print"]
roles: [purchasing, manager, admin]
---

# Print board orders

Lists every board PO raised and not yet printed or sent to the supplier, so none is
forgotten, and prints them one at a time, the ones you tick, or a whole tab in one go.

## Where

Purchasing → Board orders → **Print board orders**, or the **Print board orders** panel on
the dashboard (Overview and Purchasing), which counts the orders waiting on each tab and opens
it. Needs `purchasing.view`; **Mark printed** and the dashboard panel need `purchasing.edit`.

## The two tabs

- **Stock board**: board POs for stock sheets (re-orders from Board stock, or raised by hand
  with no job).
- **Job orders**: board POs for jobs (from Board to order or a board decision). The **Jobs**
  column links to each job.

Each row shows the PO, supplier, the date it was raised and by whom, lines, sheets, **MSF**
and the earliest due date. The count on each tab is how many wait to be printed.

## Steps

1. Pick the tab. Narrow the list by **Supplier** or to those **Raised by me** if you like.
2. Click **Print** on a row to print that PO. To print several in one run, tick them and click
   **Print selected (N)**. With none ticked the button prints what the list shows: **Print these
   (N)** with a filter on, **Print all (N)** without. The run is one PDF, each order starting a
   new page.
3. In the print run, untick any order to leave it out (**Back to the whole batch** puts them
   back). You can also narrow the run by **Supplier**, **Ordered from** and **Ordered to**, and
   tick **Include orders already printed** for a reprint.
4. Click **Print** (or **Download PDF** to keep or email the file), then **Mark N printed**:
   the orders are marked printed and locked, and leave the list.
5. Sent a PO another way (emailed as PDF)? **Mark printed** on its row, or **Mark as sent** on
   the PO, takes it off the list too.

**Recently printed** shows the last orders printed on the tab, newest first, with who printed
them; **To print** goes back.

**Delete board orders**, at the top, clears out [old board orders](delete-board-orders.md) nothing
needs any more.

## What the PO shows

Board lines print the grade, the liner (**Kraft liner**, **White liner** or **Coated liner**, read from
the grade) and the sheet size in inches, width × length (never millimetres
or the part number), the quantity in sheets, and the **MSF** ordered; the order prints its
total MSF. The square feet of one sheet are not printed.

A line for a customer's item prints **PO no. for load tag: 70158-Z1014A**, the PO number with
a disguised [item code](board-po-item-codes.md); stock sheets print the plain number. The
supplier's copy never names the customer, the customer's PO or the item number.

## Good to know

- With nothing left: "Every stock board order has been printed." (or job orders).
- Cancelled and completed orders are never listed.
- Locked POs can't be edited until unlocked; see [Change or cancel a PO](change-or-cancel-a-po.md).
- To email one, open the PO and use [**Email supplier**](send-a-purchase-order.md). The run itself is
  printed or downloaded.
- A board order fits one page when it can stay readable; a long one (more than ten lines)
  prints full size over several pages, its column headings on each page and each page numbered
  at the foot. See [Print or send a purchase order](send-a-purchase-order.md).

## Coming from the old system

Replaces Board Orders Batch (`PCKp005`) and Select (`PCKp045`).

## Related

- [Print or send a purchase order](send-a-purchase-order.md)
- [Board to order](board-to-order.md)
- [Linerboard combination](../estimating/linerboard-combination.md): printed under each board line
- [Order board with or without mill scores](order-board-with-or-without-mill-scores.md): a job's
  board line prints its mill scores, or "No mill scores"
