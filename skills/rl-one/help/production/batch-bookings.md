---
title: Batch bookings
summary: Book good, scrap and hours on many jobs and machines at once from one screen.
screens: ["/bookings/batch"]
roles: [production, shopfloor, manager, admin]
---

# Batch bookings

Book a whole shift's figures from the floor sheets in one go: many jobs, many machines.

## Where

Production → **Bookings**, then the **Batch bookings** button. Needs `production.book`.

## Steps

1. Under **Add lines**:
   - Type a **Machine** and **Planned through** day, press **Add its jobs**; and/or
   - type or scan a **Job no.** and press **Add job** or Enter. You can scan one sheet after another:
     each is added in turn, wherever the cursor is, also while a batch is being booked.
2. Pick the batch's **Operator** (who ran it) and **Made on**: the day the work was done. It is
   today unless you change it. For yesterday's sheets, pick yesterday: every report counts the
   lines on that day. A day in the future is refused, and a day more than a week before a line's
   job was raised is asked about.
3. On each line type **Good**, **Scrap**, **Setup h**, **Run h**, **Down h**. Change the line's
   **Operator** if someone else ran it. **Complete** ticks itself when
   you enter a good quantity: untick it for a partial run.
4. Press **Book 5 lines** (it counts the lines with figures). A line with more than 24 setup, run
   or down hours is asked about first: **Is that right?** Put it right, or press **Yes, save it**.

## Good to know

- Lines with no figures are not booked.
- Enter goes on to the next box, and Ctrl+Enter books the lines. While they are being booked the
  boxes take no typing.
- Good and scrap are whole numbers ("1,000" is fine). A box that can't be read is marked.
- A count that looks wrong (the job's own number, or far more than planned) is warned about on its
  line. It can still be booked.
- If the connection drops while booking, press **Book** again: a line that did go through is not
  booked twice.
- Leaving the page with lines filled in asks first.
- Each line is booked on its own, with the same rules as one booking. A refused line stays on
  the screen with the reason; the rest are booked.
- Board must be issued to each job first.
- **Add its jobs** adds every outstanding job on the machine, including jobs whose job sheet has
  not been printed and steps nothing has reached yet. Those lines say so in amber ("Job sheet not
  printed: book anyway?", "Nothing has reached this step from the one before it yet: book
  anyway?"), and a note above the lines says some are warned. They are booked with the rest when
  you press **Book**.
- A line with hours or scrap but no good is not ticked **Complete**. Once you set the box yourself
  it stays as you set it.
- If a ticked line is short of the plan, it says by how much. You can still book it.
- Completing a job's last step completes the job.
- Remove a line with its remove button.

## Coming from the old system

Replaces Batch Production Bookings (`PCKt033`).

## Related

- [Bookings](bookings.md)
- [Book production in the office](book-production.md)
