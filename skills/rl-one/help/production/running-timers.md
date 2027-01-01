---
title: Running timers in the office
summary: See the timers running on the shop floor tablets, and stop, correct or discard one somebody forgot.
screens: ["/planning", "/production/$woNo"]
roles: [production, manager, admin]
---

# Running timers in the office

Timers run on the tablets at the machines. The office sees them all, and can put one right when
somebody forgot to press Stop or pressed the wrong thing.

## Where

**Running now** under the board on Production → **Planning** (every timer), and on a job's page (that
job's timers). It shows only when something is running.

Stop and Discard need `production.book`; Correct needs `production.edit`.

## What it shows

Each timer: machine, job, customer, what it times (Setup, Run, Downtime or Paused), operator and
how long. "left running?" means it has run longer than a shift.

## Stop a forgotten timer

1. Press **Stop**.
2. Enter **Good** (0 if none), **Scrap**, and the **Waste reason** if any.
3. **Stopped at**: change it when the machine really stopped earlier than now. Under it the form
   says what will be booked: "Books 3 h 30 min". A time in the future is refused.
4. **Operation complete** is already ticked for a run. Untick it if the rest is run later. It is
   not ticked for a setup or downtime timer, or when Good is 0. Add **Notes**.
5. Press **Stop and book**. It becomes a booking on the job. If the time is far longer than
   planned, or longer than a shift, it asks first: **Is that right?** Put **Stopped at** right, or
   press **Yes, save it**. The question goes as soon as you change something.

## Correct a timer

Press **Correct**. Change **What it times**, **Downtime reason**, **Operator** or **Started at**,
then **Save**. Under **Started at** the form says what the clock will then read.

It asks before it saves a start that

- makes the clock far longer than planned, or longer than a shift;
- goes back over time another clock already counted on that machine, which would book those hours
  twice.

Press **Yes, save it** if it is right. A start more than 1,000 hours ago is refused: check the year.

## Discard a timer

Press **Discard** → **Discard**. The timer stops and nothing is booked to the job.

## Good to know

- Paused time is never booked.
- A clock that ran past midnight makes one booking for each day, each with that day's hours. The
  count goes on the day it stopped: the day in **Stopped at** here, or the day the operator
  pressed stop on the tablet.
- Hours typed in with **Book** have no start or stop, so a start put back over them is not asked
  about.
- If a run is short of the plan, the form says by how much. You can still book it complete.
- Completing the job's last step completes the job.
- A timer started on the tablet can be thrown away there for 5 minutes ("Started by mistake?").
  After that, discard it here.
- A start can be corrected only to before the timer's first pause.

## Related

- [Pause or stop the clock on the tablet](floor-pause-and-stop.md)
- [Correct a booking](correct-a-booking.md)
