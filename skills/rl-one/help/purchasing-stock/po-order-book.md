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
typing an expected value needs `costs.view` too.

## Filters

**Supplier code**, **Buyer**, **Type**, **Category**, **Ordered from/to**, **Due from/to**,
**Job no.**, **Outstanding only** (on by default), **Unacknowledged only**, and **Sort by**
(Due date or Order date).

## Columns

**PO / line**, **Supplier**, **Buyer**, **Type**, **Part**, **Customer / item**, **Sales
order**, **Ordered**, **Due**, **Qty**, **Received**, **Outstanding**, **Job**, **Status**.
With costs: **Value**, **Expected**, **Received value**, **Invoiced value**. Then **Supplier
invoice** (linked), **Inv comp** and **Ack**.

## Steps: record an acknowledgement

1. Filter to the supplier, and tick **Unacknowledged only**.
2. When the supplier confirms a line, tick its **Ack** box. It saves at once; hover to see who
   ticked it and when. Untick to clear it.

## Steps: expected value

Type the value you expect to be invoiced in **Expected** and press Enter (or click away). Blank
means the line's own value.

## Good to know

- **Download CSV** exports the lines as filtered (values only for staff who see costs).
- The buyer comes from the supplier, not from each PO.
- Supplier invoice numbers are recorded only when the invoice is matched on
  [Supplier invoices](match-a-supplier-invoice.md); **Inv comp** is worked out from that.

## Coming from the old system

Replaces PO Order Book (`PCKt008`). Ack is a tick with no prompt; RL One records who and when.

## Related

- [PO chase list](chase-late-purchase-orders.md)
- [Purchasing reports](purchasing-reports.md)
