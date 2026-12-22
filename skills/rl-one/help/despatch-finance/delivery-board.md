---
title: Delivery board
summary: Plan deliveries by dragging cards between Unscheduled, Hold, Customer pick-up / courier and a lane per weekday with its trips; keep notes on a day; add quick pick-ups, drop-offs and PO pickups as stops.
screens: ["/trips/schedule"]
roles: [purchasing, manager, admin, sales, production, readonly]
---

# Delivery board

The delivery schedule as a Trello-style board: every delivery still owed is a card, and you
plan it by dragging it to a lane, the way deliveries were planned on the Delivery Trello board.

## Where

Delivery and invoicing → Trucks and drivers → **Delivery schedule**, then **Board** at the top
right (beside **Table**). Seeing it needs `despatch.view`; moving cards, labels, notes and stops
needs `despatch.edit`. Picking a PO for pickup also needs `purchasing.view`.

## What's on it

Lanes, left to right:

- **Unscheduled**: deliveries due by the last day shown (overdue ones too, up to three months
  back) that nobody has put anywhere yet.
- **Hold**: deliveries held back.
- **Customer pick-up / courier**: deliveries that won't go on our truck.
- **One lane per weekday**, Monday to Friday of this week and next, headed with the day and the
  date (MM/DD/YY). Today is marked. A day lists its **notes** first, then **each trip** that day
  (RT-…, the truck, pallet spaces used of the truck's, the driver and how many BOLs are on it),
  then **No trip yet** for deliveries planned for the day without a trip.

Each lane's header counts its deliveries and pallets.

**Stops** that aren't deliveries have their own look: a dashed blue card with a **Pick up**,
**Drop off** or **PO pickup** tag, what it is ("6 empty pallets"), the address, who to ask for
and their phone. A PO pickup lists its PO lines (PO number/line, Sundry or Board, the item).
**Done** marks one that's been made.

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

**Without dragging:** hover the card, open its **⋯** menu and choose **Move to…**: pick the
lane, the day and the trip. Keyboard: tab to a card, press space, move it with the arrow keys
and press space again to drop it.

**Labels:** the card's **⋯** menu ticks **Rush** or **Appointment**.

**Notes:** **Add a note** at the bottom of Hold, Customer pick-up / courier or a day, type a
short note ("pickup 10am ish") and **Save note**. Drag a note to another day or lane, or use its
**⋯** menu to **Edit…**, **Move to…** or **Delete** it.

**Add a stop** (a pick-up or drop-off that isn't an order, or a PO to fetch): **Add stop** at
the bottom of a lane, a day or a trip, beside **Add a note**.

- **Pick up or drop off…**: choose **Pick up** or **Drop off**, say **What** ("6 empty pallets",
  "Sample to ZZ Co") and give the **Address**. To fill the address in, pick **A customer's
  address** or **A supplier's address** under **Fill the address from**, then the account and
  the address; you can still change the text. Add who to **Ask for**, their **Phone**, how many
  **Pallets** and **Notes for the driver** if you like, then **Add stop**.
- **Pick up a PO…**: find the lines by **PO number** or **Supplier**, tick the lines to fetch
  (open lines with something left to collect, sundry or board POs alike) and **Add PO pickup**.
  Lines from different suppliers become one PO pickup each.

A stop drags between lanes, days and trips like a delivery card (dropped on a day with trips,
RL One asks which trip). Its **⋯** menu has **Edit…** (quick stops), **Move to…**,
**Mark done** / **Not done** (quick stops), **Open PO …** and **Open RT-…**, and **Delete**.

**On a trip** a stop is one of the trip's stops: it goes after the trip's last stop (move it
among the drops with the arrows on the trips board), shows on the pick list and drop list
(PICK-UP or DROP-OFF), and in driver mode in its place, where the driver taps **Done** for a
quick stop and **Collected** for each PO line. A quick stop's pallets count in the trip's load:
a pick-up from where it is picked up, a drop-off from the plant to where it's dropped. A stop
has an arrival time only when its address was filled in from one on the map.

## Good to know

- A trip takes the whole order line: putting one call-off instalment on a trip puts the line
  on it, and taking it off takes the line off.
- A card on a trip that has left (Out or Done) can't move. Put the trip back to planned on the
  trips board first.
- Planning a card onto a trip is the same as picking the trip in the table's Trip column: it
  counts in the trip's load and pick list
  ([plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)).
- Dropping a card on a day doesn't change its due date.
- The board updates by itself when anyone moves a card.
- A PO pickup on a trip is the trip's collection stop: the driver's **Collected** and booking
  the goods in on goods-in work as for any collection
  ([collection stops](collection-stops.md)). Once a line is collected the stop stays on its
  trip.
- A line is in one place at a time: putting PO lines on the board takes them off any other
  planned trip or PO pickup. A line already received in full can't be picked up.
- Deleting a trip puts its quick stops and PO pickups back on its day with no trip.
- Quick stops in Hold or the other holding lanes go off the board once marked done; on a day
  they stay, struck through.

## Coming from the old system

The old system had no board: deliveries were planned on the Delivery Trello board, and lines
were put on loads from the Delivery Schedule (`PCKe014`).

## Related

- [Delivery schedule](delivery-schedule.md)
- [Plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)
- [Delivery schedule by day](delivery-schedule-by-day.md)
- [Collection stops](collection-stops.md)
- [Driver mode](driver-mode.md)
