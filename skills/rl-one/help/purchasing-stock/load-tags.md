---
title: Print load tags
summary: Print the tag for any pallet, whatever it came from (bought in, counted, adjusted or split), or type one by hand, with or without a barcode.
screens: ["/stock/load-tags"]
roles: [warehouse, purchasing, orderdesk, production, shopfloor, manager, admin]
---

# Print load tags

A load tag says what is on a pallet: customer, customer PO, item, size and quantity, on one
letter page. It is the same tag as a job's [pallet label](../production/pallet-labels.md), for
pallets that didn't come from a job.

## Where

Needs `stock.view`.

- [Finished stock](finished-stock.md) → **Load tag** on the pallet's row. A part's page has it too.
- After **Split pallet** or **Adjust stock**, from the message.
- A goods receipt's page → **Load tags**, for the pallets and board it put into stock: those also say the
  supplier and our PO, and have no barcode ([Goods received](goods-received.md#load-tags)).
- Finished stock → **Load tag by hand**, for a pallet that isn't in RL One.

## Steps

1. Untick any pallet you don't want a tag for.
2. Tick **Barcode** for a barcode of the pallet number, with a P in front (`P700`). It starts unticked.
3. Tick **Blind (no RL Packaging)** for goods shipped without our name.
4. **Copies of each**.
5. Press **Print 2 tags** (the button counts them), or **Download PDF**.

## Type a tag by hand

1. Press **Load tag by hand** on Finished stock.
2. Type the **Customer**, **Customer PO**, **Item**, **Description** and **Quantity on each pallet**.
   An item or a description is enough, with the quantity.
3. **Pallets** makes that many tags, numbered "1 of 3". **Last pallet** is for one that isn't full.
4. Tick **Barcode** for a barcode of the item.
5. Press **Print**.

Typing a tag moves no stock and nothing is kept: put the pallet into stock with
[Adjust stock](adjust-stock.md) and print its tag from there.

## Good to know

- The tag shows the customer order the goods were made or bought for. Stock for nobody in particular
  names the customer its item is made for, if any.
- The quantity is what is on the pallet now. A pallet with nothing left on it prints no tag.
- The pallet number prints in large figures, to type into **Move a pallet**, barcode or not.
- A job's pallet says its place among all the job's pallets ("2 of 5"), as on the job's own labels,
  also after a split and when you print one tag at a time.
- The barcode of a pallet holds P and its pallet number, so it can't be taken for a count. Tags printed
  before, without the P, still scan; a typed one holds the item, up to 24 letters,
  digits and signs.

## Related

- [Finished stock](finished-stock.md)
- [Print pallet labels](../production/pallet-labels.md)
