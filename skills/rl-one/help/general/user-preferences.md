---
title: User preferences
summary: Set a user's default stock location, sales rep, whether they are told of customer requests, rows to load at a time, print immediately and access hours.
screens: ["/setup/users"]
roles: [admin]
---

# User preferences

"Where their screens start from, whose customers are theirs, and when they may use RL One."

## Where

Setup → Company and access → **Users and roles** → Users tab → **Preferences** on the person's row. Admins only.

## Steps

1. Set what they need:
   - **Default stock location**: where booking to stock and stock adjustments start.
   - **Sales rep**: which rep this person is. Sales orders and the Sales dashboard's **My orders
     this week** then open on the orders of customers with this rep, and those customers are **My
     customers** on the other lists ([Follow orders to delivery](../sales/follow-orders.md)). The follow-ups of
     quotes sent to those customers are theirs too. Leave
     it at **None** for staff who aren't reps. Two people can share a rep.
   - **Tell them of customer requests and delivery problems**: tick it for whoever answers customers
     but doesn't hold the Order desk or Sales role, or is linked to a rep. It only adds
     notifications: it gives no access, and is not the Order desk role. They are told of every [customer request](../sales/customer-requests.md) they may answer, and of delivery
     problems nobody else is told of. Sales staff who aren't linked to a rep are told already.
   - **Rows to load at a time**: how many rows a list shows at first, and adds each time they
     scroll near its end (10, 25, 50, 100, or "Standard (50)"). The longest lists (orders,
     customers, items) always load 100.
   - **Print immediately**: "Open the print dialog as soon as a document is ready."
   - **Restricted access hours**: see [Access hours](access-hours.md).
2. Click **Save preferences**.

## Good to know

- Choose **None** for no default.
- The locations and reps come from [Code tables](code-tables.md) (a customer's rep is set on
  the customer). A default that's later retired is ignored.
- Without a default stock location, the default cost centre's location is used.
- Staff can't change these themselves; they see what they do on
  [Your preferences](your-preferences.md).
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](record-history.md)).

## Coming from the old system

The same settings were on the old system's Users screen (`UTLm001`): default stock location,
max search results, "view prints immediately" and restricted access hours. Its sales coordinator
setting isn't in RL One: an account has a rep only. Linking a person to a rep is new.

## Related

- [Access hours](access-hours.md)
- [Your preferences](your-preferences.md)
