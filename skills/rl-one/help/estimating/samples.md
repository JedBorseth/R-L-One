---
title: Samples
summary: Every sample request across all items, with what was asked for, when it is due, the job making it and the customer's reply.
screens: ["/samples"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# Samples

All sample requests in one list: which item and version, how many, who asked, when it is due,
how far making it has got, and whether the customer approved or rejected it.

## Where

Sales → **Samples**. Needs `estimating.view`. Requesting, changing, **Make sample** and recording
replies need `estimating.edit` (Sales / CSR, Quoting, Manager, Admin).

## What it shows

Filters: **Status** (pending, approved, rejected), **Making** (to make, being made, made) and
**Customer code**. With a **Making** filter the earliest due come first.

| Column | What it is |
| --- | --- |
| Item | The item and the version the sample is of. |
| Sample | The sample's number on that item. |
| Customer | Whose item. |
| Status | The customer's answer: Pending, Approved or Rejected. |
| Making | Whether it is made: **To make** (pending with no job yet), **Being made** (its job is open) or **Made** (its job is complete). A dash for a sample answered without a job. |
| Job | The job making it; click to open it. |
| Progress | How many are made, and the next machine or that it is with a supplier. |
| Qty | How many. |
| Due | When it is wanted. |
| Requested, Requested by | When it was asked for, and by whom. |
| Ref | The customer's reference for the item. |
| Size, Style, Grade | From the item version. |
| Notes | What was asked for ("Two plain, one printed"). |
| Replied, Replied by, Reply | Once any sample listed has an answer: when, who, and their notes. |

At the end of a pending sample's row, for staff who may use them: **Make sample** (until it has a
job), **Change** and **Record reply**.

Click a heading to sort, once every sample is loaded. On a narrow screen the table leaves out some
columns; the note under it shows them again. Hold the pointer over text that is cut short to read
all of it.

**New sample request** opens the request form ([Request a sample](request-a-sample.md)).

## Good to know

- **Making** and **Status** are separate. Production looks at **Making: To make** for samples
  nobody has started; a sample can be **Made** and still **Pending**, waiting for the customer.
- A pending request from before **Make sample** existed shows as **To make** until it is answered,
  even if it was made without a job.
- Each item's page has the same list for that item in its **Samples** panel, with **New sample**.
- A reply is recorded once: approved or rejected, by whom, when, and notes.

## Coming from the old system

Replaces the Samples List (`PCKe023`).

## Related

- [Request a sample, make it and record the reply](request-a-sample.md)
- [Item page](item-page.md)
