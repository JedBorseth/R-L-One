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
7. Tick **Operation complete** when all of the step is done.
8. **Notes** (optional), then **Book**.

## Good to know

- Board must be issued first, or the booking is refused.
- Every booking needs an operator. Operators come from Setup → Code tables → Operators.
- The dialog warns "The job sheet has not been printed." or "Nothing has reached this step from
  the one before it yet." It still lets you book.
- Ticking **Operation complete** on the last step completes the job. The last step also
  completes by itself once its good reaches the planned quantity. Book to stock opens next.
- Hand work (assembly, stripping, labour only) is booked by crew with no hours; its labour is
  worked out from the crew size and the step's speed.
- A step a supplier does is not booked here: receiving its purchase order books it.
- To book many jobs at once use [Batch bookings](batch-bookings.md).

## Coming from OrderlineBOX

Replaces Production Bookings (`PCKt003`). The operator is now required, and booking the last
step no longer books to stock or closes the order line.

## Related

- [Correct a booking](correct-a-booking.md)
- [Book finished goods to stock](book-to-stock.md)
- [Start a job on the tablet](floor-start-a-job.md)
