---
title: User preferences
summary: Set a user's default stock location, sales coordinator, rows to load at a time, print immediately and access hours.
screens: ["/setup/users"]
roles: [admin]
---

# User preferences

"Where their screens start from, and when they may use RL One."

## Where

Setup → **Users and roles** → Users tab → **Preferences** on the person's row. Admins only.

## Steps

1. Set what they need:
   - **Default stock location**: where booking to stock and stock adjustments start.
   - **Sales coordinator**: a new customer they create starts with this coordinator.
   - **Rows to load at a time**: how many rows a list shows at first, and adds each time they
     scroll near its end (10, 25, 50, 100, or "Standard (50)"). The longest lists (orders,
     customers, items) always load 100.
   - **Print immediately**: "Open the print dialog as soon as a document is ready."
   - **Restricted access hours**: see [Access hours](access-hours.md).
2. Click **Save preferences**.

## Good to know

- Choose **None** for no default.
- The locations and coordinators come from [Code tables](code-tables.md). A default that's later
  retired is ignored.
- Without a default stock location, the default cost centre's location is used.
- Staff can't change these themselves; they see what they do on
  [Your preferences](your-preferences.md).

## Coming from OrderlineBOX

The same settings were on OrderlineBOX's Users screen (`UTLm001`): default stock location, sales
coordinator, max search results, "view prints immediately" and restricted access hours.

## Related

- [Access hours](access-hours.md)
- [Your preferences](your-preferences.md)
