---
title: Customer location inventory
summary: Customers' finished stock at RL's locations and at their own sites, to download as CSV or print, and moving it between them.
screens: ["/stock/customer-locations"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Customer location inventory

Customers' finished stock at each location: in RL's own locations and at the customers' own
sites. A **customer location** is a site of the customer's own where RL keeps that customer's
stock; it is still RL's stock.

## Where

Inventory → **Finished stock**, then the **Customer locations** tab. Needs `stock.view`; transferring needs `stock.edit`.

## The report

- Filters: customer, **From area** / **To area** (sales area), **From location** / **To
  location**, **Only at customers' sites**.
- Columns: **Customer**, **Area**, **Part**, **Description**, **Customer ref**, **Location**
  (marked **At customer** for a customer's site), **Pallets**, **Stock**, **Allocated**,
  **Free**.
- Every row that matches is listed, however many there are. A long list arrives a page at a
  time: the line over the table says how many rows have come so far, then the total.

## Download and print

The line over the table says which customer, areas and locations the report is for, and how
many rows it has.

- **Download CSV** saves the report as a file for Excel: the columns on screen and the
  **Customer name**, every row, with **At customer** as Yes or No.
- **Print** prints the table, landscape, with that line and the date above it; the filters,
  buttons and the **Transfer to** and **Quantity** boxes are left off, and a column the screen
  left out to fit is still printed. To keep a PDF, choose Save as PDF in the print window.

Both wait until the whole report has loaded.

## Move stock to or from a customer's site

1. Choose one customer ("Choose a customer to move its stock to or from another location").
2. On each row to move, pick **Transfer to** (RL's own locations and this customer's sites;
   **Leave here** to skip) and the **Quantity** (blank = all of it).
3. Click **Transfer** and confirm.

Free pallets move first, oldest first. A whole pallet moves with its history and job; part of a
pallet splits onto a new pallet.

## Good to know

- A customer location holds only that customer's finished parts.
- Stock there stays in the stock figures and valuations: a transfer changes neither quantity
  nor value.
- Shipping does not count or pick stock at a customer's site (it is already there), but you can
  choose such a pallet by hand on a shipment.
- Invoicing stock used at a customer's site is not built yet: the owner still has to decide
  whether it is invoiced on transfer or on use.
- Customer locations are set up on Setup → Code tables → Locations, with "Customer site of" set.

## Coming from the old system

Replaces Transfer Customer Location Stock (`PCKt019`) and its report (`PCKp048`).

## Related

- [Inventory by location](stock-by-location.md)
- [Customer stock status](stock-reports.md)
