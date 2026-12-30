---
title: Customer pickups
summary: Mark a pickup BOL ready, email the customer or copy a message to them, and have them sign on screen when they collect.
screens: ["/despatches/$despatchNo"]
roles: [purchasing, manager, admin, sales]
---

# Customer pickups

For a BOL whose delivery method is **Customer pickup**.

## Where

The BOL's page. Marking it needs `despatch.edit`; the message needs `contacts.view`, and
emailing it `despatch.edit` or `orders.edit`.

## Say it is ready

1. When the goods are packed and waiting, click **Ready for pickup**.
2. **Tell … it is ready** opens with a message: the PO, the items and quantities, the pallets and
   weight, the BOL number and RL's address. Change it if you like.
3. Check **To**: the customer's contact marked for **Ready for pickup**
   ([contacts](../sales/customer-contacts.md)), else the delivery address's contact, whoever placed
   the order, the item's contact or the account's own email.
4. Click **Send email**. It goes from orders@rlpackaging.ca; you get a copy, and replies come to
   you. Or click **Copy message** and paste it into a text, or phone the contact shown.

Marking it ready emails nobody: someone has to press **Send email**. The BOL then shows who it went
to, when and by whom.

The customer's rep, whoever entered the order and anyone watching the BOL or the order get a
notification that it is ready. The BOL shows since when, and who marked it.
**Message for the customer** opens the message again. **Not ready after all** takes it back.

## When they collect it

Click **Record delivery** and have the customer sign on the screen
([Record a delivery from the office](record-delivery-from-the-office.md)). The signature becomes the
proof of delivery.

## See what is still waiting

**Pickups waiting** on the dashboard, or **BOLs** with **Customer pickup: Ready, not collected**,
lists every pickup marked ready that nobody has collected. **Waiting** says for how long ("Today",
"3 days"), so you know whom to call. A pickup leaves the list when its delivery is recorded or a
proof of delivery is uploaded.

## Good to know

- Changing the BOL to our truck or a carrier takes the ready mark off.
- Is the method wrong? [Change delivery](change-delivery-or-freight.md).

## Coming from the old system

New: the old system keeps nothing about a pickup.

## Related

- [Record a delivery from the office](record-delivery-from-the-office.md)
- [A BOL's page](bol-page.md)
