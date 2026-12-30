---
title: Export a list to CSV
summary: Download a staff list as a CSV file for Excel with its Export CSV button; it holds exactly the rows your search and filters show.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Export a list to CSV

The lists of records have an **Export CSV** button, beside the search box or just above the table
on the right. It downloads the list as a CSV file that opens in Excel. Reports, the shipping
history and other printable lists have **Export CSV** or **Download CSV** at the top of the page.

## Which lists have it

- **Sales**: customers, quotes, quote requests, customer requests, CRM tasks, customer prices and price changes,
  price increases, sales orders, the order schedule, complaints.
- **Items**: items, samples, dies, printing plates, tooling to order and tooling repairs.
- **Production**: jobs, problems from the shop floor.
- **Shipping**: BOLs, the trips list, collection trips, customer returns.
- **Purchasing**: purchase orders, the chase list, supplier quote requests, the collection
  schedule, goods received, supplier invoices, suppliers.
- **Stock**: stock, pallets, stock by part and by location, customer stock by location, rolls,
  trim, ink, empty pallets, stock movements, stocktakes, valuation and parts below their minimum.
- **Finance**: invoices and credit notes, credit overrides.

A few lists don't: the to-do lists you work down (such as Board to order and To pick), the tables
inside a record's page, and the Setup screens.

## Steps

1. Search, filter and sort the list until it shows what you want.
2. Click **Export CSV**. The file downloads as the list's name and today's date, for example
   `customers-2026-12-15.csv`.

## Good to know

- The file holds every row that matches your search and filters, on every page, in your sort
  order. On a long list that loads as you scroll, it fetches all matching rows, not only those
  you've scrolled to.
- It has every column of the list, including ones you've hidden with **View** or that are left out
  to fit your screen. A column that shows two things, such as a customer's code and name, becomes
  two columns.
- Dates and times are written as 2026-12-15 and 2026-12-15 14:05, by the plant's clock, so Excel
  can sort them.
- It never shows more than the screen does: prices, costs and contact details your roles hide
  are blank in the file too.
- The button is greyed out while a long list is still loading, and greyed out or not there when
  the list is empty.
- A list of more than 500 rows is fetched 500 at a time. While it is, the button reads
  **Exporting… 1,500 rows so far** and the number climbs, so you can see a big export is still
  working; the file downloads once it has every row. **Print BOLs** on the shipped lines does the
  same.
- "Couldn't export the list. Try again." means the download failed part way; try again.
- For the item, contact and marketing exports that came from the old system's Special Routines,
  use [Exports](exports.md).

## Related

- [Lists and tables](lists-and-tables.md)
- [Exports](exports.md)
