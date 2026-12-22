---
title: Delivery board
summary: Plan deliveries by dragging cards between Unscheduled, Hold, Customer pick-up / courier and a lane per weekday with its trips; drag them up and down to put a lane or trip in order; show only what is ready to deliver; keep notes on a day.
screens: ["/trips/schedule"]
roles: [purchasing, manager, admin, sales, production, readonly]
---

# Delivery board

The delivery schedule as a Trello-style board: every delivery still owed is a card, and you
plan it by dragging it to a lane, the way deliveries were planned on the Delivery Trello board.

## Where

Delivery and invoicing → Trucks and drivers → **Delivery schedule**, then **Board** at the top
right (beside **Table**). Seeing it needs `despatch.view`; moving cards, labels and notes needs
`despatch.edit`.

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

A **card** shows the customer, the order/line (with `#n` for a call-off instalment), the item,
quantity and pallets, the due date (red once overdue), where it goes, and flags: Late, Stock
short, Board to order / on order / late. Labels sit along the top: **Rush**, **Appointment**,
and **Carrier** or **Picks up** when the customer doesn't usually take our truck. A lock means
it is on a trip that has left. A card planned for a day not shown says when.

Cards sit in each lane in the order staff dragged them into, the same for everyone; cards
nobody has put in order come after, by due date. On a trip the order is the trip's own: the
order its planned lines show in on the trips board and the trip sheet.

**Previous week**, **This week** and **Next week** move the days; **Rep** and **Starred only**
filter the cards as on the table. **Stock** shows only what is **Ready (enough stock)**, the
deliveries the stock on hand covers, or only those **Short** (flagged Stock short); the lane
counts follow it. It is the table's Stock filter (Sufficient / Insufficient): switching
between Table and Board keeps it.

The lanes run on past the right of the screen. Their scroll bar is at the top of the board,
under the filters, and at the bottom of the screen, and both stay in view however far down
the lanes go: drag either one to slide the board sideways. Shift with the mouse wheel, or a
sideways swipe on a trackpad, also slides it.

## Steps

**Plan a delivery:** drag its card onto a lane.

- Onto **Hold**, **Customer pick-up / courier** or **Unscheduled**: it goes there, and comes
  off any trip it was on.
- Onto a **trip** in a day: the order line is planned onto that trip.
- Onto **No trip yet**, or onto a day with no trips: it is planned for that day.
- Onto a day's header when the day has trips: RL One asks **which trip**: one of the day's
  planned trips, **No trip yet**, or **A new trip** on a truck you pick.
- Onto another card: it goes in front of that card (a blue line shows where). Let go below a
  lane's or trip's last card to put it at the bottom. With **Move to…** it goes to the bottom.

**Put cards in order:** drag a card up or down in its lane, trip or No trip yet, and let go on
the card it should go in front of, or below the last card to put it at the bottom. The order is
saved for everyone. On a trip this changes the trip's order of its planned lines. Notes stay at
the top of their lane.

**Without dragging:** hover the card, open its **⋯** menu and choose **Move to…**: pick the
lane, the day and the trip. Keyboard: tab to a card, press space, move it with the arrow keys
(up and down to change its place in the lane, left and right to another lane) and press space
again to drop it.

**Labels:** the card's **⋯** menu ticks **Rush** or **Appointment**.

**Notes:** **Add a note** at the bottom of Hold, Customer pick-up / courier or a day, type a
short note ("pickup 10am ish") and **Save note**. Drag a note to another day or lane, or use its
**⋯** menu to **Edit…**, **Move to…** or **Delete** it.

## Good to know

- A trip takes the whole order line: putting one call-off instalment on a trip puts the line
  on it, and taking it off takes the line off.
- A card on a trip that has left (Out or Done) can't move, and the trip's order can't change.
  Put the trip back to planned on the trips board first.
- With Rep, Starred only or Stock on, the cards they hide keep their places when you reorder
  the ones you see.
- The order of a trip's BOLs (stops already despatched) is set on the trips board; the board
  orders the planned lines.
- Planning a card onto a trip is the same as picking the trip in the table's Trip column: it
  counts in the trip's load and pick list
  ([plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)).
- Dropping a card on a day doesn't change its due date.
- The board updates by itself when anyone moves a card.

## Coming from the old system

The old system had no board: deliveries were planned on the Delivery Trello board, and lines
were put on loads from the Delivery Schedule (`PCKe014`).

## Related

- [Delivery schedule](delivery-schedule.md)
- [Plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)
- [Delivery schedule by day](delivery-schedule-by-day.md)
