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
3. **Stopped at**: change it when the machine really stopped earlier than now.
4. **Operation complete** is already ticked for a run. Untick it if the rest is run later. It is
   not ticked for a setup or downtime timer, or when Good is 0. Add **Notes**.
5. Press **Stop and book**. It becomes a booking on the job.

## Correct a timer

Press **Correct**. Change **What it times**, **Downtime reason**, **Operator** or **Started at**,
then **Save**.

## Discard a timer

Press **Discard** → **Discard**. The timer stops and nothing is booked to the job.

## Good to know

- Paused time is never booked.
- If a run is short of the plan, the form says by how much. You can still book it complete.
- Completing the job's last step completes the job.
- A timer started on the tablet can be thrown away there for 5 minutes ("Started by mistake?").
  After that, discard it here.
- A start can be corrected only to before the timer's first pause.

## Related

- [Pause or stop the clock on the tablet](floor-pause-and-stop.md)
- [Correct a booking](correct-a-booking.md)
