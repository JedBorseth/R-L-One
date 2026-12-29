---
title: Exports
summary: Download items, customer contacts, a marketing mailing list and supplier contacts as CSV files for Excel.
screens: ["/reports/exports"]
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Exports

Four ready-made CSV files that open in Excel, from the old system's Special Routines exports. Every
list also has its own **Export CSV** button ([Export a list to CSV](export-a-list-to-csv.md)).

## Where

Reports → **Exports**. Each export shows only if you can open the list it comes from.

## The exports

| Export | What's in it | Filters | Needs |
| --- | --- | --- | --- |
| **Items** | Each current item's latest version, one row per quantity break, with its sizes, board, print and price | Customer, Status | View items |
| **Customer contacts** | Customer and prospect contacts with their account and address | Email addresses only; Accounts with no contacts only; Active accounts only | View customers and contact details |
| **Marketing campaign** | Contacts to mail. Leaves out contacts excluded from mailshots and accounts marked no further contact | Account type (Prospects and customers, Customers only, Prospects only); Sector; Lapsed accounts only | View customers and contact details |
| **Supplier contacts** | Every supplier contact with the supplier's phone and email | Active suppliers only | View suppliers |

## Steps

1. Set the export's filters (or leave them for everything).
2. Click **Download CSV**. It says "Exporting…" while it builds the file, then downloads it.

## Good to know

- Selling prices in the Items export are blank unless you can see selling prices.
- An account is marked **No further contact**, or given a **Lapsed reason**, on its record's
  **Edit** sheet ([Edit a customer's details](../sales/edit-a-customer.md)). A contact is left
  out of mailshots on the [contact itself](../sales/customer-contacts.md).
- Shop floor users don't get the contact exports: they're nothing but contact details.
- "Nothing to export" means you can't open any of the lists these come from.
- Invoice details for accounting have their own screen: Finance → **Invoice export**
  ([Invoice export](../despatch-finance/invoice-export.md)).
- The other reports under Reports belong to their areas: order reports under
  [Sales](../sales/README.md), purchasing and stock reports under
  [Purchasing and stock](../purchasing-stock/README.md), production reports under
  [Production](../production/README.md).

## Coming from the old system

Replaces Export Specifications (`PCKs011`), Export Customer Contacts (`SOPs016`), Export
Supplier Contacts (`PCKs023`) and Export Marketing Campaign Data (`PCKs027`). Nothing is marked
"exported": you can download the same file again any time.

## Related

- [Export a list to CSV](export-a-list-to-csv.md)
- [Who sees prices, costs and contact details](prices-costs-and-contact-details.md)
