---
title: Freight setup (rate card, delivery charges and post codes)
summary: Keep what a delivery to each zone costs, choose how freight is added to shipment invoices, and map post codes and cities to zones.
screens: ["/setup/freight"]
roles: [admin, manager, readonly]
---

# Freight setup (rate card, delivery charges and post codes)

What a delivery to each zone costs, which quotes and orders propose freight from; whether, and how,
a delivery charge goes on a shipment's invoice; and which zone each post code is in, which the
delivery schedules use.

## Where

Setup → Delivery → **Freight**. Needs `setup.view`; `setup.edit` (Manager, Admin) to change. Costs are
blank without `prices.view`.

## Freight on shipments

**How freight is worked out**:

| Method | The freight line |
| --- | --- |
| **No automatic freight** (default) | None. Staff can still type a freight line on a shipment. |
| **Delivery code price** | The price of the delivery code on the delivery address, else the account. |
| **Zone of the delivery post code** | The price of the zone the post code is in, else the address's own zone; a post code with its own price uses that. |
| **Default delivery cost per pallet** | The BOL's pallets × the pallet cost below: double wall when any item is double or triple wall. |
| **Zone rate card** | The rate card's standard rate for the zone and the BOL's pallets (below). |

**Fuel on the rate card (%)** is added to every rate on the card.

**Default delivery costs**: Single and Double wall pallet cost, Single and Double wall pallet
quantity, Pallet length (in) and width (in). **Save freight settings**.

Freight is only added for accounts that tick **Apply delivery charge** (on the customer). The
shipper sees it in the Create BOL dialog and can change or remove it. An account's **Delivery
code** is set on the customer too: **Edit**, under Delivery
([Edit a customer](../sales/edit-a-customer.md)).

## Freight rate card

What a delivery to each zone costs, in Canadian dollars. **New freight zone**, or **Edit** on a row
(needs `prices.view` too):

1. **Zone**: from Setup → Codes. Add it there first if it isn't listed.
2. **Rates are per**: **Pallet** or **Trip**.
3. **Minimum**: the least a delivery costs before fuel. Blank is none.
4. A row for each number of pallets a rate starts at (**From pallets**), with the **Standard**,
   **Heavy** and **Rush** rate. **Add row** for the next. Leave a service blank when it isn't offered.
5. **Cities** in the zone, with commas between them.
6. **Save freight zone**.

Example: from 1 pallet at 45.00, from 4 at 38.00, minimum 90.00, fuel 10%. Five pallets are
5 × 38.00 = 190.00, plus fuel 209.00. One pallet is the minimum, 99.00 with fuel.

An address is in the zone of its post code (the list below), else the zone its city is in here, else
the zone on the address or account. Freight is then proposed, never added by itself:

- on any quote, as a delivered price ([The quote editor](../estimating/quote-editor.md));
- on an order, with **Work out freight** ([Order charges](../sales/order-charges.md)).

Freight somebody types is always used instead. **Remove** takes a zone off the card; quotes already
priced keep its rates.

## Delivery post codes

Columns: Post code, Covers, Zone, Zone name, Own price, Colour. **New post code**:

1. **Post code**: "V5A" or "V5A 1A1" (a Canadian postal code or US ZIP).
2. **Every post code starting with it**: tick for a prefix; unticked covers this one only.
3. **Zone** (from Setup → Codes).
4. **Own price** and **Per** (optional; both or neither). Blank uses the zone's.
5. **Colour on the schedules** tints its rows on the delivery schedules and collection schedule.
6. **Save post code**.

**Delete** on a row takes a post code off the list, after asking. A new post code already on the
list is refused: edit the one there.

## Good to know

- An exact post code wins over a prefix, and a longer prefix over a shorter one.
- A price per kilogram, ton, tonne or litre is charged on the BOL's weight or volume converted
  from pounds and cubic feet.
- When something the method needs is missing (no pallets, no delivery code, a zone with no
  price), there is no freight and the shipment dialog says why. Pallets typed on only some lines
  show no freight there; after shipping, the lines left blank count their stock pallets.
- Delivery code and zone prices are on Setup → Codes.
- Whether freight goes on shipment invoices by itself is still the owner's decision; until then
  leave that at No automatic freight. The rate card works on quotes and orders either way.
- An order that already has a charge starting "Freight" gets no automatic freight on its shipments.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Default Delivery Costs (`PCKm019`) and Delivery Post Codes (`PCKm020`). Post codes map
to zones rather than delivery codes.

## Related

- [Change delivery or freight on a BOL](change-delivery-or-freight.md)
