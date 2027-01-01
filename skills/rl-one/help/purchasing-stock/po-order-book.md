---
title: PO order book
summary: Every purchase order line in one filterable list, with supplier acknowledgements, expected values and invoices.
screens: ["/po-lines"]
roles: [purchasing, manager, admin, accounts, estimating, sales, production, readonly]
---

# PO order book

Every purchase order line: the order book, what is still outstanding and what to chase.

## Where

Purchasing → Tracking → **PO order book**. Needs `purchasing.view`. Ticking Ack needs `purchasing.edit`;
typing an expected value needs `costs.view` too. The **Chase list** tab at the top lists the
[lines to chase](chase-late-purchase-orders.md).

## Filters

**Supplier** (by name), **Buyer**, **Type**, **Category**, **Ordered from/to**, **Due from/to**,
**Job no.**, **Outstanding only** (on by default), **Unacknowledged only**, and **Sort by**
(Due date or Order date).

## Columns

**PO / line**, **Supplier**, **Buyer**, **Type**, **Part**, **Description**, **Customer**,
**Item**, **Sales order**, **Customer PO**, **Ordered**, **Due**, **Qty**, **Received**,
**Outstanding**, **Job**, **Status**. With costs: **Price** (and what it is for: "/ MSF" for
board, "/ ton" for rolls, else the line's unit, like "/ each"; it is the price before the line's
discount, which follows it as "less 10%", and Value is after the discount), **Value** (a line nobody
has priced says **No price** in both), **Expected**, **Received value**, **Invoiced value**, **Credited** (what the supplier's credit notes gave
back), **Left to invoice** (received and on no invoice) and **Billed not received** (billed and still to
come, or sent back and not credited yet). Price differences apart, what is received and what is billed
and not received always come to what is invoiced, less credits, with what is left to invoice. Then **Supplier invoice** (linked), **Inv
comp** and **Ack**.

Some columns are left out on a narrow screen, never the quantity, price or status; the note under
the list brings them back.

The list shows the first lines and loads more as you scroll; the line under it says how many
are loaded.

## Steps: record an acknowledgement

1. Filter to the supplier, and tick **Unacknowledged only**.
2. When the supplier confirms a line, tick its **Ack** box. It saves at once; hover to see who
   ticked it and when. Untick to clear it.

## Steps: expected value

Type the value you expect to be invoiced in **Expected** and press Enter (or click away). Blank
means the line's own value.

## Good to know

- **Download CSV** exports every line that matches the filters, not only the ones scrolled
  to (prices and values only for staff who see costs).
- The buyer comes from the supplier, not from each PO.
- Supplier invoice numbers are recorded only when the invoice is matched on
  [Supplier invoices](match-a-supplier-invoice.md); **Inv comp** is worked out from that.

## Coming from the old system

Replaces PO Order Book (`PCKt008`). Filtered to a supplier (Outstanding only on or off) it is
also the P/Orders by Supplier enquiry (`PCKe007`): quantity, received and, with costs, the
price and what it is per. Ack is a tick with no prompt; RL One records who and when.

## Related

- [PO chase list](chase-late-purchase-orders.md)
- [Purchasing reports](purchasing-reports.md)
