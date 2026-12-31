---
title: Send work out (outwork)
summary: Have a supplier do one step of a job, or make the whole item, on a purchase order that books the work when it comes back.
screens: ["/production/$woNo", "/planning"]
roles: [production, purchasing, manager, admin]
---

# Send work out (outwork)

Outwork is work a supplier does for us: one step (for example outside printing) or the whole
item. RL One ties the purchase order to the job, so receiving the goods books the step.

## Where

- On the job's **Job status** table: the step's **…** menu → **Send to a supplier**, or **Raise PO** on a step already
  marked as a supplier's.
- The **Outwork** panel on the job, and on Planning (every open outwork job).

Raising the PO and sending out need `purchasing.edit` (Order desk, Purchasing, Manager, Admin);
receiving needs `goods.receive` (Purchasing, Warehouse / Shipping, Manager, Admin). Anyone with
`production.view` sees the panel.

## Steps: send a step out

1. Step menu → **Send to a supplier**. The **Purchase order for outwork** dialog opens.
2. **What they do**: the process. **Supplier**: who does it. The supplier's price fills in from
   their contract when there is one.
   When the job came from a quote that priced the work, the supplier, price and **Shipping** are
   already in: "Filled in from the quote" says so, and what to check, such as a supplier who bills in
   another currency.
3. Check **Quantity**, **Price**, **Priced** (Each, Per 1,000, Whole lot) and **Due back**. For a
   step before the job is cut, such as laminating, the box is **Quantity (sheets)** and starts at the
   job's sheets, not its boxes; the PO orders them in sheets and gives the sheet's size, board and
   number up. Cutting on the guillotine counts, unless the sheets still go to the die cutter after it.
   Priced for each piece on the quote, it stays **Quantity (pieces)** and the PO says how many
   sheets go out. **Shipping** goes on the PO as a charge of its own. A printer's PO names the
   item's ink colours.
4. **Raise purchase order**. While something is missing, the bottom of the dialog says what is
   **Still needed**. RL One says "PO … raised" (or "Called off on PO …" against a supplier's open
   order).

## Steps: track it

1. On the **Outwork** panel press **Send out** and record **Quantity sent** and **Sent on** when
   it goes.
2. When it comes back, press **Receive**. It opens the purchase order: receive it as usual (see
   the Purchasing help). The step is booked, and is complete when the PO line is.

Before there is a PO, **Supplier** shows who the quote priced it with ("Quoted: …").

**Status** shows No PO yet, On order, With supplier, Part back or Back. **Sent**, **Last sent**
and **Back** ("40 of 100") show how much has gone out and come back, and **Due back** when the
rest is expected.

## Good to know

- A step done outside is never planned, suggested, timed or booked on our machines.
- Step menu → **Do it in-house on …** brings it back (before a PO is raised).
- To add a supplier's step to a job, press **Add step** and pick the process under **Done by**. It
  needs no machine of ours ([Change a job's route](change-a-job-route.md)).
- Buying the whole item from a supplier is done from the sales order line (see the Sales help).
  The job then comes off the plan and completes when the goods are received.
- Due back shows on the job, the order and Planning. Suggested dates for the following steps
  start no earlier.
- Outwork received shows on the job's **Cost so far**, with sundries bought for the job, as **Outwork
  and sundries** (for staff who see costs).

## Coming from the old system

The old system used a pretend work centre (`OP1`) and an unlinked sundry PO, so someone booked
the step by hand. Now the PO and the step are linked.

## Related

- [Change a job's route](change-a-job-route.md)
- [The planning board](planning-board.md)
