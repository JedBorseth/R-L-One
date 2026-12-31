---
title: Edit, re-plan or cancel a job
summary: Change a job's quantity, due date and notes, plan its remaining steps again from its due date or a start day, or cancel a job nobody has started.
screens: ["/production/$woNo"]
roles: [production, manager, admin]
words: [change a job, move a job]
---

# Edit, re-plan or cancel a job

## Where

On the job → **More** → **Edit job**, **Re-plan dates** or **Cancel job**. Needs `production.edit`
(Order desk, Production / Planning, Manager, Admin).

## Edit a job

1. Press **Edit job**.
2. Change **Quantity** (steps not yet complete plan for this many), **Due**, **Special
   requirements** or **Job notes**.
3. Press **Save**.

**Due** here moves the job only. To give the customer a new date, use **More** → **New due date**
([on the job's page](job-page.md#give-the-job-a-new-due-date)).

Special requirements show in a yellow box on the job and on the tablet.

If somebody else changes the job while you have it open, what they changed comes into the form.
Where you both changed the same thing, such as the notes, RL One shows theirs beside yours: **Keep
what I typed** or **Use theirs**.

## Re-plan dates

1. Press **Re-plan dates**.
2. **Back from the due date** plans the steps as a new job's are: the last one ends the planning
   buffer before the due date, and none goes before today. Use it when the order's date moved.
   **Forward from a start day** puts the first step on **Start on** and each later one on its
   machine's next working day after the one before.
3. The box below lists each step that moves, from which day to which, and says in red when the job
   would finish after it is due.
4. Press **Re-plan**. **Undo** in the message puts every step back.

A step with a locked date stays.

Offered while the job is open or running with in-house steps still to do. To plan step by step,
use the [planning board](plan-the-week.md).

## Cancel a job

Offered only while nothing was done on the job: no bookings, no board issued, no stock received.

1. Press **Cancel job**. It comes off Production and the planning board and can't be reopened.
2. Board held for it goes back to free stock.
3. If board is on order for it, choose **Cancel job and board** (cancels board lines nothing came
   in on; needs purchasing permission) or **Cancel job, keep board** (it comes in as free
   stock). **Keep job** backs out.

## Good to know

- A job whose whole item is bought from a supplier can't be re-planned.
- A job with a supplier on it is refused for cancelling.
- To cancel the order line too, cancel it on the sales order (see the Sales help).

## Coming from the old system

Re-plan dates replaces reschedule on Job Status (`PCKt024`). The old system hid works order
cancel.

## Related

- [Complete, close out or reopen a job](complete-a-job.md)
- [Change a job's route](change-a-job-route.md)
