---
title: Print a BOL
summary: Print or reprint the bill of lading for a despatch, with both addresses, the pallets and signature boxes.
screens: ["/despatches/$despatchNo/print"]
roles: [purchasing, manager, admin, sales, accounts, readonly]
---

# Print a BOL

The BOL (bill of lading and packing slip) travels with the goods and comes back signed.

## Where

A BOL's page → **Print BOL**. Needs `despatch.view`.

## Steps

1. Open the BOL (from BOLs, the Despatch screen's History tab, an invoice or an order).
2. Click **Print BOL**. The print page shows the document.
3. Click **Print** and print one letter page, or as many copies as the truck needs.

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
  the BOL ([blind BOL](blind-bol.md)). Needs `despatch.edit`.
- Once signed, scan or photograph it and upload it as the [proof of delivery](proof-of-delivery.md).

## Related

- [A BOL's page](bol-page.md)
