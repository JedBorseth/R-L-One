---
title: Samples
summary: Every sample request across all items, with what was asked for, when it is due, the job making it, when it was sent and the customer's reply.
screens: ["/samples"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# Samples

All sample requests in one list: which item and version, how many, who asked, when it is due,
how far making it has got, and whether the customer approved or rejected it.

## Where

Sales → **Samples**. Needs `estimating.view`. Requesting, changing, **Make sample** and recording
replies need `estimating.edit` (Sales / CSR, Order desk, Quoting, Manager, Admin).

## What it shows

Filters: **Status** (pending, approved, rejected), **Making** (to make, being made, made, sent) and
**Customer** (by name). With a **Making** filter the earliest due come first.

| Column | What it is |
| --- | --- |
| Item | The item and the version the sample is of, or the quote when it has no item yet. |
| Sample | The sample's number on that item. |
| Customer | Whose item: the account code and name. |
| Status | The customer's answer: Pending, Approved or Rejected. |
| Making | Whether it is made: **To make** (pending with no job yet), **Being made** (its job is open) **Made** (its job is complete) or **Sent** (it has gone to the customer). A dash for a sample answered without a job. |
| Job | The job making it; click to open it. |
| Progress | How many are made, and the next machine or that it is with a supplier. |
| Qty | How many. |
| Due | When it is wanted. |
| Requested, Requested by | When it was asked for, and by whom. |
| Ref | The customer's reference for the item. |
| Size, Style, Grade | From the item version. |
| Notes | What was asked for ("Two plain, one printed"). |
| Sent, Sent by | Once any sample listed has gone: when, and the courier (or who took it) with the tracking number. |
| Replied, Replied by, Reply | Once any sample listed has an answer: when, who, and their notes. |

At the end of a pending sample's row, for staff who may use them: **Make sample** (until it has a
job), **Mark sent** (once it has one, unless the job is still making it) and **Record reply**. Once
sent, a row has **Packing slip** instead of **Mark sent**. The **⋯** menu after them has **Mark
sent** for a sample made without a job, **Change** (while pending) and **Correct sending** (once
sent).

Click a heading to sort, once every sample is loaded. On a narrow screen the table leaves out some
columns; the note under it shows them again. Hold the pointer over text that is cut short to read
all of it.

**New sample request** opens the request form ([Request a sample](request-a-sample.md)).

## Good to know

- Staff who can't raise a sample's job (Production / Planning) see **Sales raises its job** on one
  still **To make**. It shows in Production once Sales, the Order desk or Quoting presses **Make
  sample**.
- The dashboard counts pending samples in three queues: **Samples to make**, **Samples to send**
  (made, not gone yet) and **Samples out** (with the customer).
- **Making** and **Status** are separate. Production looks at **Making: To make** for samples
  nobody has started; a sample can be **Made** and still **Pending**, waiting for the customer.
- A pending request from before **Make sample** existed shows as **To make** until it is answered,
  even if it was made without a job.
- Each item's page has the same list for that item on its **Samples** tab, and each customer's
  page for all of their items on its own, both with **New sample**. From a customer's page it offers
  only that customer's items.
- A reply is recorded once: approved or rejected, by whom, when, and notes.

## Coming from the old system

Replaces the Samples List (`PCKe023`).

## Related

- [Request a sample, make it, send it and record the reply](request-a-sample.md)
- [Item page](item-page.md)
