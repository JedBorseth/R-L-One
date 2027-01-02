---
title: Production tags
summary: Print a large work-in-process tag for each pallet a step made, saying which job it is, which pallet, and where it goes next.
screens: ["/production/$woNo/tag", "/floor"]
roles: [shopfloor, production, manager, admin]
---

# Production tags

A production tag goes on each pallet of part-made work between machines, so anyone can see
which job it is and where it goes next without opening the job. It is a label only: printing
tags changes no stock and books nothing.

It is not the finished-goods [pallet label](pallet-labels.md): a tag has a striped band that
says **Work in process · not for shipping**, and a black **Next** box.

## Where

- On the shop floor tablet, on an open job: **Print production tag**.
- After you stop a run and book good boxes, the tablet offers **Print tag** for 30 seconds, with
  the quantity you just booked filled in.

## Steps

1. **Pallets**: how many tags (one per pallet; **−** and **+**, up to 50).
2. **On each pallet**: the quantity on a full pallet. With more than one pallet, **On the last**
   is the quantity on the last one. Leave them empty to write the quantity in by hand.
3. **This tablet's tag printer**: the printer to pick (remembered on this tablet; see
   [Print job sheets](print-job-sheets.md#from-the-shop-floor-tablet)).
4. Press **Print 3 tags** (the button counts them). The tags open as a PDF, one tag to a letter
   page, and the print dialog opens by itself. **Download PDF** saves them instead. **Back to
   the machine** returns to the tablet.

On the tag page you can still change the pallets and quantities before printing again. Opened from the
tablet, tap a number there and type: the new one replaces it.

## What a tag shows

Each tag is one letter page. Like the pallet label, the top 1.5 inches are left blank above a
dashed **FOLD** line, so the tag folds over the load the same way. Below the fold, in large type:

- the **job number** and **pallet 2 of 3**;
- **Next**: the next machine, **Outwork**, or **Stock** after the last step, set as large as
  fits. **No steps** means the job has no route: check with the office;
- the item number, its [item flags](../estimating/item-flags.md) by name, the due date, the
  customer and the customer PO;
- the **quantity** on the pallet, or a line to write it in;
- a barcode of the job number: the tablet's scanner opens the job from it.

## Coming from the old system

The old system printed no work-in-process tag; the floor wrote on the pallets (Trello card 103).

## Related

- [Start a job on the tablet](floor-start-a-job.md)
- [Pause or stop the clock](floor-pause-and-stop.md)
- [Pallet labels](pallet-labels.md)
