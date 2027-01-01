---
title: Delivery board
summary: Plan deliveries by dragging cards between Unscheduled, Hold, Customer pick-up / courier and a lane per weekday with its trips; add trips and courier trips to a day; drag cards up and down to put a lane or trip in order; show only what is ready to deliver; see the week by trip on the Trips tab; tag cards, set appointment times, print BOLs and keep coloured notes anywhere among the cards, trips included; send a trip to Google Maps; add quick pick-ups, drop-offs and PO pickups as stops.
screens: ["/trips/schedule", "/despatches/drafts/$draftNo/print"]
roles: [purchasing, manager, admin, sales, production, readonly]
---

# Delivery board

The delivery schedule as a Trello-style board: every delivery still owed is a card, and you
plan it by dragging it to a lane, the way deliveries were planned on the Delivery Trello board.

## Where

Delivery and invoicing → **Delivery schedule**, then **Board** at the top right (beside **Table** and **Trips**). Seeing it needs `despatch.view`; moving cards, adding
trips, tags, appointments, notes and stops and making BOLs needs `despatch.edit`. Picking a PO
for pickup also needs `purchasing.view`.

## What's on it

Above the lanes, only when there are any, **Came back undelivered** lists the BOLs that came back
and are on no other trip, with why. **Put on a trip** opens the [day board](trips-day-board.md),
where they are under **Waiting for a trip** ([Not delivered](not-delivered.md)).
**Shipped, not on a trip** lists the BOLs taken off a trip after they shipped: **Add to trip** puts
one on any planned trip from today on, without changing its ship date or invoice.
**Left from earlier days** counts, for each day before today, the loads shipped that never went on a trip
and the trips still out or not started. Click the day to open it on the [day board](trips-day-board.md).

**Unscheduled** stays at the left of the screen whichever day you scroll to (on a phone, above the
other lanes). The other lanes slide sideways, and the board opens on today: days gone by are to
the left. A long lane scrolls on its own, so the trips at the top of each day stay in view while
you drag. Lanes, left to right:

- **Unscheduled**: deliveries due by the last day shown (overdue ones too, up to three months
  back) that nobody has put anywhere yet.
- **Hold**: deliveries held back.
- **Customer pick-up / courier**: customer pick-ups, and courier work not given a day yet.
  Once you know the day a courier takes something, put it on a **courier trip** on that day
  instead (below).
- **One lane per weekday**, Monday to Friday of this week and next, headed with the day and the
  date (MM/DD/YY) and an **Add trip** button. Today is marked. A day lists its new **notes**
  first, then **each trip** that day, then each **courier trip**, then **No trip yet** for
  deliveries planned for the day without a trip.

Trips are named the way you say them: **Trip 1**, **Trip 2** for our trucks (in order of when
they leave; a trip with no departure time counts as the first), and **Courier 1**, **Courier 2**
for courier trips (in the order they were added). Our trip also shows its RT-… number (click it
to open the trip on the trips board), the truck, pallet spaces used of the truck's, the driver
and how many BOLs are on it. A courier trip shows its carrier, once named, and its pallets.
Beside each trip's name is a map button, **Send to Google Maps** (below).
An amber line under it says when the trip's driver or truck is on another trip then, or it is back
after trucks should be.

Each lane's header counts its deliveries and pallets.

**Stops** that aren't deliveries have their own look: a dashed blue card with a **Pick up**,
**Drop off** or **PO pickup** tag, what it is ("6 empty pallets"), the address, who to ask for
and their phone. A PO pickup lists its PO lines (PO number/line, Sundry or Board, the item).
**Done** marks one that's been made.

