---
title: CRM tasks
summary: Follow-ups on accounts and items, most urgent first, and the unapproved items you created.
screens: ["/crm"]
roles: [sales, estimating, production, purchasing, accounts, manager, admin, readonly]
---

# CRM tasks

Your to-do list for customers: calls to return, samples to chase, quotes to follow up. Below it,
the items you created that are still waiting for approval.

## Where

Sales → **CRM tasks**. Needs `sales.view`. Adding, editing, completing and deleting tasks
needs `sales.edit` (Sales / CSR, Order desk, Quoting, Accounts, Manager, Admin).

## What it shows

**Tasks**, most urgent first:

| Column | What it is |
| --- | --- |
| Due | When it should be done. |
| Customer | The customer's name (a link); point at it for the code. |
| Item, Quote | The item or the quote the task is about, if any; click to open it. |
| Task | What kind of task it is (call, visit, sample…), by name. |
| Assigned to | Who should do it (their email). |
| Notes | What to do. |
| Rating | The chance of winning, for a task on an item. |
| Potential / yr | The item's potential yearly value. Hidden without `prices.view`. |
| Status | Open or Completed. |
| Completed, Outcome | On the Completed and All lists: when it was done and how it went. |

Filters above the list:

- **Status**: Open (the default), Completed or All.
- **Mine / Everyone** (above the filters): the list opens on your own tasks. **Everyone** shows
  the whole team's, and the tasks assigned to nobody.
- **Assigned to**: starts as you. Pick anyone on staff to see theirs; clear it to see everyone's.
- **Due on or before**: a date, to see what's due this week.

**Unapproved items** (for staff with `estimating.view`): the items the person in **Assigned to**
created (you, on **Everyone**) that are still waiting for approval, so they can chase them.
Clicking an item opens it.

## Actions

- **New task** (top right): see [Add, edit, complete or delete a CRM task](manage-a-crm-task.md).
- The speech bubble on a row opens the task's comments; the paperclip its files and history. A
  notification about a comment opens that task alone: **Show the list** goes back to the rest.
- On an open task's **…** menu: **Edit**, **Complete** and **Delete** (a quote's follow-up has
  no Delete: it closes with the quote).

## Good to know

- Tasks raised on a customer's record, as a follow-up when logging a contact, or when a quote is
  sent all land here. A follow-up raised without notes of its own carries what was written about
  the call or visit. Sending a quote raises two: "Follow up quote …" and, later, "Second
  follow-up on quote …".
- A completed task can't be changed.
- A quote's follow-ups go to the account's rep, when an admin has linked that rep to a member of
  staff, else to whoever wrote the quote. Changing an account's rep offers to move its open
  follow-ups to the new one ([Edit a customer](edit-a-customer.md)).
- **The bell tells you about your tasks**: when someone else gives you one (or sends a quote on
  your account, so its follow-up is yours), and each working morning at about 7am when your
  follow-ups fall due. Clicking it opens the quote, or this list showing your tasks. See
  [Comments, @mentions and notifications](../general/comments-and-notifications.md).
- The Sales Dashboard's **My follow-ups due** opens your open tasks that are due; its **Quote
  follow-ups** panel lists the quote ones, each opening its quote.

## Coming from the old system

Replaces My CRM (`PCKe008d`): its task table and its list of your unapproved specs.

## Related

- [Add, edit, complete or delete a CRM task](manage-a-crm-task.md)
- [Log a call, visit or email](log-customer-contact.md)
- [Comments, @mentions and notifications](../general/comments-and-notifications.md)
- [Quotes](../estimating/quotes-list.md)
