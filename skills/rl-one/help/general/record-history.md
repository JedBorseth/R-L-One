---
title: A record's History
summary: See who changed a customer, item, quote, order, job, PO, BOL, invoice or complaint, when, and each field before and after.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# A record's History

Every business record keeps a history of its changes: who, when, and what each field was before
and after.

## Where

The **History** tab on a record's page, on customers, suppliers, items, quotes, sales orders,
jobs, purchase orders, BOLs, invoices and complaints ([A record's tabs](record-tabs.md)).

## Steps

1. Open the record and click **History**: who changed what, newest first.
2. Each entry says what happened ("Changed order", "Added line 3", "Removed contact"), who did it
   and when, and lists each field changed with its old and new value.
3. Click **Show older changes** at the bottom for more.

## Good to know

- The record's lines and other parts are in the same list: an order's lines, charges, notes and
  call-offs; a customer's contacts, delivery addresses and prices; an item's versions, quantity
  breaks and route.
- Changes made by the old-system data import show as made by the importer; they record that a
  row was added, without every field.
- "System (no one signed in)" means the change came from outside a staff session, such as a
  customer using their order-status link.
- Without the right to see prices, costs or contact details, History shows that the field
  changed but not its values. Supplier and purchase order prices are costs. Phone numbers
  and emails inside notes read "[contact hidden]" without the right to see contact details.
- You see History only on records you can open.
- Things with their own log aren't repeated here: stock movements are on Inventory audit, user
  access changes on [the activity log](access-activity-log.md).
- "No changes recorded" on an old record means nothing has changed since RL One started keeping
  history.

## Related

- [A record's tabs](record-tabs.md)
- [Comments, @mentions and notifications](comments-and-notifications.md)
- [Files on a record](files-on-records.md)
- [Access activity log](access-activity-log.md)
