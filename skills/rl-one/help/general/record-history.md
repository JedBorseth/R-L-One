---
title: A record's History
summary: See who changed a customer, item, quote, order, job, PO, BOL, invoice, goods receipt, supplier invoice, return, trip, CRM task, complaint, stock part, die, plate, supplier quote request, price increase or Setup screen, when, and each field before and after.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# A record's History

Every business record keeps a history of its changes: who, when, and what each field was before
and after.

## Where

The **History** tab on a record's page, on customers, suppliers, items, quotes, sales orders,
jobs, purchase orders, BOLs, invoices, goods received notes, supplier invoices, customer returns,
collection trips and complaints ([A record's tabs](record-tabs.md)).

Elsewhere:

- **A delivery trip, a CRM task, a return to a supplier**: the paperclip on its card or row (**Files
  and history**).
- **A stock part**: **History** at the top of its page.
- **A die or printing plate**: **History** in its Files window.
- **A supplier quote request or a price increase**: **History** at the top of its page.
- **A Setup screen** (code tables, company, tax by province, document numbers, flutes, styles, item flags, board and
  roll grades, sheet limits, quoting rates, machines, die types, transport, freight, calendar,
  users): **History** at the top lists every change made there, with what was removed. On **Board
  prices** the button is **All changes**.
- **The delivery schedule, daily tasks, price increases and accounting periods**: **History** at
  the top of the screen. **Planning** has **Crew history**, for who was put on or taken off a
  machine each week.

## Steps

1. Open the record and click **History**: who changed what, newest first.
2. Each entry says what happened ("Changed order", "Added line 3", "Removed contact"), who did it
   and when, and lists each field changed with its old and new value. "via AI MCP" after a name
   means that person had an AI such as Claude make the change ([Connect Claude](connect-claude.md)).
   Who printed, sent or approved something shows by name, and dates and times as on other screens.
   A quote's **Inputs** list only what that save changed ("Depth 14" to "Depth 15").
3. Click **Show older changes** at the bottom for more.

## Good to know

- The record's lines and other parts are in the same list: an order's lines, charges, notes and
  call-offs; a customer's contacts, delivery addresses and prices; an item's versions, quantity
  breaks and route.
- Files and comments are in it too: added, changed or deleted, by whom, with a file's name and
  note. A changed comment shows its old words, and a deleted one shows what it said. A deleted
  file can't be opened from here. Files you can't see on the record aren't listed. Files and
  comments deleted before RL One began recording them don't show.
- Changes made by the old-system data import show as made by the importer; they record that a
  row was added, without every field.
- Changes made through an AI before RL One began marking them show only the person's name. Lists
  with a log of their own, such as stock movements and an order line's amendments, say "via AI MCP"
  after the name in the same way.
- "System (no one signed in)" means the change came from outside a staff session, such as a
  customer using their order-status link.
- Without the right to see prices, costs or contact details, History shows that the field
  changed but not its values. Supplier and purchase order prices are costs. Phone numbers
  and emails inside notes read "[contact hidden]" without the right to see contact details.
- You see History only on records you can open.
- A trip's history shows each stop, order line and collection put on or taken off it. Putting the
  stops in another order shows once, with the order before and after.
- A user's preferences show on **Users and roles** to staff who manage users. Changes to
  someone's roles are on [the activity log](access-activity-log.md).
- Goods receipts, supplier invoices, returns, trips and CRM tasks began keeping history later than
  the rest, so an older one shows only what changed since. So did supplier quote requests, price
  increases, item flags, what is on a trip, the delivery board, crews and daily tasks.
- Things with their own log aren't repeated here: stock movements are on Inventory audit, user
  access changes on [the activity log](access-activity-log.md).
- "No changes recorded" on an old record means nothing has changed since RL One started keeping
  history.

## Related

- [A record's tabs](record-tabs.md)
- [Comments, @mentions and notifications](comments-and-notifications.md)
- [Files on a record](files-on-records.md)
- [Access activity log](access-activity-log.md)
