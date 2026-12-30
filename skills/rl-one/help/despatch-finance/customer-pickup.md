---
title: Customer pickups
summary: Mark a pickup BOL ready, tell the customer with a message to copy, and have them sign on screen when they collect.
screens: ["/despatches/$despatchNo"]
roles: [purchasing, manager, admin, sales]
---

# Customer pickups

For a BOL whose delivery method is **Customer pickup**.

## Where

The BOL's page. Marking it needs `despatch.edit`; the message needs `contacts.view`.

## Say it is ready

1. When the goods are packed and waiting, click **Ready for pickup**.
2. **Tell … it is ready** opens with a message: the PO, the items and quantities, the pallets and
   weight, the BOL number and RL's address. Change it if you like.
3. **Copy message**, then paste it into an email or a text, or phone the contact shown.

RL One doesn't email the customer about pickups: someone has to tell them.

The customer's rep, whoever entered the order and anyone watching the BOL or the order get a
notification that it is ready. The BOL shows since when, and who marked it.
**Message for the customer** opens the message again. **Not ready after all** takes it back.

## When they collect it

Click **Record delivery** and have the customer sign on the screen
([Record a delivery from the office](record-delivery-from-the-office.md)). The signature becomes the
proof of delivery.

## Good to know

- Changing the BOL to our truck or a carrier takes the ready mark off.
- Is the method wrong? [Change delivery](change-delivery-or-freight.md).

## Coming from the old system

New: the old system keeps nothing about a pickup.

## Related

- [Record a delivery from the office](record-delivery-from-the-office.md)
- [A BOL's page](bol-page.md)
