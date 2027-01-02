---
title: Quote a pad from a roll
summary: Quote chipboard or linerboard pads cut off a roll, sheeted to size or die cut, with the roll width and the trim waste worked out.
screens: ["/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Quote a pad from a roll

Pads can be cut from sheets of board or straight off a roll. Off a roll, RL One works out which
roll width wastes least, how many pads come across it and what the trim costs.

## Where

A **Pads** quote, **Made from** at the top of the **Pad** card. Needs `estimating.edit` (Sales /
CSR, Order desk, Quoting, Manager, Admin).

## Steps

1. Click **New quote** and pick **Pads**.
2. Beside **Made from**, click **Roll stock**.
3. Type the **Pad length** and **Pad width**.
4. Under **How it's cut**, pick:
   - **Sheeted**: the sheeter cuts the pads to size.
   - **Die cut**: the sheeter cuts sheets the roll's full width, and a die cuts the pads out of them.
5. Under **Roll stock**, click the stock. It fills in the **Cost per ton** and **Weight per MSF**
   from Quoting rates; type over either for this job.
6. For a die cut pad, pick the **Die cutter** and type the **Die number** if it has one. For
   a new die, type its **New die (one-time)** cost too; a number with no cost is a die they already
   have.
7. Set the quantities and margin, and save as usual.

The line under the sizes says how it is cut: `4 across a 48" roll, cut every 11" · 0" trim across
the roll, 0% waste`.

## Good to know

- **Roll width**: blank picks the width that wastes least of the ones on Quoting rates, under
  Partitions. Type one to hold the job to it.
- **Number out** (die cut): blank takes the most that fit. Type it when the die is already made,
  or to keep the die small.
- **Die trim** (die cut): both sides together. Blank takes the trim on Quoting rates, under Boxes.
- **Overs** add to the roll to order, not to the price.
- The same sheet on a **Sheeter & laminating** quote is often cheaper, most of all on a short run: that
  type leaves out the roll's trim, the sheeter's set-up and the small-run charges. It says what the
  pad would be when the two differ, and at which margin: type the same one on the pad quote to get
  that price.
- The price covers the whole roll width, so the trim is paid for. The waste percentage and small-run
  charges are the ones other pads take.
- **The pad doesn't fit**: it is wider than every roll listed, or longer than the longest cut. Type
  the roll width you would buy. With too high a **Number out**, the message says the most that fits:
  lower it to that or less. The quote can't be sent until it fits.
- A quote with no **Cost per ton** or **Weight per MSF** can't be sent, marked won or converted.
- **Ink colours** says what the pads are printed in. It adds nothing to the price: add the printing
  under **Extras** and the plates under **Tooling**.
- [Quoting it again](requote.md) takes today's cost per ton, unless somebody typed one.
- Clicking **Board** goes back to pads cut from sheets, and drops the roll stock.

## Turning the quote into an item

The item goes on the roll grade whose name matches **Material**
([Roll grades](../purchasing-stock/roll-grades.md)), so its jobs count in roll demand. The won
quote's **Board and costing** tab shows the rolls to buy, with **Raise roll PO**
([Order chipboard rolls](../purchasing-stock/order-chipboard-rolls.md)).

## Related

- [Quote editor](quote-editor.md)
- [Quoting rates](quoting-rates.md)
- [Turn a won quote into an item and order](convert-a-quote.md)
