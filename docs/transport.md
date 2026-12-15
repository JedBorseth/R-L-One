# Transport

RL One plans RL Packaging's deliveries: how each customer's goods go, the trucks and drivers,
trips with ordered stops, and the driver's phone screen. OrderlineBOX has a transport module,
but RL Packaging has it switched off. On 2026-12-15 the owner decided to build transport in
RL One, following the reference app **rl-erp**, which was written with the owner
([orderline-departures.md](orderline-departures.md), "Transport follows the reference app").
RL One takes rl-erp's behaviour and decisions, not its data.

It is built in four stages, each its own pull request:

1. **Delivery terms** on the customer and the despatch. Done.
2. **Trucks and drivers** as setup records. Done.
3. **Trips** with ordered stops built from despatches, a load check, Google Maps links, then
   the load planner. Done.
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

## Trucks, drivers and trip settings

Setup > Transport (`/setup/transport`, `setup.view` to see, `setup.edit` to change) keeps:

- **Trucks**: a code, a name, **floor spots** (pallets on the floor; a 48×96 sheet pallet
  takes two), the **maximum weight** in lb, the **usual driver** and notes. New trips on a
  truck start with its usual driver (the owner asked for this after walking a delivery end
  to end in rl-erp). OrderlineBOX's vehicle also has a registration, height, gross weight,
  tail lift and rear loading; RL One leaves them out until trips are checked against
  delivery restrictions.
- **Drivers**: a code, a name, a mobile and the **work email** they sign in with, so driver
  mode can show them their own trips. An email belongs to one driver.
- **Trip settings**: where the plant is, when the first trip leaves (07:30), average speed
  (50 km/h), road factor (1.3: road km per straight-line km), minutes at each stop (20) and
  minutes to reload between trips (20). The defaults are rl-erp's.

Trucks and drivers are retired, not deleted. A driver who is the usual driver of an active
truck can't be retired until the truck has another. Anyone signed in can read the lists,
because trips need them.

**Locations.** The account's own address and each delivery address can be put on the map by
pasting a Google Maps link (the pin in a place link wins over the map's centre) or typing
"lat, lng". RL One calls no map service: there is no API key, and distances are straight
lines times the road factor, labelled "estimated". `packages/domain/src/Geo.ts` parses
locations and builds Google Maps directions links: one stop, or a whole trip split into legs
of at most nine waypoints.

## Trips

Despatch and invoicing > Trips (`/trips`) shows one day at a time: the day's trips, and the
despatches of that date going on our own truck that are on none ("Waiting for a trip").
Anyone with `despatch.view` sees it; `despatch.edit` builds trips.

- **A trip** is numbered RT-101 on and has a truck, a driver (the truck's usual one unless
  changed), when it leaves (the trip settings' first departure unless set) and notes. Its
  stops are despatches, in driving order. A despatch is on one trip at most; a cancelled
  despatch, or one moved to a carrier or pickup while its trip is planned, comes off it.
- **The load check** adds up the stops' floor spots and gross weight against the truck's,
  and shows the trip red when it is over. A stop takes one floor spot per pallet on the
  despatch (at least one); the count can be set by hand on the trip, for a 48×96 sheet pallet
  that takes two. A despatch with no gross weight counts as none, and the trip says how many
  stops have no weight.
- **Estimates.** With the plant on the map, each stop gets an estimated arrival from the trip
  settings, the trip its return time and kilometres, and a stop that will miss its delivery
  window shows how late. A stop whose ship-to is not on the map is off the clock.
- **Google Maps.** The trip opens in Google Maps from the plant through its stops and back,
  in legs of at most nine waypoints. A stop not on the map goes by its address.
- **Status.** Planned: its truck, driver and stops can change. Out (`dispatched`): the truck
  has left and the trip is locked; it goes back to planned to change it. Done: back at the
  plant. A trip with no stops can't leave, and only a planned trip can be deleted.
- **Call ahead.** A stop whose despatch says to call ahead has a tick for when the customer
  was rung.

**Plan the day** packs the day's waiting despatches and those on planned trips into the
fewest trips, the way rl-erp's planner does (`packages/domain/src/TripPlanner.ts`):

1. Stops not on the map, or bigger than every truck, are left out and listed.
2. Many packings are tried: biggest first, and every rotation of the stops by their bearing
   from the plant, packed one trip after another and first-fit. Trip *k* goes on truck *k*
   modulo the trucks running, within its floor spots and weight.
3. Of the packings with the fewest trips, the one with the fewest morning stops (a window
   ending by noon) beyond the first round of trips wins, then the least time on the road
   (lateness counting 40 times over) for a day of up to 18 stops, or the least distance for
   a bigger one. Morning stops left on later trips are swapped into the first ones where
   they fit.
4. Each trip's stops are ordered by nearest neighbour from the plant, morning stops first,
   then improved by reversing runs of stops (2-opt) and moving single stops, against the
   clock.
5. A truck's next trip leaves when its last one is back plus the reload time; a truck already
   out that day starts when that trip is back.

The dialog shows the plan first, and which trucks run (all active ones unless some are left
out). Using it replaces the day's planned trips; trips already out or done stay.

Code: `packages/domain/src/Trip.ts` (contract), `TripPlanner.ts` (clock and planner),
`apps/server/src/transport/TripService.ts`, `apps/web/src/routes/_staff/trips/index.tsx`.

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
