---
title: Manage delivery addresses
summary: Add, edit, make default, deactivate and reactivate the other places a customer's goods are delivered.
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
beside Deliver to), or enter the first one when you add the customer (untick **Ships to the
billing address**; see [Add a customer](add-a-customer.md)).

## Add an address

1. Press **Add address**.
2. **Name**: the site or consignee (required). A blind BOL shows only this name and address.
3. **Short name** (optional): shown instead of the name when picking an address for an order.
4. **Address** (street lines, one per row, up to 4), **City**, **Province** (two letters),
   **Postcode**, **Phone**.
5. **Location on the map** (optional): a Google Maps link or coordinates, used to plan trips.
6. **Tax code**: "The customer's tax code", or another one if goods delivered here are taxed
   differently.
7. **Delivery restrictions**: tick any of 40ft trailer, Short vehicle, Tail lift, Pallet truck,
   24h booking.
8. **Trade delivery** if it applies.
9. **Default address**: new orders and quotes for this customer go here unless changed, and
   freight is priced to it.
10. Press **Add address**.

## Change an address

Each address card has a **…** menu:

- **Edit**: the same form; press **Save**. Orders already going there keep it, and the changes
  show on their next BOL.
- **Make default**: new orders go here.
- **Deactivate**: it is no longer offered for new orders (and stops being the default). It stays
  on file, greyed, at the end of the list.
- **Reactivate**: offers it again.

## Good to know

- Addresses are numbered (#1, #2…) and never deleted.
- The card shows the address's tax code, zone, **Trade** and its restrictions as tags.
- **Prices** on an address card (for staff with `prices.view`) opens its deliver-to price lists:
  orders delivered there take their price from them first. See
  [Set prices for a delivery address](deliver-to-prices.md).
- Changing an order's delivery address later does not re-price its lines.

## Coming from OrderlineBOX

Replaces Delivery Addresses (`PCKm015`).

## Related

- [Set prices for a delivery address](deliver-to-prices.md)
- [Enter a sales order](enter-a-sales-order.md)
- [Edit a customer's details](edit-a-customer.md)
