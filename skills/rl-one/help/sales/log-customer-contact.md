---
title: Log a call, visit or email
summary: Record a contact with a customer in its contact log, and raise a follow-up task at the same time.
screens: ["/customers/$code"]
roles: [sales, manager, admin]
---

# Log a call, visit or email

The contact log is the account's history of who said what: calls, visits, emails and meetings.
Logging one also moves the account's **Last contact** date, and can raise the next follow-up.

## Where

Sales → Customers → the account → **Contact log** tab → **Log activity**. Needs `sales.edit` (Sales
/ CSR, Order desk, Quoting, Accounts, Manager, Admin). Everyone who can open the record can read the
log.

## Steps

1. Press **Log activity**.
2. **Date**: the day of the contact (today by default; not in the future).
3. **Outcome**: pick one from the list, or "No outcome".
4. **Spoke to**: one of the account's contacts, or "Nobody in particular".
5. **Notes**: what was discussed.
6. To book the next step, tick **Raise a follow-up task** and fill in **Follow-up type**,
   **Follow-up due** (five days ahead by default), **Follow-up assigned to** (an `@rlpackaging.ca` email; starts as yours) and
   **Follow-up notes**. Left blank, the task gets what you wrote in **Notes**.
7. Press **Log activity**. "Activity logged" (or "Activity logged and follow-up raised")
   confirms it.

## Good to know

- Sending a quote, or marking one sent, logs itself here: which quote, how it went and to whom
  (a name, never an email address).
- The log lists each entry's date, contact, outcome, notes and who logged it, newest first.
- A follow-up raised here appears on the account's **CRM tasks** tab and on the
  [CRM tasks](crm-tasks.md) screen.
- Outcomes and task types come from code tables an admin keeps (Setup → Code tables).
- Entries can't be edited or deleted once logged. Log a new one to correct the record.

## Coming from the old system

Replaces the CRM log on Customer Details (`SLPm010`); Customer Activity (`PCKp032`) reports on
the same history.

## Related

- [Add, edit, complete or delete a CRM task](manage-a-crm-task.md)
- [Add and edit contacts](customer-contacts.md)
