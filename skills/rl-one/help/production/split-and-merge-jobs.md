---
title: Split a job, or merge jobs
summary: Make part of a job on another job, on its own day, or put split jobs back into one.
screens: ["/production/$woNo"]
roles: [production, manager, admin]
---

# Split a job, or merge jobs

Split a job when part of it is wanted early, or runs on another day or machine. Merge jobs to make
them in one run. Both are only for jobs nobody has started.

## Where

On the job → **More** → **Split job** or **Merge jobs**. Needs `production.edit` (Order desk,
Production / Planning, Manager, Admin). **Merge jobs** shows only when there is a job to merge with.

## Split a job

1. Press **Split job**.
2. Type the **Quantity for the new job**. The job you are on keeps the rest.
3. Set when the **New job** is **due**, if it is not the same day.
4. Press **Split job**, then print a job sheet for each job.

The new job has the same steps and notes, planned from its own due date. It is for the same order
line, and what it makes is held for that order with the first job's boxes, so shipping needs
nothing extra. Both jobs show on the order, and each job's page links to the other.

## Merge jobs

1. Press **Merge jobs**.
2. Tick the jobs to merge.
3. Press **Merge jobs**.

One job makes the whole quantity, due on the earliest of their dates, and the others are cancelled.
For an order line, the line's first job is always the one kept.

## Why can't I?

- **The job has started**: production, board, stock, rack trim or a running timer is on it.
- **Its board is on order**: receive it first. Board already in stays with the first job, so allocate
  the new job its share of it.
- **Its board has been decided, or sent for a decision**: cancel that first.
- **The job is with a supplier**: cancel its line on the purchase order first.
- Kit jobs, their component jobs and sample jobs can't be split or merged.
- Jobs for two different order lines can't be merged, even for the same item.

## Good to know

- A job sheet printed before is void: the job says **Reprint needed** until you print it again.
- While a line's job is split, change quantities on the jobs, not only on the order line, or merge
  them first.
- The line's first job can't be cancelled while others are split from it. Cancelling the order line
  takes them all with it.

- **Margin** is on the line's first job, with the costs of all its jobs. A job split from it shows
  its own **Cost so far** but no margin.

## Coming from the old system

The old system could not split or join works orders.

## Related

- [A job's page](job-page.md)
- [Edit, re-plan or cancel a job](edit-replan-cancel-a-job.md)
- [Print job sheets](print-job-sheets.md)
