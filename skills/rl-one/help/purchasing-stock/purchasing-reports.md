---
title: Purchasing reports
summary: Outstanding POs, POs by supplier, unmatched receipts and supplier invoices, supplier price differences, landed costs (freight, duty, tariffs) and supplier returns, to filter, print and download.
screens: ["/reports/outstanding-purchase-orders", "/reports/purchase-orders-by-supplier", "/reports/unallocated-purchase-receipts", "/reports/supplier-price-differences", "/reports/landed-costs", "/reports/supplier-returns"]
roles: [purchasing, accounts, manager, admin, estimating, sales, production, readonly]
---

# Purchasing reports

Six reports under **Reports**. Each filters on screen, prints landscape and downloads CSV.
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
- A line with no price shows **No price**, not $0.00. A note says how many there are and that the total is
  short by them, on the print and in the CSV too.
- A due-date range leaves out lines with no due date; with no range they sort last.

## Purchase orders by supplier

PO lines placed over a date range, per supplier with a subtotal. Needs `purchasing.view`.

- **Ordered from** / **Ordered to** (this month to date by default), **Supplier**, and
  **Outstanding only**.
- With costs, each line shows its **Price** and what it is **Per** (MSF for board, ton for
  rolls, else the line's unit), its **Disc %** and its **Value**. Price is before the
  discount; Value is after it. A laptop has room for **Price**; on a narrower screen it is left
  out and **Show them** brings it back.
- The unit is beside **Qty**; where there isn't room, point at the quantity. The CSV and the
  print have it as a column. A long part number or description takes a second line.
- Cancelled lines are left out. Lines with no price are counted in a note, as above.

## Unmatched receipts and supplier invoices

Both ways goods and bills can disagree, as at a day. Needs `costs.view`.

- **Received, not invoiced**: goods that no supplier invoice covers yet, valued at the PO price: the
  goods-received-not-invoiced accrual (the old Unallocated Purchase Receipts).
- **Invoiced, not received**: goods suppliers billed that have not come, or that went back and are not
  credited yet, as they were billed.
- **As at** a date, **Supplier** and **Show** (both, or one of them). Rows are grouped by which it is
  and by supplier, each with its subtotal. The two are never added together.
- Columns: **Received**, **GRN**, **PO / line**, **Supplier invoice**, **Advice no.**, **Part**,
  **Description**, **Received qty**, **Invoiced qty**, **Not invoiced**, **Not received**, **Unit**,
  **Value**, **Home value** (in CAD at the PO's exchange rate).
- A charge on a PO that has come in, and that no invoice bills yet, is a row of its own (**Charge: …**).
- **Received, not invoiced (C$)** and **Invoiced, not received (C$)** at the top cover every line; the
  first has the charges in it too. At most 5,000 of each are listed, oldest first; the page says so when
  there are more.
- **No rate** under Home value is a PO in US dollars, say, saved with no exchange rate. The page counts
  them, and the C$ total leaves them out: set the rate on the PO
  ([purchase order](purchase-order-page.md)).
- Clear them by [matching supplier invoices](match-a-supplier-invoice.md).

## Supplier price differences

Where suppliers billed something other than the PO price, and what they charged on top (delivery),
from [matched supplier invoices](match-a-supplier-invoice.md). Needs `costs.view`.

- **Invoiced from** (the first of this month to start) / **Invoiced to**, **Supplier**, and **Group
  by** Supplier, PO or Job.
- Columns: **Invoiced**, **Supplier**, **Invoice**, **PO / line**, **Job** (when the line was bought
  for one), **Part**, **Description**, **Quantity**, **At PO price**, **Invoiced value**,
  **Difference** (above zero, they billed more), **Currency** and **Difference (CAD)** at the PO's
  exchange rate, blank when there is none. A note above the list counts those: they aren't in the totals.
- Each group has a **Subtotal**, and the report a **Total**. **Difference (CAD)** always has one; the
  others only when every line in it is in one currency.
- A charge is on a PO only when it was entered for one: a supplier can bill one delivery for several.
  One that bills a charge already on the PO shows only when the amount differs.
- **Kind** says what a row is: a price, a charge, a credit, or a credit for goods returned, damaged or not
  received. The last is not a change of price, so the figures at the top add it up apart: **Prices and
  charges** and **Credits for goods returned, damaged or not received**.
- A supplier's credit note shows below zero.
- Stock stays at the PO price: the report is where to see the difference. A charge for a PO or a job is
  in that job's cost.

## Landed costs

What imported or tariffed goods really came to: the purchase orders with a charge beside the goods.
Needs `costs.view`.

- **Ordered from** (the last 90 days to start) / **Ordered to** and **Supplier**.
- Columns: **Ordered**, **PO**, **Jobs**, **Charges** (each with who billed it, or "to be billed"),
  **Goods received** (at the PO price), **Price difference** (what suppliers billed for those goods over or
  under the PO price), **To be billed**, **Billed** (both are charges), **Landed** (the four together) and
  **Added** (what it came to over the PO price, as a share of the goods). In Canadian dollars, before tax.
- Goods not billed yet count at the PO price, so **Landed** settles once every invoice is matched.
- **No rate**: the PO is in another currency, or a charge on it is, with no exchange rate, so it isn't in
  the C$ totals or its jobs' costs. A note above the list counts them. Enter the rate on the purchase order.
- A charge is on a PO when it is on the PO's own **Charges**, or a supplier's invoice names the PO.
- The jobs a PO buys for share its charges by value, in their **Cost so far**. A price difference isn't in
  a job's cost, or in what stock is worth: both keep the PO price.

## Supplier returns

Goods sent back to suppliers over the dates, per supplier. Needs `purchasing.view`.

- **Returned from** / **Returned to**, **Supplier**.
- Columns: **Returned**, **Return** (with its **Returns note**), **GRN**, **PO / line**,
  **Part**, **Quantity**, **Unit**, **How** (For credit, Kept in stock, To be sent again),
  **Value** (costs only).

## Coming from the old system

Replaces Outstanding P/Orders (`PCKp025`), P/Orders by Supplier (`PCKp040`, and the enquiry `PCKe007`), Unallocated
Purchase Receipts (`PCKp066`) and Supplier Returns (`PCKp062`). Landed costs is new. There is no report runner: they
are screens.

## Related

- [PO order book](po-order-book.md)
- [PO chase list](chase-late-purchase-orders.md)
- [Return goods to a supplier](return-goods-to-supplier.md)
