---
title: Delivery board
summary: Plan deliveries by dragging cards between Unscheduled, Hold, Customer pick-up / courier and a lane per weekday with its trips; add trips and courier trips to a day; see the week by trip on the Trips tab; keep notes on a day.
screens: ["/trips/schedule"]
roles: [purchasing, manager, admin, sales, production, readonly]
---

# Delivery board

The delivery schedule as a Trello-style board: every delivery still owed is a card, and you
plan it by dragging it to a lane, the way deliveries were planned on the Delivery Trello board.

## Where

Delivery and invoicing → Trucks and drivers → **Delivery schedule**, then **Board** at the top
right (beside **Table** and **Trips**). Seeing it needs `despatch.view`; moving cards, adding
trips, labels and notes needs `despatch.edit`.

## What's on it

Lanes, left to right:

- **Unscheduled**: deliveries due by the last day shown (overdue ones too, up to three months
  back) that nobody has put anywhere yet.
- **Hold**: deliveries held back.
- **Customer pick-up / courier**: customer pick-ups, and courier work not given a day yet.
  Once you know the day a courier takes something, put it on a **courier trip** on that day
  instead (below).
- **One lane per weekday**, Monday to Friday of this week and next, headed with the day and the
  date (MM/DD/YY) and an **Add trip** button. Today is marked. A day lists its **notes** first,
  then **each trip** that day, then each **courier trip**, then **No trip yet** for deliveries
  planned for the day without a trip.

Trips are named the way you say them: **Trip 1**, **Trip 2** for our trucks (in order of when
they leave; a trip with no departure time counts as the first), and **Courier 1**, **Courier 2**
for courier trips (in the order they were added). Our trip also shows its RT-… number (click it
to open the trip on the trips board), the truck, pallet spaces used of the truck's, the driver
and how many BOLs are on it. A courier trip shows its carrier, once named, and its pallets.

Each lane's header counts its deliveries and pallets.

A **card** shows the customer, the order/line (with `#n` for a call-off instalment), the item,
quantity and pallets, the due date (red once overdue), where it goes, and flags: Late, Stock
short, Board to order / on order / late. Labels sit along the top: **Rush**, **Appointment**,
and **Carrier** or **Picks up** when the customer doesn't usually take our truck. A lock means
it is on a trip that has left. A card planned for a day not shown says when.

**Previous week**, **This week** and **Next week** move the days; **Rep** and **Starred only**
filter the cards as on the table.

## Steps

**Plan a delivery:** drag its card onto a lane.

- Onto **Hold**, **Customer pick-up / courier** or **Unscheduled**: it goes there, and comes
  off any trip it was on.
- Onto a **trip** in a day: the order line is planned onto that trip.
- Onto **No trip yet**, or onto a day with no trips: it is planned for that day.
- Onto a day's header when the day has trips: RL One asks **which trip**: one of the day's
  planned trips, **No trip yet**, or **A new trip** on a truck you pick.

**Add a trip to a day:** click **Add trip** at the top of the day, then pick one of our
trucks (trucks with no trip that day come first; each shows its usual driver, who drives the new
trip) or **Courier trip**. The new trip shows in the day straight away.

**Put a card on a trip without dragging:** hover the card and open its **⋯** menu. Under
**Trip on** (the day it is planned for, or its due day if it isn't on a day yet), pick **Trip
1**, **Courier 1** and so on, or **No trip yet**. Or choose **Move to…** to pick the lane, the
day and the trip in a dialog. Keyboard: tab to a card, press space, move it with the arrow keys
and press space again to drop it.

**Change a trip:** hover the trip and open its **⋯** menu: **Open RT-…** on the trips board,
pick its **Driver**, or **Delete trip** while it is planned and has no BOLs (its order lines
come off it; ones you put on a day here stay on that day). A courier trip's **⋯** menu has **Carrier…** to name who carries it, and **Delete
courier trip** (its deliveries stay on the day, with no trip).

**Labels:** the card's **⋯** menu ticks **Rush** or **Appointment**.

**Notes:** **Add a note** at the bottom of Hold, Customer pick-up / courier or a day, type a
short note ("pickup 10am ish") and **Save note**. Drag a note to another day or lane, or use its
**⋯** menu to **Edit…**, **Move to…** or **Delete** it.

## The Trips tab

**Trips** (beside Table and Board) shows the same deliveries by trip, for one week, Monday to
Friday:

- **Not on a trip** first: deliveries planned for one of the week's days with no trip yet
  (grouped by the day), and those nobody has planned that are due by Friday.
- Then each day, with its date and **Add trip**, and its trips side by side: Trip 1, Trip 2,
  then Courier 1 and so on. Each trip's header shows its name, RT-… number, the day (MM/DD/YY),
  the truck, the driver, pallet spaces used of the truck's and its status (Planned, Out or
  Done). A courier trip shows its carrier and pallets.

Drag a card from one trip to another to move its order line between them, the same as on the
board. Drop it on **Not on a trip** to take it off its trip; it stays planned for its day. A trip
that is Out or Done is locked. **Previous week**, **This week** and **Next week** move the week.

## Good to know

- A trip takes the whole order line: putting one call-off instalment on a trip puts the line
  on it, and taking it off takes the line off. A courier trip takes just the one delivery.
- Courier trips live on this board only: they don't show on the trips board, a load or pick
  list, the route times or driver mode, since no truck or driver of ours goes. Putting a card on
  a courier trip takes its order line off our truck's trip.
- A card on a trip that has left (Out or Done) can't move. Put the trip back to planned on the
  trips board first.
- Planning a card onto a trip is the same as picking the trip in the table's Trip column: it
  counts in the trip's load and pick list
  ([plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)).
- Dropping a card on a day doesn't change its due date.
- The board updates by itself when anyone moves a card.

## Coming from the old system

The old system had no board: deliveries were planned on the Delivery Trello board, and lines
were put on loads from the Delivery Schedule (`PCKe014`). The Trello board's trip lists (Trip 1,
Trip 2, courier) are the board's trips and courier trips here.

## Related

- [Delivery schedule](delivery-schedule.md)
- [Plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)
- [Delivery schedule by day](delivery-schedule-by-day.md)
