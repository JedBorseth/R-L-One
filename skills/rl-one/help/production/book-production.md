---
title: Book production in the office
summary: Book good, scrap, hours, downtime and waste on a job's step from a PC, or book a hand-work crew.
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

1. **Operation**: the step (machine) you are booking.
2. **Operator**: who ran it. For hand work: **Crew lead** and **Crew size**.
3. **Good** (0 for time only) and **Scrap**.
4. **Waste reason** (optional): why it was scrapped.
5. **Setup hours**, **Run hours**, **Down hours** (not asked for hand work).
6. **Downtime reason** (optional).
7. **Operation complete** is already ticked. Untick it for a partial run, when the rest is run
   later.
8. **Notes** (optional), then **Book**.

## Good to know

- Board must be issued first, or the booking is refused.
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
- With 0 good (time or scrap only) the box unticks itself, as nothing was finished. Once you set
  the box yourself it stays as you set it.
- Booking the last step with **Operation complete** ticked completes the job, and Book to stock
  opens next. Unticked, the step stays open even at its planned quantity.
- "A timer is running on … for this job": the step can't be completed while a tablet is still
  timing it (any step of the job, when it is the last one). Untick the box to book part of the
  run, or stop the timer.
- Hand work (assembly, stripping, labour only) is booked by crew with no hours; its labour is
  worked out from the crew size and the step's speed.
- A step a supplier does is not booked here: receiving its purchase order books it.
- To book many jobs at once use [Batch bookings](batch-bookings.md).

## Coming from the old system

Replaces Production Bookings (`PCKt003`). The operator is now required, and booking the last
step no longer books to stock or closes the order line. **Operation complete** starts ticked.

## Related

- [Correct a booking](correct-a-booking.md)
- [Book finished goods to stock](book-to-stock.md)
- [Start a job on the tablet](floor-start-a-job.md)
