---
title: Print a BOL
summary: Print or reprint the bill of lading for a shipment, or several in one run, with both addresses, the pallets and signature boxes.
screens: ["/despatches/$despatchNo/print", "/despatches/print"]
roles: [purchasing, manager, admin, sales, accounts, readonly]
words: [bol, bill of lading, packing slip]
---

# Print a BOL

The BOL (bill of lading and packing slip) travels with the goods and comes back signed.

## Where

A BOL's page → **Print BOL**. Needs `despatch.view`.

## Steps

1. Open the BOL (from BOLs, an invoice or an order).
2. Click **Print BOL**. The print page makes the BOL as a PDF and shows it.
3. Click **Print** and print it, as many copies as the truck needs, or **Download PDF** to save
   or email the same file. It is named by the customer's PO, the BOL number and the date.

## Several at once

To reprint a batch (a day's BOLs, a customer's, an order's), open
[BOLs](bols.md), tick them or filter the list, and click **Print … BOLs**. **By shipped line** has the
same button for the BOLs its lines are on, and the [trips day board](trips-day-board.md) has one for
the BOLs on the day's trips, and one on each trip's card. The print page makes one PDF of every BOL in the list, lowest number first (a trip's in stop order), each starting a new page;
**Print … BOLs** prints it in one run and **Download PDF** saves it. A cancelled BOL is left out
and named above the PDF. One run takes 100 BOLs at most.

## How it fits the page

The BOL fits its own pages, so there is nothing to set in the print dialog:

- A BOL that fits prints on one page at full size. One a little too long has its spacing
  tightened, then shrinks a little, never so far that the text gets hard to read.
- A short BOL (ten lines or fewer) is always one page.
- A long BOL prints at full size over several pages: the table's headings repeat at the top of
  each page, a line never splits between pages, the last lines go over with the total and the
  signatures, and the foot of each page reads "BOL 30002 · Page 2 of 3".

## What it prints

- Header: BOL number, Date, Invoice no., Account.
- **Shipped from** (RL Packaging, from Setup → Company), **Sold to** and **Ship to** (with the
  delivery address's contact name and phone, when it has them).
- Lines: Customer PO, Our order, Job # (the job the line was made on, or "—" for bought-in
  and stock lines), Item (with the customer's ref., the line's delivery ref. and the call-off),
  Ordered (with "500 before" when earlier BOLs shipped some), Shipped (marked Part or Complete,
  with "600 to follow" when more is still to ship) and Pallets. Under the item, "Pallets: 3 × 3,200,
  1 × 3,204" says how the line sits on its pallets, when that is known. The Pallets column adds up to the
  total under it: a pallet two lines share counts on the first and says "Shared" on the other, and
  when only the whole load's count is known the lines are left blank.
- Delivery: method, Carrier, Freight terms, Window (unless any time), Pallets, Pallet sizes,
  Gross and Net weight (lb), Volume (ft³), Lines, Total quantity, the customer's delivery
  instructions, the orders' **Special instructions**, Call ahead and the BOL's note. A freight
  company charges by weight, so its BOL with no gross weight prints a blank to write it in, and
  the print page says so: set it with [Correct BOL](bol-page.md#correct-a-bol).
- On a carrier's BOL, what was filled in of **Bill freight to**, **PRO no.**, **Freight class**
  and **Declared value** ([change them](change-delivery-or-freight.md)).
- Never the **Driver only** note: the receiver keeps this copy. It is on the
  [trip's drop list](trip-pick-and-drop-lists.md) and in [driver mode](driver-mode.md).
- A box for **Exceptions (shortages, damage)** and signature boxes: **Shipped by**,
  **Carrier** (driver, signature, trailer no.) and **Received by**.

## Shipping to the US

A BOL that ships outside Canada is marked **Cross-border**, and its PDF ends with a **Commercial
invoice** for customs on a page of its own: the exporter, who bought the goods and where they go,
our invoice number, the customer's PO, the pallets and weights, any freight charged, then each line's
HS code, country of origin, quantity and value in the order's currency, with the total and room to
sign. It is for the border only. The customer still
gets their own invoice.

- **Commercial invoice for customs** on the print page leaves it out or puts it back. A blind BOL
  prints without it unless you tick it, because it names RL Packaging and shows prices.
- The HS code and country of origin come from the item: **Customs** on
  [the item's page](../estimating/item-page.md), the weights from **Correct BOL**, and the importer's
  tax number from the customer. The BOL's page and the print page name what is missing before you
  print, and the paper leaves a blank to write in. **Terms of sale** is always a blank: agree it with
  the customer.
- An item made here is from Canada unless its page says otherwise. A bought-in item has no origin
  until someone sets it.
- **Value** is what the customer is billed for the goods, with a line's surcharge or discount in it, and
  **Unit value** is that for one piece, to 3 decimals or more. An item priced per 1,000 shows its price for one.
- Part of a lot price is valued by the share of the lot on this BOL.
- It shows prices, so it prints only for staff who can see them (`prices.view`).
- What makes a BOL cross-border is the country on the address it ships to. If the mark is missing,
  correct the delivery address.

## Good to know

- A cancelled BOL has nothing to print.
- **Blind (no RL Packaging)** on the print page makes it a blind packing slip and saves that on
  the BOL ([blind BOL](blind-bol.md)); the PDF is made again straight away. Needs
  `despatch.edit`. A BOL saved as blind prints blind in a batch too; the batch page has no tick
  of its own. It is greyed out, with **Only to a named delivery address.** beside it, when the goods
  went to the customer's own address. The commercial invoice for customs makes no difference to it.
- The PDF is made from the BOL as it is now: printing again later picks up any change.
- Once signed, scan or photograph it and upload it as the [proof of delivery](proof-of-delivery.md).

## Related

- [A BOL's page](bol-page.md)
