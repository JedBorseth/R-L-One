---
title: Plan the day
summary: Let RL One pack the day's waiting BOLs into the fewest trips, morning deliveries first, each in driving order.
screens: ["/trips"]
roles: [purchasing, manager, admin]
---

# Plan the day

RL One packs the day's deliveries onto the trucks for you, the way the reference app rl-erp
does.

## Where

Delivery and invoicing → Trucks and drivers → **Trips** → **Plan the day**. Needs `despatch.edit`.

## Steps

1. Go to the day and click **Plan the day**.
2. Under **Trucks running**, untick any truck that isn't going out. A truck out on a
   collection trip that day starts unticked ("out collecting, RT-…"); tick it to plan
   deliveries on it anyway. A delivery trip with a collection stop doesn't count as out
   collecting.
3. Read the plan: each trip's truck and its stops in order. **Not planned** lists stops left
   out and why.
4. Read **Using this plan deletes … planned trips**, when it shows: each trip that goes, with the
   driver, leaving time and notes set on it, and any BOL that comes off and waits for a trip.
5. Click **Use this plan**. RL One says "Planned … trips".

## How it plans

- It takes the day's waiting BOLs and those already on planned trips.
- The fewest trips by floor spots and weight, shared round the trucks. A trip only goes on a
  truck that can carry it, so a big load gets the big truck.
- Morning deliveries (a window ending by noon) go on each truck's first trip where they fit.
- Each trip is ordered for the shortest drive, morning stops first.
- A truck's next trip leaves when its last one is back plus the reload time.

## Good to know

- Using it **replaces the day's planned trips that hold only BOLs**. Drivers, leaving times and
  notes set on them are lost: the new trips start with each truck's usual driver.
- Trips already Out or Done stay. So do planned trips with order lines planned on them, a
  collection stop or a quick stop (the dialog lists them); their truck is planned again after it
  is back.
- "The day's trips have changed since this plan was made": someone changed a trip while you had
  the plan open. The dialog shows the new plan; read it, then use it.
- Weights marked (estimated) are worked out from the board, not from a scale
  ([the load check](trips-day-board.md)).
- Stops not on the map, or bigger than every truck, are left out.
- **Addresses with no place on the map** are counted at the top of the plan, each listed once.
  Click **Look it up** to open the address on Google Maps, copy the link from the address bar once
  the place is open, paste it in the box and **Save**: the plan is made again with it. The place
  is kept on the customer's address, so you do it once. Saving needs `sales.edit`; others can ask
  someone in Sales. A trip to places not on the map shows no times or distance.
- "Nothing to plan for this day" means no BOLs are waiting.
- Check and adjust the result by hand ([build a trip](build-a-trip.md)) before sending trips
  out.

## Related

- [Transport setup](transport-setup.md) (trucks, trip settings, the plant on the map)
