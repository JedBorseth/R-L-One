---
title: Manage delivery addresses
summary: Add, edit, make default, deactivate and reactivate the other places a customer's goods are delivered, in Canada or the US, and how the tax code is picked for goods going to another province.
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

Sales → Customers → the account → **Delivery addresses** tab. Needs `sales.edit` (Sales / CSR, Order
desk, Quoting, Accounts, Manager, Admin) to add or change. You can also add one while entering an
order (**New address** beside Deliver to), while raising a manual invoice (**New address**; see
[Raise a manual invoice](../despatch-finance/raise-a-manual-invoice.md)), or enter the first one
when you add the customer (untick **Ships to the billing address**; see [Add a
customer](add-a-customer.md)).

## Add an address

1. Press **Add address**.
2. **Name**: the site or consignee (required). A blind BOL shows this name, never the
   customer's.
3. **Short name** (optional): shown instead of the name when picking an address for an order.
4. **Address** (street lines, one per row, up to 4), **City**, **Province / state** (its
   name or two letters, like ON or WA, or pick it from the list), **Postcode** and **Country** (Canada or United States). Typing a
   province or state sets the country: a US state makes it US. See
   [Addresses in the US](#addresses-in-the-us).
5. **Contact name**, **Contact email** and **Phone** (all optional): who to ask for at this site.
   See [Who to ask for](#who-to-ask-for).
6. **Location on the map** (optional): a Google Maps link or coordinates, used to plan trips. If you
   change the address later, its old place is cleared when you save: paste the new one, or click
   **keep this place** when the address was only put right. A card without one says **Not on the map**.
7. **Tax code**: leave it at **By province**, or pick one if goods delivered here are taxed
   differently. Under the boxes it says which code goods sent here will take. See [Which tax code is used](#which-tax-code-is-used).
8. **Delivery code** and **Zone** (shown once Setup → Codes has delivery codes or zones): leave
   them at the customer's, or pick this site's own. They price freight when Setup → Freight
   works it out by delivery code or zone.
   **Driver only** (optional): a note for the driver at this site, on the trip's drop list and in
   driver mode, never on the BOL. Left empty, the customer's note is used.
9. **Usual carrier**, **Freight class** and **Bill freight to** (all optional): what a BOL that goes
   to this address by carrier starts with, such as the third party that pays the freight. Left
   empty, the customer's are used.
10. **Delivery restrictions**: tick any of 40ft trailer, Short vehicle, Tail lift, Pallet truck,
   24h booking.
11. **Trade delivery** if it applies.
12. **Always ship blind** when goods to this address must never show RL Packaging: every BOL to it
    starts [blind](../despatch-finance/blind-bol.md). The address needs a name.
13. **Notify before shipping** and **Invoice before shipping**: a BOL to this address can't ship until
    whoever ships it ticks that the customer was told, or was sent the invoice
    ([how it works](../despatch-finance/despatch-order-lines.md#notify-first-and-invoice-before-shipping)).
    They add to what the customer itself asks for.
14. **Default address**: new orders and quotes for this customer go here unless changed, and
    freight is priced to it.
15. Press **Add address**.

## Change an address

A change goes onto every BOL that hasn't gone out yet, with the new place on the map. One whose
truck has left, or that was delivered (by us or the supplier) or signed for, keeps the address it
went to, on its page, its paper and its invoice, and its page says the address has changed since. The
driver's page, **Navigate** and the trip's distance and times stay with the old address too.

Each address card has a **…** menu:

- **Edit**: the same form; press **Save**. BOLs that haven't gone out yet follow the
  change; one already out keeps where it was sent. If a supplier is delivering straight here on a PO
  already sent, a message names it: [tell them the new
  address](change-order-details.md#when-a-supplier-delivers-it).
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

## Addresses in the US

- The **Country** follows the **Province / state**: WA, NY or any other US state sets it to
  United States, and a Canadian province sets it back to Canada. With no province or state, it
  stays Canada unless you choose United States.
- A state with the wrong country is refused: "WA is a US state: the country is US".
- The full name shows under the box, because the two letters can be somewhere else: AL is Alabama,
  not Alberta. Letters that are no province or state are refused, and a Canadian postcode with a US
  state (or a ZIP code with a province) is pointed out.
- The country shows on the address's card and prints under the address on the BOL, draft BOLs
  and drop lists. Canada is never printed.
- It works the same when the address is added from order entry (**New address**). A ship-to
  entered with a new customer has no Country box: a US state there saves it as United States.
- An address added before this, in a US state but saved as Canadian, shows no country until it
  is edited: open **Edit**, where Country already reads United States, and press **Save**.
- Goods delivered to the US are taxed at the code Setup has for the United States. See [Which tax code is used](#which-tax-code-is-used).

## Which tax code is used

When an invoice is raised, each line takes the first of these that is set:

1. The **delivery address's own** tax code.
2. The **customer's** tax code, when the address is in the customer's own province, or when it is a 0%
   code and the goods stay in the customer's country (an exempt customer).
3. The **province's** tax code, from
   [Tax by province](../general/tax-by-province.md).
4. The **customer's** tax code, with a warning, when Setup has none for the province.

While the invoice is **To issue**, accounts can change the code on any line with **Edit**
([Correct a pending invoice](../despatch-finance/correct-a-pending-invoice.md)).

An address in another province shows **Taxed at …** with the code its goods will take. When Setup has
no code for the province, a **Tax warning** shows instead and names the customer's code, which will be
used:

- in the address form, as you type the province;
- on the address's card in this tab;
- on an invoice to that address while it is To issue, and in the Issue box.

It is only a warning: nothing is blocked. To clear it, edit the address and choose its **Tax code**, or
have the province's code set in Setup. If the customer's code is right for that address too, choose that code by name. The
card then shows it as a tag.

When the address's own tax code is retired in [Code tables](../general/code-tables.md), goods sent there
are still taxed at it, and a **Tax warning** says **Tax code … is retired** on its card, in its **Edit**
box, on orders going there and on an invoice to it that is To issue. Edit the address and pick a code
that is in use, or **By province**.

An invoice already raised keeps the code it was raised with. If the address or its province is then
given a different code, the invoice says its lines still use the customer's: change them with
**Edit** before issuing.

When either province is blank or is not one RL One knows, the customer's code is used with no
warning, so fill in the province on both.

## Good to know

- Addresses are numbered (#1, #2…) and never deleted.
- The card shows the address's tax code, delivery code, zone, **Trade**, **Always blind** and its restrictions as tags.
- **Prices** on an address card (for staff with `prices.view`) opens its deliver-to price lists:
  orders delivered there take their price from them first. See
  [Set prices for a delivery address](deliver-to-prices.md).
- Changing an order's delivery address later does not re-price its lines.

## Coming from the old system

Replaces Delivery Addresses (`PCKm015`). The old system has no country field on a delivery
address, only its address lines. Here the country has its own field, set from the province or
state.

## Related

- [Set prices for a delivery address](deliver-to-prices.md)
- [Enter a sales order](enter-a-sales-order.md)
- [Edit a customer's details](edit-a-customer.md)
