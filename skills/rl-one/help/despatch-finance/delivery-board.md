---
title: Delivery board
summary: Plan deliveries by dragging cards between Unscheduled, Hold, Customer pick-up / courier and a lane per weekday with its trips; tag cards, set appointment times, print BOLs and keep notes on a day.
screens: ["/trips/schedule", "/despatches/drafts/$draftNo/print"]
roles: [purchasing, manager, admin, sales, production, readonly]
---

# Delivery board

The delivery schedule as a Trello-style board: every delivery still owed is a card, and you
plan it by dragging it to a lane, the way deliveries were planned on the Delivery Trello board.

## Where

Delivery and invoicing → Trucks and drivers → **Delivery schedule**, then **Board** at the top
right (beside **Table**). Seeing it needs `despatch.view`; moving cards, tags, appointments,
notes and making BOLs needs `despatch.edit`.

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
short, Board to order / on order / late. Along the top: its **tags** (such as **Rush**,
**Morning** or **Blind ship**), its **appointment** ("Appt 10:30", "Appt 8:00–12:00" or
"Appointment (time not set)", with its note), and **Carrier** or **Picks up** when the customer
doesn't usually take our truck. A lock means it is on a trip that has left. A card planned for a
day not shown says when.

Under each card: **Tag**, **Appt** and **Print BOL** (or **Reprint BOL**), and once it has one,
which BOL it is on ("BOL D7 printed 12/22/26", or "not printed").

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

**Tags:** click **Tag** under the card and tick or untick tags. To change the list itself, click
**Tags** above the board (or **Add or remove tags…** in a card's tag menu): type a name, pick a
colour and **Add tag**; change a tag's name or colour and **Save**; or **Remove** it, which takes
it off every card. Rush, Morning and Blind ship are there to start. Tick **Blind ship** on a tag
to make a BOL made from a card with that tag start blind.

**Appointment or delivery window:** click **Appt** under the card. Choose **At a time** (e.g.
10:30) or **Delivery window** (from–to, e.g. 08:00 to 12:00), or **Appointment, time not set
yet**, add a short note if you like ("dock 4") and **Save appointment**. **No appointment**
clears it. When the customer has a usual delivery window (on the customer's delivery terms),
the dialog says so and a new window starts from it.

**Print BOL:**

1. Click **Print BOL** under the card.
2. If the delivery isn't on a BOL yet, RL One shows what will go on it: this delivery, plus the
   other deliveries to the same customer and address on the same trip (or the same day) ticked.
   Untick any that aren't going. **Blind (no RL Packaging)** is ticked when a delivery has a
   blind tag; it needs a named delivery address. Click **Make BOL and print**.
3. The BOL's print page opens. Click **Print** and print it. You come straight back to the
   board, on the same week and scrolled to the same place; the card now says **Reprint BOL**
   and when it was printed.
4. To go back without printing, click **Delivery board** at the top left.

**Reprint BOL** opens the same BOL to print again.

**Notes:** **Add a note** at the bottom of Hold, Customer pick-up / courier or a day, type a
short note ("pickup 10am ish") and **Save note**. Drag a note to another day or lane, or use its
**⋯** menu to **Edit…**, **Move to…** or **Delete** it.

## Good to know

- A trip takes the whole order line: putting one call-off instalment on a trip puts the line
  on it, and taking it off takes the line off.
- A card on a trip that has left (Out or Done) can't move. Put the trip back to planned on the
  trips board first.
- Planning a card onto a trip is the same as picking the trip in the table's Trip column: it
  counts in the trip's load and pick list
  ([plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)).
- Dropping a card on a day doesn't change its due date.
- The BOL made here is a [draft BOL](draft-despatch-notes.md) (D1, D2…): printed for picking
  and loading, with nothing shipped or invoiced. When the truck is loaded, confirm it on
  Shipping (**Draft notes** tab → the draft → **Confirm shipment…**), which makes the BOL and
  invoice; once the line has shipped, its card leaves the board.
- Cancelling the draft takes the card back to **Print BOL**.
- **Blind ship** is a tag on the board; what makes the paperwork blind is the BOL's own blind
  tick ([blind BOL](blind-bol.md)), which the tag sets when the BOL is made here. A card shows
  "blind" after its BOL when the BOL is blind.
- Read-only staff can open and print a BOL from the board, but the print isn't recorded.
- Cards labelled **Appointment** before appointments came in show "Appointment (time not set)"
  until someone sets a time.
- The board updates by itself when anyone moves a card.

## Coming from the old system

The old system had no board: deliveries were planned on the Delivery Trello board, and lines
were put on loads from the Delivery Schedule (`PCKe014`).

## Related

- [Delivery schedule](delivery-schedule.md)
- [Plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)
- [Delivery schedule by day](delivery-schedule-by-day.md)
- [Draft BOLs](draft-despatch-notes.md)
- [Send a blind BOL](blind-bol.md)