A **card** shows the customer, the order/line (with `#n` for a call-off instalment), the item,
the customer's PO,
quantity and pallets, the due date (red once overdue), where it goes, and flags: Late, Stock
short, Board to order / on order / late. When its order has other lines still to ship, it says
which one it is ("Line 1 of 3 on the order"), and it shows the order's **special instructions**.
A red **RUSH** mark means the order line is marked rush (on the order or its job); it is separate
from the **Rush** tag below. Along the top: its **tags** (such as **Rush**,
**Morning** or **Blind ship**), its **appointment** ("Appt 10:30", "Appt 8:00–12:00" or
"Appointment (time not set)", with its note), and **Carrier** or **Picks up** when the customer
doesn't usually take our truck. A lock means it is on a trip that has left. A card planned for a
day not shown says when.

Under each card, two rows of buttons that always fit inside the card: **Tag**, **Appt** and
**Add to trip…** (**Change trip…** once it is on one), with which BOL it is on once it has one ("BOL D7 printed 12/22/26", or "not printed"); then **Print
BOL** (or **Reprint BOL**) and **Ship** side by side across the bottom, each half the card wide.

Cards sit in each lane in the order staff dragged them into, the same for everyone; cards
nobody has put in order come after, by due date. On a trip the order is the trip's own: the
order its planned lines show in on the trips board and the trip sheet.

**Previous week**, **This week** and **Next week** move the days; **Rep** and **Starred only**
filter the cards as on the table. **Stock** shows only what is **Ready (enough stock)**, the
deliveries the stock on hand covers, or only those **Short** (flagged Stock short); the lane
counts follow it. It is the table's Stock filter (Sufficient / Insufficient): switching
between Table, Board and Trips keeps it.

The lanes run on past the right of the screen. Their scroll bar is at the top of the board,
under the filters, and at the bottom of the screen, and both stay in view however far down
the lanes go: drag either one to slide the board sideways. Shift with the mouse wheel, or a
sideways swipe on a trackpad, also slides it. **On a tablet**, swipe over the cards to scroll;
to drag a card, hold your finger on it for a moment, then move it.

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
- To a day off the screen: hold the card at the right or left edge of the board and the days slide
  past. This works below a short or empty day too, and a card let go there goes on that day.

**Put cards in order:** drag a card up or down in its lane, trip, courier trip or No trip yet,
and let go on
the card it should go in front of, or below the last card to put it at the bottom. The order is
saved for everyone. On a trip this changes the trip's order of its planned lines. Notes go in
the order too (below).

**Add a trip to a day:** click **Add trip** at the top of the day, then pick one of our
trucks (trucks with no trip that day come first; each shows its usual driver, who drives the new
trip) or **Courier trip**. The new trip shows in the day straight away.

