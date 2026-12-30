---
title: Freight setup (delivery charges and post codes)
summary: Choose how freight is added to shipment invoices, keep the default pallet delivery costs, and map post codes to zones.
screens: ["/setup/freight"]
roles: [admin, manager, readonly]
---

# Freight setup (delivery charges and post codes)

Whether, and how, a delivery charge goes on a shipment's invoice; plus which zone each post
code is in, which the delivery schedules use.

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

**Default delivery costs**: Single and Double wall pallet cost, Single and Double wall pallet
quantity, Pallet length (in) and width (in). **Save freight settings**.

Freight is only added for accounts that tick **Apply delivery charge** (on the customer). The
shipper sees it in the Create BOL dialog and can change or remove it. An account's **Delivery
code** is set on the customer too: **Edit**, under Delivery
([Edit a customer](../sales/edit-a-customer.md)).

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
- How RL Packaging charges freight is still the owner's decision; until then leave it at No
  automatic freight.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Default Delivery Costs (`PCKm019`) and Delivery Post Codes (`PCKm020`). Post codes map
to zones rather than delivery codes.

## Related

- [Change delivery or freight on a BOL](change-delivery-or-freight.md)
