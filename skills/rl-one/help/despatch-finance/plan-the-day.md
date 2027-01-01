---
title: Plan the day
summary: Let RL One pack the day's waiting BOLs into the fewest trips, on trucks that suit each site and back by the end of the day, and see what it could not meet.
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
   Each shows its room, weight and tail lift: "24 pallet spaces (12 on the floor, 2 high)" stacks
   its pallets two high. Editing a trip shows the same.
3. Change **First trucks leave** or **Trucks back by** if today is different. They hold for this
   plan only. A **Trucks back by** earlier than **First trucks leave** is the next morning's (leaving
   at 20:00, back by 01:00). The usual times are in [transport setup](transport-setup.md).
4. Read the plan: each trip's truck, when it leaves and is back, and its stops in order with the
   town, PO and ETA. Anything it could not meet is in amber under the trip or the stop.
   **Not planned** lists stops left out and why.
5. Read **Using this plan deletes … planned trips**, when it shows: each trip that goes, with the
   driver, leaving time and notes set on it, and any BOL that comes off and waits for a trip.
6. Click **Use this plan**. RL One says "Planned … trips".

## How it plans

- It takes the day's waiting BOLs and those already on planned trips.
- It decides in this order (also under **How it plans** on the screen):
  1. No trip goes over the truck's pallet spaces or weight.
  2. A site that needs a **tail lift** or a **short vehicle** gets a truck that has it. When no
     truck running does, the stop says "Needs tail lift" and goes on another.
  3. The fewest trips that carry everything.
  4. Morning deliveries (a window ending by noon) go on each truck's first trip where they fit.
  5. Trucks back by **Trucks back by** where they can be. A trip that runs past it says how long
     past, and "the next day" after midnight.
  6. Delivery windows met where they can be (a late stop says by how much), then the least driving.
- A 24-hour booking, a pallet truck or a 40 ft trailer shows as **Arrange first**, and a site that
  wants a call as **Call before arriving**: RL One can't do those for you.
- A truck's next trip leaves when its last one is back plus the reload time.
- A driver is never put on two trips at once: the second says "No driver yet" and where they are.
- A BOL the supplier delivers (a drop-ship) is never planned.

## Good to know

- A trip is back too late? Run another truck, let the first trucks leave earlier, or keep a stop for
  another day by hand.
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
  the place is open, paste it in the box and **Save**: the plan is made again with it. A short link from the Share
  button has no place in it: open it first and copy the long link. The place
  is kept on the customer's address, so you do it once. Saving needs `sales.edit`; others can ask
  someone in Sales. A trip to places not on the map shows no times or distance.
- "Nothing to plan for this day" means no BOLs are waiting.
- Check and adjust the result by hand ([build a trip](build-a-trip.md)) before sending trips
  out.

## Related

- [Trips day board](trips-day-board.md) (every address not on the map)
- [Transport setup](transport-setup.md) (trucks, trip settings, the plant on the map)
