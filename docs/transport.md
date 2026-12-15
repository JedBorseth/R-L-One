# Transport

RL One plans RL Packaging's deliveries: how each customer's goods go, the trucks and drivers,
trips with ordered stops, and the driver's phone screen. OrderlineBOX has a transport module,
but RL Packaging has it switched off. On 2026-12-15 the owner decided to build transport in
RL One, following the reference app **rl-erp**, which was written with the owner
([orderline-departures.md](orderline-departures.md), "Transport follows the reference app").
RL One takes rl-erp's behaviour and decisions, not its data.

It is built in four stages, each its own pull request:

1. **Delivery terms** on the customer and the despatch. Done.
2. **Trucks and drivers** as setup records.
3. **Trips** with ordered stops built from despatches, a load check, Google Maps links, then
   the load planner.
4. **Driver mode** on a phone: stops, signature, receiver, exception and photo, offline.

## Delivery terms

Each customer has delivery terms, set on its Edit sheet (Delivery):

| Field | Values | Default |
| --- | --- | --- |
| Delivery method | our truck, carrier, customer pickup | our truck |
| Delivery window | any time, morning (before noon), afternoon (noon to 5 pm), or set times such as 07:00–11:30 | any time |
| Freight terms | prepaid, collect, third party | prepaid |
| Call ahead | yes or no, with a note (who to call and when; may hold a phone number) | no |

Our truck is the default because most deliveries go on it: the owner put it at about 60% own
truck, 30% carrier and 10% customer pickup.

A new despatch copies the customer's terms. The despatch dialog shows them and can change
them for that despatch, and **Change delivery** on the despatch note changes them later
(`setDespatchDelivery`, `despatch.edit`). The customer's own terms don't change. The haulier
field is the carrier's name. The despatch note prints the method, the carrier, the freight
terms, the window when it is not "any time", and the call-ahead note. The despatch list
filters by method (`listDespatches` `deliveryMethod`), which trips use.

Despatches made before delivery terms existed read their method from the haulier text: one
mentioning pickup or collect is a customer pickup, any other name is a carrier, and an empty
haulier (or one naming RL Packaging) is our truck.

Code: `packages/domain/src/Delivery.ts` (schemas, labels, `deliveryWindowRange`, which the trip
planner uses), `apps/web/src/components/delivery/delivery-terms.tsx` (the editor).

## Decisions still open

These go to the owner. RL One uses the default shown until they answer.

- **Driver sign-in.** Does each driver have their own @rlpackaging.ca Microsoft account and
  phone, or is there one shared phone per truck? Default: each driver signs in themselves, the
  way operators do on the shop floor ([auth.md](auth.md)).
- **When trips are built.** RL One makes the despatch (stock off, invoice raised) when goods
  are loaded, so a trip is built from despatches already made. rl-erp plans packing slips
  before they ship.
- **Floor spots.** RL One has no pallet footprint, so each pallet counts as one floor spot,
  and a stop's count can be changed by hand (a 48×96 sheet pallet takes two).
- **Emailing the signed bill of lading.** rl-erp planned to email it to the customer but never
  sent it. Default: RL One keeps it on the despatch only.
