---
title: Add, edit and complete a CRM task
summary: Raise a follow-up on an account or item, change it, and close it with an outcome and the next step.
screens: ["/crm", "/customers/$code"]
roles: [sales, manager, admin]
---

# Add, edit and complete a CRM task

A CRM task is something someone has to do for a customer by a date. Close it with what happened,
and raise the next one in the same step.

## Where

Sales → **CRM tasks** → **New task**, or the customer's record → **CRM tasks** tab → **New
task** (the customer is filled in). Needs `sales.edit` (Sales / CSR, Manager, Admin).

## Add a task

1. Press **New task**.
2. **Customer**: pick the account (already set when you start from its record).
3. **Item**: one of the account's items, or "The account, not an item".
4. **Type**: the kind of task.
5. **Due**: five days ahead unless you change it.
6. **Assigned to**: an `@rlpackaging.ca` email, yours by default. Leave blank to leave the task
   unassigned.
7. **Chance of winning** (a task on an item): Not rated, or 0% to 100%.
8. **Notes**: what to do.
9. Press **Add task**. "Task added" confirms it.

## Edit a task

On an open task's **…** menu (Task actions), choose **Edit**, change the type, due date,
assignee, chance or notes, and press **Save task**. Its customer and item stay as they are.

## Complete a task

1. On the task's **…** menu, choose **Complete**.
2. **Outcome**: what happened.
3. **Then** (a task on an item): Nothing else, **Set the item live**, **Set the item dead
   (lost)** (pick the **Lost reason**), or **Start an order for the item** (takes you to a new
   order with the item on it). The choices you see depend on what you may do.
4. To book the next step, tick **Raise a follow-up task**: its type and assignee start as this
   task's.
5. Press **Complete task**.

## Good to know

- A completed task can't be changed or reopened. Raise a new one instead.
- Logging a call on the customer's record can raise a follow-up too
  ([Log a call, visit or email](log-customer-contact.md)).
- Task types and lost reasons come from code tables (Setup → Code tables).

## Coming from the old system

Replaces CRM tasks on Customer Details (`SLPm010`) and My CRM (`PCKe008d`), including its
completion actions (set the spec live or dead, or enter an order).

## Related

- [CRM tasks](crm-tasks.md)
- [Enter a sales order](enter-a-sales-order.md)