**Put a card on a trip without dragging:** click **Add to trip…** under the card and pick a trip:
every trip still to go out on the days shown is listed by day, with the pallet spaces used.
**Another day, or a new trip…** opens the move dialog. Or hover the card and open its **⋯** menu. Under
**Trip on** (the day it is planned for, or its due day if it isn't on a day yet), pick **Trip
1**, **Courier 1** and so on, or **No trip yet**. Or choose **Move to…** to pick the lane, the
day and the trip in a dialog. Keyboard: tab to a card, press space, move it with the arrow keys
(up and down to change its place in the lane, left and right to another lane) and press space
again to drop it.

**Change a trip:** hover the trip and open its **⋯** menu: **Open RT-…** on the trips board,
pick its **Driver**, or **Delete trip** while it is planned and has no BOLs (its order lines
come off it; ones you put on a day here stay on that day). A courier trip's **⋯** menu has **Carrier…** to name who carries it, and **Delete
courier trip** (its deliveries stay on the day, with no trip).

**Tags:** click **Tag** under the card and tick or untick tags; tick several one after another if
you like, each is saved. To change the list itself, click
**Tags** above the board (or **Add or remove tags…** in a card's tag menu): type a name, pick a
colour and **Add tag**; change a tag's name or colour and **Save**; or **Remove** it, which takes
it off every card. Rush, Morning and Blind ship are there to start. Tick **Blind ship** on a tag
to make the delivery's BOL start blind, whether it is made with **Ship**, **Print BOL** or on
Shipping. Choose **Morning** or **Afternoon** beside the colour for a tag that stands for a part of
the day: that is then the delivery window. The driver sees a card's tags on the stop and the drop
list; they are never on the BOL.

**Appointment or delivery window:** click **Appt** under the card. Choose **At a time** (e.g.
10:30) or **Delivery window** (from–to, e.g. 08:00 to 12:00), or **Appointment, time not set
yet**, add a short note if you like ("dock 4") and **Save appointment**. **No appointment**
clears it. When the customer has a usual delivery window (on the customer's delivery terms),
the dialog says so and a new window starts from it. The appointment is on the trip's card, the
drop list, the driver's phone and the BOL.

**Print BOL:**

1. Click **Print BOL** under the card.
2. If the delivery isn't on a BOL yet, RL One shows what will go on it: this delivery, plus the
   other deliveries to the same customer and address on the same trip (ours or a courier's), or
   on the same day with no trip, ticked.
   Untick any that aren't going. **Blind (no RL Packaging)** is ticked when a delivery has a
   blind tag or its address is marked **Always ship blind**; it needs a named delivery address,
   and a delivery tagged blind to one with no name can't be printed until the address is named or
   the tag comes off.
   **Gross weight (lb)** starts as an estimate from the board when its grade has a weight; type
   over it if you know better. Click **Make BOL and print**.
3. The BOL's print page opens. Click **Print** and print it. You come straight back to the
   board, on the same week and scrolled to the same place; the card now says **Reprint BOL**
   and when it was printed.
4. To go back without printing, click **Delivery board** at the top left.

**Reprint BOL** opens the same BOL to print again.

**Ship:** click **Ship** at the bottom right of the card to make its BOL (or, on a printed BOL, confirm it with
what was loaded) in a dialog over the board, with the deliveries going with it ticked. The new
BOL opens in a panel; the board stays on the same week and scroll position
([ship from the planning views](ship-from-planning.md)).

**Notes:**

1. **Add a note** at the bottom of Hold, Customer pick-up / courier or a day. For a note on a
   trip or courier trip, open the trip's **⋯** menu and choose **Add a note…** (on the Trips
   tab, **Add a note** at the bottom of the trip's column).
2. Type a short note ("pickup 10am ish"), pick a **Colour** (Yellow to start; Green, Blue,
   Pink, Purple or Grey) and click **Save note**. A new note goes at the top of where you
   added it.
3. Drag the note to where it should sit, like a card: onto a card to put it in front of that
   card, below the last card to put it at the bottom, or onto another lane, day, trip or
   courier trip. Where you leave it is saved for everyone, and stays there after a reload.
4. To change its colour, hover the note, open its **⋯** menu and pick a colour under
   **Colour**. The same menu has **Edit…** (the words and the colour), **Move to…** (a lane, a
   day, or one of the day's trips) and **Delete**.

Notes can't go in Unscheduled. On a trip that is Out or Done you can drop a note on the trip
(it goes at the top), but not between its cards, since the trip's order is locked.

**Send a trip to Google Maps:** click the map button beside the trip's name (on the board or
the Trips tab), then **Open in Google Maps**. Google Maps opens with directions from the plant
through every stop on the trip, in the board's order (its order lines, then its pick-ups,
drop-offs and PO pickups), and back to the plant. A trip with more stops than one Google Maps
link takes shows **Google Maps, leg 1**, **leg 2** and so on. A stop whose customer or address
has no address in RL One is listed under **Skipped (no address)**: add the address on the
customer (or the delivery address) to put it on the route. A courier trip's directions end at
its last delivery. Without the plant on the map (Setup > Transport) the route starts at the
first stop.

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
RL One asks which trip). Stops go on our trucks' trips only: a courier trip doesn't take them.
In Unscheduled, Hold, Customer pick-up / courier and a day's No trip yet, a stop takes its
place in the lane's order like a card: drag it up or down, or drop a card onto it to put the
card in front. The **Stock** filter never hides a stop. A stop isn't a delivery, so it has no tags,
appointment or **Print BOL**. Its **⋯** menu has **Edit…** (quick stops), **Move to…**,
**Mark done** / **Not done** (quick stops), **Open PO …** and **Open RT-…**, and **Delete**.

**On a trip** a stop is one of the trip's stops: on the board it shows after the trip's cards,
and on the trip it goes after the trip's last stop (move it among the drops with the arrows on
the trips board, not by dragging on the board). It shows on the pick list and drop list
(PICK-UP or DROP-OFF), and in driver mode in its place, where the driver taps **Done** for a
quick stop and **Collected** for each PO line. A quick stop's pallets count in the trip's load:
a pick-up from where it is picked up, a drop-off from the plant to where it's dropped. A stop
has an arrival time only when its address was filled in from one on the map.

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
Cards here have the same **Tag**, **Appt**, **Print BOL** and **Ship** buttons as on the board.

Stops show on the Trips tab too: on their trip's column, with **Add stop** at the bottom of a
planned trip, and a stop on a day with no trip under **Not on a trip**.

Notes show on the Trips tab too, in their place among the trip's cards: drag them up and down a
column or to another trip, recolour them from their **⋯** menu, and add one with **Add a note**
at the bottom of a trip's column. Notes on a day with no trip show under **Not on a trip**. Each
trip's header has the same map button to **Send to Google Maps**.

Each trip lists its cards in the trip's order, the same as on the board: drag a card up or down
in a trip's column, onto the card it should go in front of, to change it. **Stock** filters this
tab too, and its columns scroll sideways with the same pinned scroll bars as the board.

## Good to know

- A trip takes the whole order line: putting one call-off instalment on a trip puts the line
  on it, and taking it off takes the line off. A courier trip takes just the one delivery.
- Courier trips live on this board only: they don't show on the trips board, a load or pick
  list, the route times or driver mode, since no truck or driver of ours goes. Putting a card on
  a courier trip takes its order line off our truck's trip.
- A card on a trip that has left (Out or Done) can't move, and the trip's order can't change.
  Put the trip back to planned on the trips board first.
- With Rep, Starred only or Stock on, the cards they hide keep their places when you reorder
  the ones you see.
- The order of a trip's BOLs (stops already shipped) is set on the trips board; the board
  orders the planned lines.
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
  tick ([blind BOL](blind-bol.md)), which the tag sets however the BOL is made, and on a draft
  already made (print it again). A card shows
  "blind" after its BOL when the BOL is blind.
- Shop floor staff see who each delivery and stop is for and when, but not its address, town,
  contact or phone, and have no **Send to Google Maps** button (`contacts.view`).
- Read-only staff can open and print a BOL from the board, but the print isn't recorded.
- Cards labelled **Appointment** before appointments came in show "Appointment (time not set)"
  until someone sets a time.
- The board updates by itself when anyone moves a card or a note.
- A note on a trip stays on its day if the trip or courier trip is deleted.
- The **Open in Google Maps** button on the trips board does the same for a trip: it now
  includes the order lines planned on the trip before their BOLs are made, so a trip planned on
  this board shows all its stops, not just RL Packaging.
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
were put on loads from the Delivery Schedule (`PCKe014`). The Trello board's trip lists (Trip 1,
Trip 2, courier) are the board's trips and courier trips here.

## Related

- [Delivery schedule](delivery-schedule.md)
- [Plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)
- [Delivery schedule by day](delivery-schedule-by-day.md)
- [Draft BOLs](draft-despatch-notes.md)
- [Send a blind BOL](blind-bol.md)
- [Collection stops](collection-stops.md)
- [Driver mode](driver-mode.md)
