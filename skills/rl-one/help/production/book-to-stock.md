---
title: Book finished goods to stock
summary: Put what a job made into stock on pallets, print labels, and amend or reverse a receipt that was wrong.
screens: ["/production/$woNo", "/production"]
roles: [production, shopfloor, manager, admin]
---

# Book finished goods to stock

When the boxes come off the last machine, book them to stock. They go onto pallets held for
the job, ready to ship.

## Where

On the job → **Book to stock** (also in the note "… made and not booked to stock yet"). On the
tablet: **Book to stock**. Production → Show **To book to stock** lists every job waiting. Needs
`production.book`.

## Steps

1. **Quantity**: starts at what is waiting (made and not yet in stock).
2. **Pallet breakdown**: a table of lines, each **No. pallets** × **Qty per pallet** with its
   line total. It starts as full pallets of the item's pallet quantity and a part pallet for the
   rest (1,000 at 300 a pallet is 3 × 300 and 1 × 100). Change a line, **Add line** or remove
   one. The total row must match the quantity, or nothing is booked.
3. **The last of the job**: ticked when you book all that was made and the run is over. Untick
   it if more is coming off the machine. The last booking is checked (below).
4. **Last-off checked by**: on the last booking, the initials of whoever checked the last box
   off the machine: print, scores, glue and bundle count. For a sample job or a new item, press
   **Add photo** and take a picture of it; it is kept in the job's Documents.
5. **Reason**: asked when a check warns (below), or when you book more than the job has made.
   Kept with the receipt and shown on the job's History.
6. **Warehouse** (the default one is chosen) and **Stock location**: where the pallets go (a
   blank location is the main warehouse).
7. Tick **Print pallet labels** to go straight to the labels. The tick is remembered on this
   computer.
8. **Notes** (optional), then **Book to stock**.

When the order can ship what you booked, the job's page says "… ready to ship" with **Ship this
order** ([Ship order lines](../despatch-finance/despatch-order-lines.md)), if you create BOLs.

## The checks

They only warn: give a reason and the booking goes through. Or put the figures right. Every
booking warns when:

- the stock would be **over the order** and its over-allowance;
- a pallet holds **more than the item's pallet quantity**.

The last of the job also warns when:

- good and scrap are further than the **yield tolerance** (Setup → Company, 5% unless changed)
  from what the board issued gives: "120 sheets × 2 up = 240 expected, booking 180 + 10 scrap:
  50 unaccounted for";
- the stock is **short of the order** less its under-allowance;
- the **pallet count** is not what the item's pallet quantity makes, or a pallet is not whole
  bundles;
- nobody has put their initials to the **last-off check**, or a sample job or new item has **no
  photo** of it.

Figures the office has to correct afterwards (board used, a board switch, a recount) are put
right with [Reconcile job](reconcile-job.md).

## Amend or reverse a receipt

Under **Stock received** on the job:

- **Amend**: enter the **Quantity it should be** and a **Reason**, then **Amend receipt**. Less
  comes off the job's pallets, those split off them included; more goes onto its last pallet. Amend again to fix an amendment.
- **Reverse**: takes the whole receipt back off its pallets, with a reason. Refused once any of
  its pallets has been shipped, moved, split, allocated, adjusted or counted.

## Good to know

- Board must have been issued to the job (unless the item needs none).
- Booking the last step complete in [Book production](book-production.md) books its stock in
  the same dialog, with the same fields. Use Book to stock for what was left for later.
- Booking more than was made is allowed, with a reason; it is not refused.
- A kit job shows **Assemble kits** instead: the crew's kits use up the components and go to
  stock.
- A job that makes a sample has no **Book to stock**: its boxes go to the customer. Complete the
  job when they are made.
- Stock goes in at the job's cost, adjusted for the board actually issued.

## Coming from the old system

Replaces the BTS (book to stock) pseudo-operation. Booking the last step complete books the
stock in the same dialog, and booking more than was made asks for a reason.

## Related

- [Print pallet labels](pallet-labels.md)
- [Reconcile a job](reconcile-job.md)
- [Complete, close out or reopen a job](complete-a-job.md)
