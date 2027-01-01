---
title: Book production in the office
summary: Book good, scrap, hours, downtime and waste on a job's step from a PC, book the last step and its stock in one go, or book a hand-work crew.
screens: ["/production/$woNo"]
roles: [production, shopfloor, manager, admin]
---

# Book production in the office

A booking records what a machine made on a step: good, scrap, and setup, run and down hours.
Tablet timers make bookings by themselves. Book by hand here when there is no tablet, for hand
work, or for time entered by hand.

## Where

On the job → **Book production**, or **Book** on a step of the route. Needs `production.book`.

## Steps

1. **Operation**: the step (machine) you are booking. If earlier steps were run together with it, pick
   the last of them and tick the others under **Run together with it**: each is booked with the same
   operator and good quantity. Scrap, hours and the roll go on the step picked here.
2. **Operator**: who ran it. For hand work: **Crew lead** and **Crew size**.
3. **Good** (0 for time only) and **Scrap**.
4. **Waste reason** (optional): why it was scrapped.
5. **Setup hours**, **Run hours**, **Down hours** (not asked for hand work).
6. **Downtime reason** (optional).
7. **Operation complete** is already ticked. Untick it for a partial run, when the rest is run
   later.
8. **Roll used** (a job with a roll planned): each roll's feet, filled in from the plan. Change
   them to the feet actually used; 0 leaves that roll unused. **Book** takes them off the roll.
   See [Pick the roll a job runs off](pick-a-jobs-roll.md).
9. **Material issue complete**: tick it when all the board for the job has been used. The job
   then shows no board still to issue ("issue complete"). Only on a job that needs board, until
   it is ticked once.
10. On the last step with **Operation complete** ticked, **Into stock** opens below (see next).
11. **Made on**: the day the work was done, today unless you change it. Typing in yesterday's
    paper this morning? Pick yesterday, and every report counts it on that day. A day in the
    future is refused, and a day more than a week before the job was raised is asked about:
    check the year.
12. **Notes** (optional), then **Book**. More than 24 setup, run or down hours is asked about
    first: **Is that right?** Put the hours right, or press **Yes, save it**.

## Booking the last step into stock

Booking the job's last step complete also puts the finished goods into stock, with the same
**Book**, as the old system's Booking screen did on **Update**:

1. **Quantity to stock**: starts at what is made and not yet in stock, this booking's good
   included. Make it **0** to book the stock later with [Book to stock](book-to-stock.md).
2. **Pallet breakdown**: a table of lines, each **No. pallets** × **Qty per pallet**, with its
   line total. It starts at full pallets of the item's pallet quantity and a part pallet (1,000
   at 300 a pallet is 3 × 300 and 1 × 100). Change a line, **Add line** or remove one; the total
   row must match the quantity to stock, or nothing is booked.
3. **The last of the job**, **Last-off checked by** and **Reason**, as in Book to stock.
4. **Warehouse** (the default one is chosen) and **Stock location**.
5. Tick **Print pallet labels** to open the labels for the pallets of the breakdown once it is
   booked.

**Book** then books the step and the stock together: if the stock can't be booked (the pallets
don't add up, a check needs a reason), neither is.

## Good to know

- Board must be issued first, or the booking is refused. A job with a roll planned is the
  exception: booking issues the roll.
- **Made on** dates the booking only: goods booked to stock with it go into stock now.
- Every booking needs an operator. Operators come from Setup → Code tables → Operators.
- When the job sheet has not been printed, the dialog warns in amber above **Book**: "Job sheet
  not printed: book anyway?". When nothing has reached the step from the one before it yet, it
  says "Nothing has reached this step from the one before it yet: book anyway?". Pressing
  **Book** still books it, with no second question. The old system refused these bookings; RL
  One warns instead, so a step can be booked out of order and a sheet that went to the floor
  without being marked printed does not hold the job up. Print the sheet (or **Mark sheet
  printed**) when you can.
- If the good booked so far is short of the plan, the form says so, for example "400 short of
  the 1,000 planned. Untick if you are running the rest later." You can still book it complete.
- **Run together with it** offers the earlier steps still to do for the same quantity. They are booked
  first, in order. If one is refused, the dialog says which and why, and neither it nor the step you
  picked is booked; press **Book** again once it is put right, and nothing is booked twice.
- Good and scrap are whole numbers.
- A count that looks wrong (the job's own number, or far more than planned) is warned about above
  **Book**. You can still book it.
- With 0 good (time or scrap only) the box unticks itself, as nothing was finished. Once you set
  the box yourself it stays as you set it.
- Booking the last step with **Operation complete** ticked completes the job and books its
  stock in the same dialog (a sample's job has no stock). Unticked, the step stays open even at
  its planned quantity.
- The operator is required, though the old system's instructions say it is not: the owner asked
  that every booking name who ran it.
- "A timer is running on … for this job": the step can't be completed while a tablet is still
  timing it (any step of the job, when it is the last one). Untick the box to book part of the
  run, or stop the timer.
- Hand work (assembly, stripping, labour only) is booked by crew with no hours; its labour is
  worked out from the crew size and the step's speed.
- A step a supplier does is not booked here: receiving its purchase order books it.
- To book many jobs at once use [Batch bookings](batch-bookings.md).

## Coming from the old system

Replaces Production Bookings (`PCKt003`) and the job's **Booking** screen. The operator is now
required, and booking the last step does not close the order line. **Operation complete** starts
ticked. The pallet breakdown, **Material issue complete**, the warehouse and stock location and
**Pallet label** are on the same dialog as on the old screen, and **Book** does what **Update**
did.

## Related

- [Correct a booking](correct-a-booking.md)
- [Book finished goods to stock](book-to-stock.md)
- [Start a job on the tablet](floor-start-a-job.md)
