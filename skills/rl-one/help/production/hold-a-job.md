---
title: Put a job on hold
summary: Stop a job being started on the tablets, with a reason everyone sees, and release it again.
screens: ["/production/$woNo", "/planning"]
roles: [production, manager, admin]
---

# Put a job on hold

Hold a job that must not run yet: the customer is changing it, the wrong board came in, or a
question is waiting for an answer. Nobody can start it on the tablets until it is released.

## Where

On the job → **More** → **Put job on hold**, or on a planning card's menu → **Put job on hold…**.
Needs `production.edit` (Order desk, Production / Planning, Manager, Admin). Only an open or running
job can be held.

## Steps

1. Press **Put job on hold**.
2. Type the **Reason**. The tablets show it, so write it for the operator.
3. Press **Put on hold**.

To change the reason: **More** → **Change hold reason** → **Save reason**.

To release it: **Release job**, in the red note on the job's page or on the planning card's menu.

## What a hold does

- The job's page, its planning cards and the machine's tablet say **On hold** and why. The job's page also says who held it and when.
- The tablet says **Can't start this job** and gives the reason. Setup, run and resuming are
  refused; downtime can still be timed.
- A timer already running when the job is held carries on until it is stopped, and its count can be booked.
- The job keeps its days in the plan, and its hours still count. Tick **Ready to run only** on
  Planning to leave held jobs off the board.
- The office can still book production on it by hand.

## Good to know

- Completing the job ends the hold; reopening it does not bring the hold back.
- Holding, changing and releasing are in the job's history.
- To stop a delivery rather than a job, use the **Hold** lane on the
  [delivery board](../despatch-finance/delivery-board.md).

## Coming from the old system

The old system had no hold on a job.

## Related

- [The planning board](planning-board.md)
- [A job's page](job-page.md)
- [Start a job on the tablet](floor-start-a-job.md)
