---
title: A purchase order's page
summary: Read a PO's lines, receipts and follow-ups, and find every action on it: print, send, edit, receive, cancel.
screens: ["/purchasing/$poNo"]
roles: [purchasing, manager, admin, accounts, estimating, sales, production, readonly]
---

# A purchase order's page

Everything about one PO in one place.

## Where

Click a PO anywhere (the PO list, a supplier, a job, a GRN), or go to `/purchasing/<PO no.>`.

## What it shows

- **Header**: the PO number, its status (Open, Part received, Complete, Cancelled), a send badge
  (**Sent** with the date, **Changed since sent**, **Printed** with the date, or **Not sent**), a
  follow-up flag, then
  the supplier (linked), the type and the order date.
- **Changed since sent** banner: something the supplier was sent (a quantity, price, date, address,
  note or charge) is different now. Send the PO again and mark it as sent. It stays until you do, or
  until the PO asks for exactly what was sent again. When the supplier delivers straight to the
  customer and that address changed, it gives both: the one the supplier has, and the one it is now.
- **Locked** banner: once printed or sent, "Printed … so it is locked: unlock it to change the
  order or its lines. Goods can still be received."
- **Line … has no item**: a board PO for a customer order with a sheet line RL One can't find
  the item for, so the supplier would get the plain PO number for it. Edit the line and give it
  its **Job** ([Item codes on board POs](board-po-item-codes.md)).
- **Line … has no price per MSF** (costs only): a board line at $0. It says whether the supplier has
  a [price book](../estimating/board-price-books.md) linked; **Board prices** goes to where it is
  set. Edit the line to type a price.
- Board lines for a customer's item show **Supplier's PO**, for example 70158-Z1014A: the PO
  number with the item code the supplier puts on the load tag.
- **Goods received on this PO aren't matched to the supplier's invoice yet**: **Match supplier
  invoice** opens [the supplier's receipts to match](match-a-supplier-invoice.md). Only for staff
  who match invoices, and a receipt's own page says the same.
- **Tabs**: **Details** (below), **Documents** ([files](../general/files-on-records.md)),
  **Comments**, **History** (every change to the PO) and **Notes**. A tab with something in it is
  tinted and shows how many; see [A record's tabs](../general/record-tabs.md).

On **Details**:

- **Supplier follow-ups**: what to take up with the supplier. See [Supplier
  follow-ups](supplier-follow-ups.md).
- **Lines**, one row each: **Part** (board by its sheet size in inches; the part number shows on
  hover), **Description**, **Due**, **Expected** (the ETA from [Expected
  deliveries](expected-deliveries.md), when it is not the due date) and **When** (how late or how
  soon it is expected), **Received** against ordered, **Price** (per MSF for board, per ton for rolls, per unit
  otherwise), **Value** (a line nobody has priced says **No price** in both, and the Summary says how
  many lines its value leaves out) and **Status**. The rest have a column only when a line on the PO uses
  them: **Job** (and its step, for outwork), **For order**, **Customer** and **Item** (what the
  goods are for, all links), **Supplier's PO**, **Mill scores**, **Supplier ref**, **Pack**,
  **Charge to** (expense coding), **Weight and length** and **Per MSF** (rolls), **Sent out**,
  **Discount**, **Value in CAD** (foreign POs), **Follow-ups** and, in red, **Job runs** (the board
  is expected after the day its job is planned to run: chase the supplier or have Planning move the
  job). On a narrow screen some are
  left out; the note under the table brings them back.
  A tooling line also says what it buys: **Tool** is the die or plates (a link to the register),
  or a new one's number ("number to come" until the maker gives it), then **For items**,
  **Specification** (die type or colours, and what the maker needs), **Drawing** (the approved
  CAD or artwork) and **Checked**.
- **Charges** (costs only): what the supplier adds beside the lines (a tariff, freight, ink, a setup).
  Below them, what other suppliers' invoices charge on this PO (duty, a broker's fee), and what its
  goods landed at. **Edit charges** adds or changes them until the PO is printed: pick the type (from
  Supplier charges on [Code tables](../general/code-tables.md)), then the description and amount. They
  print on the PO and wait to be billed when its invoice
  [is matched](match-a-supplier-invoice.md); one already billed names its invoice and can't be changed.
- **Files** (tooling POs): the CADs and artwork that go to the die maker or plate supplier with
  the PO; the printed PO lists them. See
  [Tooling to order and tooling POs](tooling-to-order.md).
- **Goods received**: every GRN booked against the PO, a row each, with
  [**Cancel receipt**](cancel-a-goods-receipt.md) on each you may cancel. The arrow at the start of
  a row opens the lines it booked.
- **Summary**: **Supplier's order no.** (type the supplier's own number from its confirmation and press
  **Save**, printed or not: the PO list finds the PO by it, and it is on nothing the supplier gets), the
  **Price request** it was raised from, value (with its charges), **Received**, **Outstanding**, **Charges**, currency (costs only; others see lines
  received and to come). The **% received** goes by value, or by quantity while a line has no price.
- **Cost vs charge** (tooling POs, costs only): each line's cost next to the charge billed to
  the customer for it, and the difference.
- **Details**: Supplier, Type, Category, **Deliver to** (with the customer's address when the
  supplier delivers there; the printed PO gives it too), Exchange rate (foreign POs), Sales order
  (back-to-back, and a sundry PO bought for an order), Ordered, **Raised by**, Last changed, and
  how it was sent to the supplier.

## Buttons

| Button | Does | Shown when |
| --- | --- | --- |
| **Print** | Opens the printable PO | Not cancelled |
| **Email supplier** | [Emails the PO](send-a-purchase-order.md) and records the send | Not cancelled; `purchasing.edit`, `costs.view`, `contacts.view` |
| **Mark as sent** | Records how it went to the supplier | `purchasing.edit` |
| **Cancel PO** | Cancels every line | Nothing received yet |
| **Edit** | Supplier (until it is first sent), order address, deliver to, exchange rate, notes (with **Add standard note**, when there is a standard note), and a sundry PO's sales order | Not locked |
| **Edit charges** (or **Add charges**) | The supplier's charges beside the lines | `purchasing.edit` and `costs.view`, not locked |
| **Add line** | Adds a sundry, product or board line | Sundry, stocked-product or board PO, not locked |
| **Receive goods** | Books a receipt | A line still to come, or complete |
| **Unlock** | Unlocks a printed or sent PO | Locked |

Each line has a menu (**Line actions**) with **Edit**, **Complete** and **Cancel line**. On a locked
PO, a sundry line that isn't kept in stock has **Name a job** (or **Change job**) in place of **Edit**. An
outwork or back-to-back line also has **Send out**, to record work going out to the supplier.

## Good to know

- Lines for board a job is short of come from Board to order and back-to-back lines from the sales order, but any
  line of any PO can be edited, completed or cancelled here.
- Values and prices show only with `costs.view`. On a US dollar PO each has its Canadian figure
  beside it, at the PO's rate ([both currencies](../sales/orders-in-us-dollars.md#us-and-canadian-dollars-side-by-side)).

## Related

- [Send a PO](send-a-purchase-order.md)
- [Change or cancel a PO](change-or-cancel-a-po.md)
- [Receive goods](receive-goods.md)
- [Cancel a goods receipt](cancel-a-goods-receipt.md)
