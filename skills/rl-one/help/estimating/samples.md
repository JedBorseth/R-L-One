---
title: Samples
summary: Every sample request across all items, with what was asked for, when it is due and the customer's reply.
screens: ["/samples"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# Samples

All sample requests in one list: which item and version, how many, who asked, when it is due,
and whether the customer approved or rejected it.

## Where

Sales → **Samples**. Needs `estimating.view`. Requesting, changing and recording replies need
`estimating.edit` (Sales / CSR, Estimating, Manager, Admin).

## What it shows

Filters: **Status** (pending, approved, rejected) and **Customer code**.

| Column | What it is |
| --- | --- |
| Item | The item and the version the sample is of. |
| Sample | The sample's number on that item. |
| Customer, Ref | Whose item, and their reference. |
| Style, Grade, Size | From the item version. |
| Requested | When and by whom. |
| Due | When it is wanted. |
| Qty | How many. |
| Status | Pending, Approved or Rejected. |
| Reply | Who replied, when and their notes; on a pending sample, **Change** and **Record reply** (or "Awaiting reply" if you can't edit). |

**New sample request** opens the request form ([Request a sample](request-a-sample.md)).

## Good to know

- Each item's page has the same list for that item in its **Samples** panel, with **New sample**.
- A reply is recorded once: approved or rejected, by whom, when, and notes.

## Coming from OrderlineBOX

Replaces the Samples List (`PCKe023`).

## Related

- [Request a sample and record the reply](request-a-sample.md)
- [Item page](item-page.md)
