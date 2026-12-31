---
title: Print pallet labels
summary: Print a label for each pallet a job made, blind or with an address, or print labels ahead of production.
screens: ["/production/$woNo/labels", "/production/$woNo"]
roles: [production, shopfloor, manager, admin]
---

# Print pallet labels

Each pallet of finished goods gets a label: customer, customer PO, job, order, item, size,
quantity on the pallet and the date made. They print one to a letter page on an office printer.
The page shows the labels as a PDF, made in the browser.

## Where

- On the job → **Pallets** → **Print labels** (once stock is on pallets), or **Print labels
  ahead** (before anything is made).
- Straight after **Book to stock**, with **Print pallet labels** ticked.
- On the tablet: **Print labels**. On Bookings, the **Labels** link of a machine's job.

## Steps

1. Tick the **Pallets to label** (all pallets with stock, or the ones just booked).
2. Tick **Blind (no RL Packaging)** for goods shipped without our name.
3. **Address**: No address, Company address, or Customer address.
4. **Blank address**: a ruled line to write the delivery address by hand.
5. **Supplier label** (only when a supplier is on the job): for a supplier making or shipping the goods; names the supplier and RL
   Packaging's PO.
6. **Copies of each**.
7. Press **Print 4 labels** (the button counts them), or **Download PDF** to save the labels.
   Changing a choice above makes the PDF again; **Print** is greyed out until it is ready.

## Labels ahead of production

Press **Print labels ahead**. Enter **Labels**, **Pallet quantity** and **Last pallet** (what is
left of the job). It starts from the item's pallet quantity. The made date is left blank to
write in. Press **Label booked pallets instead** to go back.

## Good to know

- **Blind** labels leave off RL Packaging's name, logo and its own numbers (job, item, order),
  for goods shipped without our name. Company address is not offered on a blind label.
- The top of the label is blank with a fold line: fold it into the stack so the label hangs
  down the side of the pallet.
- A label for a pallet in stock says its pallet number in large figures: type it into **Move a
  pallet** on the [Forklift screen](forklift.md). Labels printed ahead of production have none:
  the pallet has no number yet.
- There is no barcode on the label. A [load tag](../purchasing-stock/load-tags.md) of the same
  pallet can have one.
- Opened from a machine's tablet, the page has a **Back to the machine** button.
- A pallet's quantity is what is on it now (less anything shipped or used).
- Label text is big and bold to read from a forklift and through shrink wrap. The customer PO
  prints in the centred box as big as the quantity, on up to four lines (a long PO breaks at its
  dashes). The smaller details shrink to make room; the quantity never does.
- Each label always fits its one page.

## Coming from the old system

Replaces Pallet Labels (`PCKp007`). Customer-specific label formats are not built: only the
regular and blind labels.

## Related

- [Print load tags](../purchasing-stock/load-tags.md) (pallets no job made)
- [Book finished goods to stock](book-to-stock.md)
