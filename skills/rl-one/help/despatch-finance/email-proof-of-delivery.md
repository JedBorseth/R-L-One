---
title: Email proof of delivery to the customer
summary: Which customers are emailed the signed proof when our driver delivers, who it goes to, and how to send one by hand from the BOL.
screens: ["/despatches/$despatchNo", "/customers/$code"]
roles: [purchasing, manager, admin, sales]
---

# Email proof of delivery to the customer

When our driver confirms a delivery in driver mode, RL One can email the customer a signed
proof of delivery from orders@rlpackaging.ca.

## Switch a customer on

Sales → Customers → the account → **Edit** → **Delivery** → tick **Email proof of delivery** →
**Save**. Needs `sales.edit`. It is off for every customer until someone ticks it; only customers
switched on are ever emailed one. The record's **Details** tab shows "Proof of delivery:
Emailed when our driver delivers".

## What happens by itself

- When our driver confirms an **All good** delivery, RL One emails the customer straight after
  the driver's phone has its answer. A mail that doesn't go out never holds up or undoes the
  delivery.
- A delivery the phone sends again (after no signal) is emailed only once.
- A **Short**, **Damaged** or **Refused** delivery is **not** emailed by itself. Speak to the
  customer first, then send it from the BOL (below).
- Only our own trucks: a carrier's signed BOL uploaded as a scan is never emailed.
- Shipping staff recording a delivery for a driver ([cover for a driver](cover-for-a-driver.md))
  count as the driver.

## Who it goes to

1. The delivery address's contact email ([Delivery addresses](../sales/delivery-addresses.md)).
2. If that has none, who placed the order (**Ordered by** on the order).
3. If they have none, the contact on the item ordered.
4. If nobody has one, nothing is sent and the BOL says "Proof of delivery not emailed: no
   email address".

## What the customer gets

- Subject "Delivered: your PO … (BOL …)", or "Delivered: BOL …" when there is no PO.
- When it was delivered (date and time), who received it, the lines and quantities, and a
  closing from RL Packaging.
- Attached: a copy with the BOL number, PO, ship-to, the goods and quantities (what was short, if
  any), when, who received it and the **signature only**. A [blind load](blind-bol.md)'s says packing
  slip and names neither RL Packaging nor our item numbers.
  Never the driver's photo, the location, the note, prices or staff names.

## Send it from the BOL

Needs `despatch.edit`.

1. Open the BOL's page. Under **Proof of delivery**, **Emailed to the customer** lists every
   email and attempt, and says where it goes.
2. Click **Email proof of delivery**. A message that went out says "Proof of delivery emailed
   to …"; one that didn't says why.

Use it for a short, damaged or refused delivery once you've spoken to the customer, or to send
an all-good one again.

An email you send copies you, and replies come to you. One RL One sends by itself copies nobody,
and replies go to orders@rlpackaging.ca.

## Good to know

- The button shows only for a delivery our driver confirmed in driver mode, on a customer
  switched on. A delivery signed on a phone with an older version of RL One has no customer's
  copy and can't be emailed.
- Each entry says **Automatic** or **Sent by hand**, when, and by whom.
- "Not sent: email isn't set up here" means this copy of RL One (a test site) sends no email.
  The test site emails only @rlpackaging.ca addresses.
- Without `contacts.view` the email addresses are hidden.

## Coming from the old system

The old system keeps no proof of delivery and sends nothing to the customer; the signed BOL
stays on paper.

## Related

- [Proof of delivery](proof-of-delivery.md)
- [Record a delivery](record-a-delivery.md)
- [A BOL's page](bol-page.md)
- [Edit a customer's details](../sales/edit-a-customer.md)
