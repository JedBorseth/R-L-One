---
title: Manage delivery addresses
summary: Add, edit, make default, deactivate and reactivate the other places a customer's goods are delivered, and how the tax code is picked for goods going to another province.
screens: ["/customers/$code"]
roles: [sales, manager, admin]
---

# Manage delivery addresses

A customer with more than one site, or goods shipped to a third party, has delivery addresses.
The **default** one is the customer's ship-to: new orders and quotes ship there and freight is
priced to it. With no default (or no delivery addresses at all), goods go to the billing
address. The record's **Addresses** panel shows **Bill to** and **Default ship to** side by
side; its **Delivery addresses** button opens this tab.

## Where

Sales → Customers → the account → **Delivery addresses** tab. Needs `sales.edit` (Sales / CSR,
Manager, Admin) to add or change. You can also add one while entering an order (**New address**
beside Deliver to), while raising a manual invoice (**New address**; see
[Raise a manual invoice](../despatch-finance/raise-a-manual-invoice.md)), or enter the first
one when you add the customer (untick **Ships to the billing address**; see
[Add a customer](add-a-customer.md)).

## Add an address

1. Press **Add address**.
2. **Name**: the site or consignee (required). A blind BOL shows this name, never the
   customer's.
3. **Short name** (optional): shown instead of the name when picking an address for an order.
4. **Address** (street lines, one per row, up to 4), **City**, **Province** (two letters),
   **Postcode**.
5. **Contact name**, **Contact email** and **Phone** (all optional): who to ask for at this site.
   See [Who to ask for](#who-to-ask-for).
6. **Location on the map** (optional): a Google Maps link or coordinates, used to plan trips.
7. **Tax code**: "The customer's tax code", or another one if goods delivered here are taxed
   differently. See [Which tax code is used](#which-tax-code-is-used).
8. **Delivery restrictions**: tick any of 40ft trailer, Short vehicle, Tail lift, Pallet truck,
   24h booking.
9. **Trade delivery** if it applies.
10. **Default address**: new orders and quotes for this customer go here unless changed, and
    freight is priced to it.
11. Press **Add address**.

## Change an address

Each address card has a **…** menu:

- **Edit**: the same form; press **Save**. Orders already going there keep it, and the changes
  show on their next BOL.
- **Make default**: new orders go here.
- **Deactivate**: it is no longer offered for new orders (and stops being the default). It stays
  on file, greyed, at the end of the list.
- **Reactivate**: offers it again.

## Who to ask for

Each address can have its own person, apart from the customer's [contacts](customer-contacts.md),
so every warehouse has the right one. The card shows the name, email and phone.

- The **name and phone** print under Ship to on the BOL (a blind one too) and on draft BOLs and
  trip drop lists. The driver sees "Ask for …" on the stop, and **Call** rings the phone.
- The **email** is only shown here; it never prints on a BOL.
- With no phone on the address, the driver and the drop list use the customer's own phone. With no
  contact name, nothing is shown in its place.
- A change shows on every BOL printed from then on, reprints included.

## Which tax code is used

When an invoice is raised, each line takes the first of these that is set:

1. The **delivery address's own** tax code.
2. The **customer's** tax code.

While the invoice is **To issue**, accounts can change the code on any line with **Edit**
([Correct a pending invoice](../despatch-finance/correct-a-pending-invoice.md)).

RL One does not pick a code from the province. It warns instead when an address is in another
province or country than the customer's billing address and its Tax code is still "The customer's
tax code". The **Tax warning** names the code that will be used. It shows:

- in the address form, as you type the province;
- on the address's card in this tab;
- on an invoice to that address while it is To issue, and in the Issue box.

It is only a warning: nothing is blocked or changed. To clear it, edit the address and choose its
**Tax code**. If the customer's code is right for that address too, choose that code by name. The
card then shows it as a tag.

An invoice already raised keeps the code it was raised with. If you then give the address a
different code, the invoice says its lines still use the customer's: change them with **Edit**
before issuing.

There is no warning when either province is blank or is not one RL One knows, so fill in the
province on both.

## Good to know

- Addresses are numbered (#1, #2…) and never deleted.
- The card shows the address's tax code, zone, **Trade** and its restrictions as tags.
- **Prices** on an address card (for staff with `prices.view`) opens its deliver-to price lists:
  orders delivered there take their price from them first. See
  [Set prices for a delivery address](deliver-to-prices.md).
- Changing an order's delivery address later does not re-price its lines.

## Coming from the old system

Replaces Delivery Addresses (`PCKm015`).

## Related

- [Set prices for a delivery address](deliver-to-prices.md)
- [Enter a sales order](enter-a-sales-order.md)
- [Edit a customer's details](edit-a-customer.md)
