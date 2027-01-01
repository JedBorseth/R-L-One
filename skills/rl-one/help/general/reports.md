---
title: Reports
summary: Every report under Reports in the sidebar, what it's for, who can open it, and how reports print and download.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Reports

The **Reports** section of the sidebar holds the old-system reports people still use, as
screens. You see the ones your roles open. **Exports** is listed first; the rest are in folding
sub-groups by area: **Order reports**, **Purchase reports**, **Production reports** and **Stock
reports** (click one to open it).

## How every report works

1. Set the filters at the top (dates, customer or supplier range, sort). The report updates as you
   change them, and the filters are kept in the address, so you can bookmark a report. Most open on
   this month so far: in the first days of a month, pick **Last month** under **Period** for the month
   just ended.
2. **Print** opens the report as a PDF, landscape on Letter, with the filters you chose listed
   under the title and the date printed; **Print** or **Download PDF** from there. A long report
   runs onto as many pages as it needs, each with the column headings and "Page n of m", at a
   size that can be read: long text wraps in its column rather than being cut off. The filters
   themselves don't print.
3. **Download CSV** saves the rows for Excel, without subtotals.

Reports refresh themselves like every screen ([Screens update themselves](live-updates.md)).
Values and costs are left out for staff who can't see them.

## The reports

| Report | For | Needs | Guide |
| --- | --- | --- | --- |
| Exports | Items, customer, marketing and supplier contact CSVs | see page | [Exports](exports.md) |
| Sales by rep | What each rep sold, and their commission base | Close periods | [Sales by rep](../despatch-finance/sales-by-rep.md) |
| Outstanding orders | Open order lines still to ship, with free stock | View sales orders | [Outstanding orders](../despatch-finance/outstanding-orders.md) |
| Outstanding by customer | Open order lines, totalled per customer | View sales orders | [Outstanding orders by customer](../despatch-finance/outstanding-orders-by-customer.md) |
| Orders due | What's due late, this week and by week, by customer, item or machine | View sales orders | [Orders due](../despatch-finance/orders-due.md) |
| Outstanding purchase orders, Purchase orders by supplier, Supplier returns | What suppliers owe and what was ordered | View purchase orders | [Purchasing reports](../purchasing-stock/purchasing-reports.md) |
| Unmatched receipts and supplier invoices | Received, not invoiced, and invoiced, not received | See costs | [Purchasing reports](../purchasing-stock/purchasing-reports.md) |
| On-time shipping | Each delivery the dashboard's on-time figure counts, and how it counts | View shipments | [On-time shipping](../despatch-finance/report-on-time-shipping.md) |
| Production report, Production efficiency, Downtime, OEE by machine, Waste | Bookings, hours, stoppages and scrap | View jobs | [Production reports](../production/production-reports.md) |
| Production valuation | Labour and overhead value of production | See costs | [Production valuation](../production/report-production-valuation.md) |
| Gross profit by job | What each completed job sold for and cost, by customer or rep | See costs | [Gross profit by job](../production/report-job-profit.md) |
| Redo cost | Material issued to jobs that make goods again, by week | See costs | [Redo cost](../production/report-redo-cost.md) |
| Material stock list, Minimum stock list, Customer stock status, Customer stock retention | Board and parts on hand, on order and required; below minimum; customers' held and aged stock | View stock | [Inventory reports](../purchasing-stock/stock-reports.md) |
| Material stock valuation, Finished stock valuation | Stock values | See costs | [Stock valuation reports](../purchasing-stock/stock-valuation-reports.md) |

## Good to know

- Every list screen also has its own **Export CSV** ([Export a list to CSV](export-a-list-to-csv.md)).
- The dashboard's panels are the quick view; the reports are the full lists behind them.
- Invoice details for accounting are on Finance → **Invoice export**.

## Coming from the old system

The old system had over 50 reports, spooled as PDFs. RL One has rebuilt the ones still in use as
screens; the program code of each is a keyword in the command menu (type `pckp050`).

## Related

- [Exports](exports.md)
