---
title: Transport setup (trucks, drivers, trip settings)
summary: Keep the trucks with their capacity and restrictions, the drivers and their sign-in emails, and how trips are timed.
screens: ["/setup/transport"]
roles: [admin, manager, purchasing, readonly]
---

# Transport setup (trucks, drivers, trip settings)

What the trip screens plan with: the trucks, the drivers and how long things take.

## Where

Setup → Delivery → **Transport**. Needs `setup.view` to look; `setup.edit` (Manager, Admin) to change.
**Include retired** shows retired trucks and drivers too.

## Trucks

Columns: Code, Name, Registration, Type, Pallets, Max weight (lb), Restrictions met, Usual
driver and Status.

**New truck** (or click one to edit):

- **Code** (fixed once saved) and **Name** ("24 ft straight truck").
- **Floor spots**: pallets on the floor. A 48×96 sheet pallet takes two.
- **Maximum weight (lb)**: the load the trip's weight check uses.
- **Registration**, **Vehicle type**, **Vehicle height (ft)**, **Maximum gross weight (lb)**.
- **Pallet configuration**: the standard pallet's **Length (in)**, **Width (in)**, **Height
  (in)** and how many **Stacked high**. The truck takes floor spots × stacked high pallets.
- **Delivery restrictions it meets**: **Tail lift**, **Short vehicle**, **Rear loading**. A trip
  warns when a site needs a tail lift or short vehicle and the truck isn't one.
- **Usual driver**: new trips on this truck start with this driver.
- **Notes**. **Save**.

## Drivers

Columns: Code, Name, Mobile, Signs in as, Status. **New driver**: Code, Name, Mobile and **Work
email** (see [set up a driver](set-up-a-driver.md)).

## Retiring

**Retire** asks first, then takes a truck or driver out of use (it isn't deleted); **Reinstate** brings
it back. Trips already planned keep it.
A driver who is the usual driver of an active truck can't be retired until the truck has
another.

## Trip settings

- **The plant on the map**: paste a Google Maps link or type "lat, lng". Without it there are
  no ETAs and Plan the day can't run.
- **First trip leaves** (07:30), **Trucks back by** (17:00: a trip past it is warned of, and Plan the
  day keeps inside it where it can), **Minutes at each stop** (20), **Minutes to reload** (20),
  **Average speed (km/h)** (50), **Road factor** (1.3: road km per straight-line km).
- **Save trip settings**.

## Good to know

- A new truck or driver needs a code nobody has: one in use is refused, never replaced.
- Two people can edit the same truck or driver: each save changes only the fields that person
  changed.
- Drive times are estimates from straight-line distance; Google Maps gives the driver the real
  route. RL One calls no map service.
- Customers and delivery addresses are put on the map on the customer's record the same way.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Maintain Drivers (`PCKm025`) and Maintain Vehicles (`PCKm026`).

## Related

- [Set up a driver](set-up-a-driver.md)
- [Plan the day](plan-the-day.md)
