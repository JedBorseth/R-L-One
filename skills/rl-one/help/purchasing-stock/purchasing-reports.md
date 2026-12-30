---
title: Purchasing reports
summary: Outstanding POs, POs by supplier, unallocated purchase receipts, supplier price differences and supplier returns, to filter, print and download.
screens: ["/reports/outstanding-purchase-orders", "/reports/purchase-orders-by-supplier", "/reports/unallocated-purchase-receipts", "/reports/supplier-price-differences", "/reports/supplier-returns"]
roles: [purchasing, accounts, manager, admin, estimating, sales, production, readonly]
---

# Purchasing reports

Five reports under **Reports**. Each filters on screen, prints landscape and downloads CSV.
Values show only with `costs.view`.

In the first two reports each line's value is in its PO's currency (the **Currency** column) and
the totals are in Canadian dollars at each PO's exchange rate. A foreign PO with no rate entered
is left out of the totals.

## Outstanding purchase orders

What suppliers still owe: open and part-received PO lines. Needs `purchasing.view`.

- **Sequence**: Due date (default) or Order date; the date range applies to the same date.
- Filter by **Supplier** and **Category**.
- **Outstanding value** is what is still to come on the line: a part-received line counts only
  the rest.
- A due-date range leaves out lines with no due date; with no range they sort last.

## Purchase orders by supplier

PO lines placed over a date range, per supplier with a subtotal. Needs `purchasing.view`.

- **Ordered from** / **Ordered to** (this month to date by default), **Supplier**, and
  **Outstanding only**.
- With costs, each line shows its **Price** and what it is **Per** (MSF for board, ton for
  rolls, else the line's unit), its **Disc %** and its **Value**. Price is before the
  discount; Value is after it.

## Unallocated purchase receipts

Goods received that no supplier invoice covers yet, as at a day, valued at the PO price: the
goods-received-not-invoiced accrual. Needs `costs.view`.

- **As at** a date and **Supplier**.
- Columns: **Received**, **GRN**, **PO / line**, **Advice no.**, **Part**, **Received qty**,
  **Invoiced qty**, **Not invoiced**, **Unit**, **Value**, **Home value** (in CAD at the PO's
  exchange rate).
- Clear them by [matching supplier invoices](match-a-supplier-invoice.md).

## Supplier price differences

Where suppliers billed something other than the PO price, and what they charged on top (delivery),
from [matched supplier invoices](match-a-supplier-invoice.md). Needs `costs.view`.

- **Invoiced from** (the first of this month to start) / **Invoiced to**, **Supplier**, and **Group
  by** Supplier, PO or Job.
- Columns: **Invoiced**, **Supplier**, **Invoice**, **PO / line**, **Job** (when the line was bought
  for one), **Part**, **Description**, **Quantity**, **At PO price**, **Invoiced value**,
  **Difference** (above zero, they billed more), **Currency** and **Difference (CAD)** at the PO's
  exchange rate, blank when there is none.
- A charge is on no PO: a supplier can bill one delivery for several.
- Stock and job costs stay at the PO price: the report is where to see the difference.

## Supplier returns

Goods sent back to suppliers over the dates, per supplier. Needs `purchasing.view`.

- **Returned from** / **Returned to**, **Supplier**.
- Columns: **Returned**, **Return** (with its **Returns note**), **GRN**, **PO / line**,
  **Part**, **Quantity**, **Unit**, **How** (For credit, Kept in stock, To be sent again),
  **Value** (costs only).

## Coming from the old system

Replaces Outstanding P/Orders (`PCKp025`), P/Orders by Supplier (`PCKp040`, and the enquiry `PCKe007`), Unallocated
Purchase Receipts (`PCKp066`) and Supplier Returns (`PCKp062`). There is no report runner: they
are screens.

## Related

- [PO order book](po-order-book.md)
- [PO chase list](chase-late-purchase-orders.md)
- [Return goods to a supplier](return-goods-to-supplier.md)
