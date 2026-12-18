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
| Customer, Ref | Whose item, and their reference. |
| Style, Grade, Size | From the item version. |
| Requested | When and by whom. |
| Due | When it is wanted. |
| Qty | How many. |
| Status / making | The customer's answer (Pending, Approved or Rejected) over whether it is made: **To make** (pending with no job yet, with **Make sample** if you may), **Being made** (its job is open) or **Made** (its job is complete), with the job's number, how many are made and the next machine. The making part is blank for a sample answered without a job. |
| Reply | Who replied, when and their notes; on a pending sample, **Change** and **Record reply** (or "Awaiting reply" if you can't edit). |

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
