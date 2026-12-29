---
title: Print a BOL
summary: Print or reprint the bill of lading for a shipment, or several in one run, with both addresses, the pallets and signature boxes.
screens: ["/despatches/$despatchNo/print", "/despatches/print"]
roles: [purchasing, manager, admin, sales, accounts, readonly]
---

# Print a BOL

The BOL (bill of lading and packing slip) travels with the goods and comes back signed.

## Where

A BOL's page → **Print BOL**. Needs `despatch.view`.

## Steps

1. Open the BOL (from BOLs, an invoice or an order).
2. Click **Print BOL**. The print page shows the document.
3. Click **Print** and print one letter page, or as many copies as the truck needs.

## Several at once

To reprint a batch (a day's BOLs, a customer's, an order's), open
[BOLs](bols.md) → **By shipped line**, filter the list, and click **Print … BOLs**. The print
page shows every BOL in the list, lowest number first; **Print … BOLs** on that page prints
them in one run, each starting a new page. A cancelled BOL is left out and named above the
documents. One run takes 100 BOLs at most.

## What it prints

- Header: BOL number, Date, Invoice no., Account.
- **Shipped from** (RL Packaging, from Setup → Company), **Sold to** and **Ship to** (with the
  delivery address's contact name and phone, when it has them).
- Lines: Customer PO, Our order, Job # (the job the line was made on, or "—" for bought-in
  and stock lines), Item (with the customer's ref. and the call-off), Ordered, Shipped (marked
  Part or Complete) and Pallets.
- Delivery: method, Carrier, Freight terms, Window (unless any time), Pallets, Pallet sizes,
  Gross and Net weight (lb), Volume (ft³), Lines, Total quantity, the customer's delivery
  instructions, Call ahead and the BOL's note.
- A box for **Exceptions (shortages, damage)** and signature boxes: **Shipped by**,
  **Carrier** (driver, signature, trailer no.) and **Received by**.

## Good to know

- A cancelled BOL has nothing to print.
- **Blind (no RL Packaging)** on the print page makes it a blind packing slip and saves that on
  the BOL ([blind BOL](blind-bol.md)). Needs `despatch.edit`. A BOL saved as blind prints
  blind in a batch too; the batch page has no tick of its own.
- Once signed, scan or photograph it and upload it as the [proof of delivery](proof-of-delivery.md).

## Related

- [A BOL's page](bol-page.md)
