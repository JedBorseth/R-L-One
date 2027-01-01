---
title: Correct a booking
summary: Put a wrong booking right; the difference is booked as a correction and the original stays on record.
screens: ["/production/$woNo"]
roles: [production, shopfloor, manager, admin]
---

# Correct a booking

If a booking was miscounted or went to the wrong figures, correct it on the job. Operators
can't correct on the tablet: they ask the office.

## Where

On the job → **Bookings** → **Edit** on the row. Needs `production.book`.

## Steps

1. Enter what the booking **should have been**: Good, Scrap, Setup hours, Run hours, Down hours.
2. **Why**: e.g. "Miscounted".
3. Press **Save correction**.

## Good to know

- A count far beyond what the job could make, or more than 24 hours, is asked about first: **Is
  that right?** Press **Yes, save it** if it is.
- **Good** can't be left empty: enter 0 to cancel the booking.
- If somebody else corrects the same booking while you have it open, yours is refused and says
  what the booking stands at now. Close it, open it again and correct from there.
- The difference is booked as a new correction row, under the original. Edit the original, not
  the correction.
- A correction counts on the day, and under the operator, of the booking it corrects: in every
  report, in Planning's hours and in the tablet's **Booked today**. When it was made on a later
  day, the row says so: "Corrected by … on 01/02/27".
- One correction takes off as much as was booked, however much that was.
- If the correction takes the last step back below the planned quantity, a job that completed
  by itself reopens.
- To move a booking to a different job, correct this one to 0 and book the right job.

## Related

- [Book production in the office](book-production.md)
- [Bookings](bookings.md)
