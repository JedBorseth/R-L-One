# Transport

RL One plans RL Packaging's deliveries: how each customer's goods go, the trucks and drivers,
trips with ordered stops, and the driver's phone screen. The old system has a transport module,
but RL Packaging has it switched off. On 2026-12-15 the owner decided to build transport in
RL One, following the reference app **rl-erp**, which was written with the owner
([departures.md](departures.md), "Transport follows the reference app").
RL One takes rl-erp's behaviour and decisions, not its data.

It is built in four stages, each its own pull request:

1. **Delivery terms** on the customer and the despatch. Done.
2. **Trucks and drivers** as setup records. Done.
3. **Trips** with ordered stops built from despatches, a load check, Google Maps links, then
   the load planner. Done.
4. **Driver mode** on a phone: stops, signature, receiver, exception and photo, offline. Done.

Collection trips, which fetch goods from suppliers on the same trucks, followed
([Collection trips](#collection-trips)).

## Delivery terms

Each customer has delivery terms, set in its Edit window (Delivery):

| Field | Values | Default |
| --- | --- | --- |
| Delivery method | our truck, carrier, customer pickup | our truck |
| Delivery window | any time, morning (before noon), afternoon (noon to 5 pm), or set times such as 07:00–11:30 | any time |
| Freight terms | prepaid, collect, third party | prepaid |
| Call ahead | yes or no, with a note (who to call and when; may hold a phone number) | no |

Our truck is the default because most deliveries go on it: the owner put it at about 60% own
truck, 30% carrier and 10% customer pickup.

A new despatch copies the customer's terms. The despatch dialog shows them and can change
them for that despatch, and **Change delivery** on the BOL changes them later
(`setDespatchDelivery`, `despatch.edit`). The customer's own terms don't change. The carrier
field (`haulier` in the code) is the carrier's name. The BOL prints the method, the carrier, the freight
terms, the window when it is not "any time", and the call-ahead note. The despatch list
filters by method (`listDespatches` `deliveryMethod`), which trips use.

Despatches made before delivery terms existed read their method from the carrier text: one
mentioning pickup or collect is a customer pickup, any other name is a carrier, and an empty
one (or one naming RL Packaging) is our truck.

Code: `packages/domain/src/Delivery.ts` (schemas, labels, `deliveryWindowRange`, which the trip
planner uses), `apps/web/src/components/delivery/delivery-terms.tsx` (the editor).

### Carrier BOLs

A BOL that goes by carrier can also carry what the carrier's own paperwork asks for
(`CarrierDetails`): the carrier's **PRO number**, **Bill freight to** (the third party the
carrier invoices), the **freight class** and a **declared value** in dollars. All four are
optional and typed in the Create BOL dialog, on a draft, or later with **Change delivery** (the
PRO number usually comes at pickup). They print on the BOL when the method is Carrier; a blind
BOL leaves out who pays and what the goods are worth. The BOLs list's search finds a PRO number.

The usual carrier, bill-to and freight class can be kept on the customer and on a delivery address
(`CarrierDefaults`, migration `20270212135123_office_follow_ups.sql`). A new BOL or draft that goes
by carrier starts with them, each from the address when it has one and else from the customer
(`carrierDefaultsFor`); what is typed wins, and so does a box cleared by hand. The BOL keeps its
own copy, so changing the customer later changes no BOL already made.

The second and later BOLs of an order to the same address start with what its last one went by
instead (`LastCarrier`, `despatch/lastCarrierSql.ts`): carrier, bill-to, freight class and freight
terms. A last BOL that went on our truck or was picked up says nothing, and neither does a BOL of
several orders.

### Before it ships

Three things a customer, or one of its delivery addresses, can ask of every shipment
(`ShippingRules` in `packages/domain/src/Delivery.ts`, migration
`20270212145124_shipping_stops_and_load_tags.sql`):

- **Notify before shipping** and **Invoice before shipping** are stops. Either the customer or the
  address asking is enough (`shippingRulesFor`). `createDespatch` and `confirmDraftDespatch` refuse
  until whoever ships says it was done (`customerNotified`, `invoiceSentFirst`), which the BOL
  keeps. The lines are marked **Notify first** and **Invoice first** on Shipping, and the dialog
  asks with a tick for each. A draft doesn't ask: confirming it does. RL One sends nothing itself,
  and does not check that an invoice went.
- **Driver only** is a note for whoever drives: the address's, else the customer's, copied to each
  new BOL, where it can be changed. It is on the trip sheet and in driver mode. No BOL, draft,
  packing slip or invoice prints it, since the receiver keeps those and a blind one must say
  nothing. Staff without `contacts.view` see it with phone numbers taken out.

**Pallets by line.** A line can say how it sits on its pallets ("3 × 3,200, 1 × 3,204"):
`palletGroups` on a despatch or draft line, which must hold the line's quantity and make its pallet
count. With nothing typed it is the BOL's own breakdown when that is its only line, else the stock
pallets the line came off, but only when the counts typed agree with them (`LINE_PALLET_GROUPS` in
`apps/server/src/despatch/palletGroups.ts`): goods booked in as one lump and shipped on four pallets
say nothing. It prints beside the line on the BOL and on the invoice.

### Correcting a BOL

**Correct BOL** (`correctDespatch`, `despatch.edit`) fixes the ship date, pallets, weights, volume,
notes and the driver's note of a confirmed BOL without cancelling it; its History keeps who changed what. What
shipped, and to whom, still takes a cancel or a return.

- **The ship date** is the invoice's date. A pending invoice follows it; once the invoice is issued
  the date is refused. So is a date on the other side of a customer price increase that covers what
  shipped, as goods bill at the price of the day they ship (docs/sales.md, "Increases on open
  orders"): cancel the BOL and ship again. The stock leaves on the new day too (`stock_movements.moved_on`), so the value
  of stock at a month's end follows the corrected BOL.
- **Pallets** are billed at the orders' pallet prices. The dialog offers, ticked, to bill the new
  count on a pending invoice (`updateInvoice`): the "Pallets" line keeps its price, tax and PO and
  takes the count, and freight the settings gave is worked out again. Freight typed by hand stays.
- **An issued invoice never changes.** The dialog says when it bills pallets, so the office can
  credit or bill the difference.
- A breakdown by pallet, the BOL's or a line's, that no longer adds up to the count is dropped, as it would print wrong.

### Cross-border

A BOL is cross-border when it ships to an address outside Canada (`isCrossBorder`; an address in a
US state counts as US even if it was saved as Canadian). Orders with such a line and their BOLs are
marked. The BOL carries what its commercial invoice for customs says (`DespatchDetail.customs`):
destination, the orders' currency, and each line's description, quantity, HS code, country of origin
and value, and the importer's tax number (the customer's). The page adds our invoice number, the
customer's PO, the freight charged and a blank for the terms of sale. A line's value is what the
customer is billed for those goods, its surcharge and discount included: the line's value on the BOL's
invoice, or at the rate an invoice raised ahead of shipping billed them. So the total is the invoice's
goods, without the freight, pallets and other charges it bills beside them. Goods no invoice bills are
at the order's price. The unit value is that price for one piece, with every decimal it has (at least
3; a price per 1,000 is divided by 1,000), so the quantity times it comes to the value. A lot price
counts by the share of the lot on the BOL (all of it when the BOL is the line's only one), where the
customer's invoice bills it whole on the first shipment. Where no one price fits, the unit value has
as many decimals as it takes to come to the value (`lotUnitValue`). Staff without
`prices.view` get no values, and no page.

The HS code and origin are on the item (`specs.hs_code`, `specs.origin_country`, set by
`setSpecCustoms`), not its versions, because it is the same for every version. No origin means Canada for
an item made here and unknown for one bought in. What is missing prints as a blank. The page follows
the BOL in the same PDF (`components/despatch/pdf/customs-pdf.tsx`), except on a blind BOL unless
someone ticks it.

### What the order and the address say

- **Special instructions** of the orders shipped (`sales_orders.special_instructions`) show in
  the Create BOL dialog, on delivery board cards, on the trip's stops and planned lines and in
  driver mode, and print on the BOL, the draft note and the drop list. Contact details in them
  are hidden without `contacts.view`, as in the delivery instructions.
- **Always ship blind** on a delivery address (`delivery_addresses.always_blind`; the address
  needs a name): a BOL or draft to it starts blind, as one with a delivery
  [tagged blind](#from-the-board-to-the-driver) does, unless staff say otherwise (`blind` left out
  of `createDespatch` or `createDraftDespatch`).
- The line's **Delivery reference** prints under its item.
- What earlier BOLs shipped of the line and what is still to follow (`shippedBefore`,
  `toFollow`) show on the BOL's page and print on the BOL. Cancelled BOLs don't count, and a line
  this BOL closed has nothing to follow.

Migration of the carrier details, always blind and the order's contact:
`20270210072033_bol_paperwork.sql`.

## Trucks, drivers and trip settings

Setup > Transport (`/setup/transport`, `setup.view` to see, `setup.edit` to change) keeps:

- **Trucks**: a code, a name, **floor spots** (pallets on the floor; a 48×96 sheet pallet
  takes two), the **maximum weight** in lb, the **usual driver** and notes. New trips on a
  truck start with its usual driver (the owner asked for this after walking a delivery end
  to end in rl-erp). Like the old system's vehicles (PCKm026), a truck also keeps its
  **registration**, **vehicle type**, **height** (ft), **maximum gross weight** (lb), whether
  it has a **tail lift**, **rear loading** and is a **short vehicle**, and its **pallet
  configuration**: the standard pallet's length, width and height (inches) and how many
  **high** its pallets stack. A truck takes floor spots × stack pallets; the load check and
  Plan the day count that.
- **Drivers**: a code, a name, a mobile and the **work email** they sign in with, so driver
  mode can show them their own trips. An email belongs to one driver.
- **Trip settings**: where the plant is, when the first trip leaves (07:30), when trucks should be
  back (`dayEndsAt`, 17:00, a default of ours to be set by the office), average speed
  (50 km/h), road factor (1.3: road km per straight-line km), minutes at each stop (20) and
  minutes to reload between trips (20). The other defaults are rl-erp's.

Trucks and drivers are retired, not deleted. A driver who is the usual driver of an active
truck can't be retired until the truck has another. Anyone signed in can read the lists,
because trips need them.

**Locations.** The account's own address and each delivery address can be put on the map by
pasting a Google Maps link (the pin in a place link wins over the map's centre) or typing
"lat, lng". RL One calls no map service: there is no API key, and distances are straight
lines times the road factor, labelled "estimated". `packages/domain/src/Geo.ts` parses
locations and builds Google Maps directions links: one stop, or a whole trip split into legs
of at most nine waypoints.

**An address that moves leaves its pin behind.** When the street, town, province or postcode of a
customer, a delivery address, a supplier or a supplier's address changes and the save gives no
location, the old one is cleared (`withPin`, `apps/server/src/shared/addressPin.ts`), so no trip is
planned to the old town. Capitals, spaces and punctuation alone are no move (`addressMoved`). The
form says so while the address is typed, takes the new place, and offers **keep this place** for an
address that was only put right.

**Addresses not on the map.** The foot of the Trips board lists every address with something to go
there on our trucks (a BOL not delivered, or an open order line) that has no place, whatever the
day (`listUnmappedPlaces`; `contacts.view`, as it shows addresses), the soonest first, each with the
same look-up link and paste box as Plan the day. A customer's delivery address card says **Not on
the map**. A short link from Google's Share button has no place in it, and the box says how to get
the long one.

## Trips

Delivery and invoicing > Trips (`/trips`) shows one day at a time: the day's trips, and the
despatches of that date going on our own truck that are on none ("Waiting for a trip"), with any
that came back undelivered by then and any [taken off a trip](#shipped-not-on-a-trip) after they
shipped.
A BOL whose every line is a **drop-ship** never waits here and can't be put on a trip: the supplier
delivers it, whatever its delivery method says (`ON_OUR_TRUCK`,
`apps/server/src/shared/ourTruck.ts`, used by the delivery board, driver mode and the lists of
deliveries still to come too). Its delivery is [recorded from the office](#recording-a-delivery-from-the-office).
One put on a trip before this rule stays until someone takes it off, and its stop says so. A BOL
with goods of our own on it as well still goes on our truck.
Anyone with `despatch.view` sees it; `despatch.edit` builds trips. **Add to trip** puts a waiting
BOL (`moveTripStop`), or several ticked at once (`addTripStops`), after the stops the trip has at
that moment, so quick presses, and two people adding to one trip, all land; the browser sends them
one after another (`apps/web/src/lib/save-in-turn.ts`). Reordering still sends the whole list
(`setTripStops` with `seen`) and is refused when someone else has changed the trip.

- **A trip** is numbered RT-101 on and has a truck, a driver (the truck's usual one unless
  changed), when it leaves (the trip settings' first departure unless set) and notes. Its
  stops are despatches, in driving order. A despatch is on one trip at most,
  not counting trips it [came back from](#not-delivered); a cancelled
  despatch, or one moved to a carrier or pickup while its trip is planned, comes off it.
- **The load check** adds up the floor spots and weight of the stops, planned lines and pick-ups
  where the truck is fullest, against the truck's, and shows the trip red when it is over. A stop takes one floor spot per pallet on the
  despatch (at least one): the pallet count recorded on the BOL (Create BOL's Pallets, its
  pallet breakdown or its lines' pallets), else the stock pallets the goods were taken from.
  The spots can be set by hand on the trip, for a 48×96 sheet pallet that takes two. What has no weight can't be counted, so the trip shows "at least" what it knows and says
  the weight is unknown for how many stops and lines
  (see [Estimated weights](#estimated-weights)).
- **Estimates.** With the plant on the map, each stop gets an estimated arrival from the trip
  settings, the trip its return time and kilometres, and a stop that will miss its delivery
  window shows how late. A stop whose ship-to is not on the map is off the clock. Until the
  truck leaves, the return time and kilometres count the order lines planned onto the trip that
  have no BOL yet, where the Google Maps route puts them: after the last BOL, lines in a row to
  one place as one drop. A truck that has left went without them.
  Once the truck is out, the deliveries recorded move the arrivals of the stops after them, and a
  stop with its outcome in shows when, who received it and how many, not an arrival. A done trip
  is late for nothing.
- **Two places at once.** A trip warns when its driver is on another truck's trip, or its truck on
  another trip, while it is on the road, naming both trips and when the other runs (`Trip.clashes`,
  `transport/tripTimes.ts`): on its card, on the delivery board and when a trip or its driver is
  saved. It warns and never refuses, as the times are estimates. Trips that are done clash with
  nothing; neither do two runs of one truck with no leaving time on either, which nobody has timed
  yet. A trip with no estimate counts as its stops' minutes, an hour at least.  Collection trips count too.
- **The end of the day.** A trip back after the trip settings' **Trucks back by** says how far past
  it is, and "the next day" when it is after midnight. A time no later than **First trucks leave** is
  the next morning's (leaving at 20:00, back by 01:00): `dayEndMinute`, for the plan as well.
- **Google Maps.** The trip opens in Google Maps from the plant through its stops and back,
  in legs of at most nine waypoints. A stop not on the map goes by its address. The route
  (`tripRoute`, `routeLinks` in the domain) is its BOLs with the stops that are not drops
  among them, then the order lines planned onto it that have not shipped (`TripLine.location`
  is the ship-to's pin), then stops placed after the last drop. Planned lines were left out at
  first, so a trip planned on the delivery board, with no BOLs yet, opened as the plant alone
  (Trello card 82). Two calls in a row at one place are one stop; a stop with neither pin nor
  address is listed as skipped.
- **Status.** Planned: its truck, driver and stops can change. Out (`dispatched`): the truck
  has left and the trip is locked; it goes back to planned to change it. Done: back at the
  plant. A trip with no stops can't leave, and only a planned trip can be deleted. Truck has
  left on a trip with no stops or with planned order lines not shipped warns first, listing
  those lines with their Ship buttons; staff go back or let the truck leave without them (a
  trip with no stops can only go back). It warns the same way when the truck has more pallets or
  weight than it takes, or its driver or itself is still out on another trip.
- **Moving the rest of a trip.** A truck that breaks down can't finish. **Move what's left to
  another truck** on a trip that is out (`moveRestOfTrip`, `despatch.edit`) puts every stop with no
  outcome yet on another trip planned that day, or a new one on the truck, driver and time given, in the
  order they were. The new one is for the same day, or today when that day is over. On the first trip each is [not delivered](#not-delivered) with the reason, so what
  happened stays on record. It is one save: all of them move or none.
- **Call ahead.** A stop whose despatch says to call ahead has a tick for when the customer
  was rung.
- **Delivery restrictions.** Each stop and planned line carries its ship-to's restrictions
  (the delivery address's, else the account's). The trip warns when its truck doesn't meet a
  site that needs a **tail lift** or a **short vehicle**. A 40 ft trailer, pallet truck or
  24-hour booking shows on the stop for the office to arrange, but is not checked: a truck
  records no length and no pallet truck, and a booking is made with the site, not a detail
  of the truck.
- **Planned order lines.** An open order line can be planned onto a planned trip before it
  ships (from the delivery schedule, as the old system's PCKm028s does), with the whole of what
  it still owes. It counts in the trip's load (its quantity over the spec's pallet quantity,
  at least one pallet), shows under the stops, and is on the pick list with the pallets to
  pick. **Ship** on the line makes its BOL and invoice and puts the BOL on the trip as its last
  stop; a BOL made outside the trip waits for one, marked "Planned for RT-…", to go on as a stop.
  The line leaves the trip once it is despatched in full. Deleting the trip or marking it done
  puts lines that didn't ship back to unplanned (the old system's Complete). A line on a trip
  that has left stays there. The order shows the trip on the line (`SalesOrderLine.plannedTrip`).
  The planned day is the planner's, so a new due date never moves the line by itself: amending
  the line says it is planned and offers to take it off a trip still planned
  (`amendOrderLine`'s `removeFromTrip`, the old system's "ORDER PLANNED - AMEND AND DELETE
  FROM TRIP?"), which the line's history keeps as "Taken off RT-…". Sales does that in SQL
  of its own (`OrderLineAmendments`), with no dependency on `TripService`. Rescheduling from
  delivery requirements leaves lines on their trips and says how many.
- **Documents.** Each trip prints a **pick list**, its goods in loading order (the last drop
  first) with the pallets each BOL line was despatched from and where they are, then the
  planned lines, counted with their pallets at the foot, with the pallets to pick (the job's first, then free stock, oldest first; the
  item's own pallets, not the job's board, none already at the customer, and a pallet two lines
  share listed on the second only for what the first leaves),
  and a **drop list**, the stops in driving order with estimated arrival, address, window,
  call-ahead and restrictions, PO and BOL, pallets, weight and a column for who received it.
  Each is a PDF of one letter page, made in the browser (`/trips/<trip>/print?doc=pick|drop`,
  `getTripSheet`; `apps/web/src/components/trips/pdf/`): a long trip's closes up its spacing,
  then shrinks as far as it takes, and never runs onto a second page (floor paperwork,
  `components/pdf/kit/one-page.ts`). **Print pick lists** and **Print drop lists** on the day board
  make one PDF of every trip that day, a page each (`/trips/print?date=…&doc=pick|drop`), and
  **Print … BOLs** prints the BOLs on those trips. A trip's card has **Print … BOLs** for its own.
  Both print in stop order.
- **Pallets when a planned line ships.** A planned line counts its quantity over the item's per
  pallet; a BOL counts the stock pallets it takes. Stock booked in as one lump of more than a
  pallet holds would turn five pallets into one, so Create BOL starts that line's Pallets at the
  planned number (`plannedPallets`), for staff to change. That is only for a pallet holding more than
  the item's per pallet; otherwise the BOL counts the stock pallets it lists, a part one included.

**All trips** (`/trips/list`, `listTrips`) lists trips across days, as the old system's trips
summary does: outstanding (planned or out) by default, or any status, by truck and driver,
with each trip's pallets against the truck's, drops and weight.

### Estimated weights

A stop weighs the gross weight on its BOL. Where there is none, RL One estimates it, and says
"estimated" beside it on the trip, its lists and driver mode:

- **What one piece weighs**: the item's blanks (every piece and both components of a box) times
  its board grade's weight in lb per 1,000 ft² (Setup > Board grades, `materials.lbs_per_msf`), as
  a price per pound works it out (`pieceMeasures`). A grade with no weight, and a laminated item
  (its inner board is another grade), give no estimate. An item keeps no weight of its own. Create
  BOL says which board or item is the reason (`DespatchableLine.noWeight`).
- **A planned order line**: that times what it still owes, plus its pallets at the empty weight of
  the item's pallet type (Setup > Codes), when that has one.
- **A BOL with no gross weight**: its lines the same way, plus its pallets when its items all go on
  one pallet type. One line with no estimate leaves the BOL with none.
- **A PO line to collect**: rolls are ordered in pounds, sheets go by their size, bought-in items
  by their blanks. A quick stop has no weight and is not counted as missing one.

A trip's weight is the most it carries at once, counted along the way like its pallets.

**Create BOL** and the delivery board's **Print BOL** start the gross weight with the estimate for
what is ticked (`grossWeightEstimate`), and it follows the quantities until someone types in the
box. What the box holds is saved as the BOL's gross weight, so from then on it counts as recorded:
it prints on the BOL, and freight by weight charges on it.

**Plan the day** packs the day's waiting despatches and those on planned trips
(`packages/domain/src/TripPlanner.ts`). Its rules, in the order they win:

1. **Who is planned.** Stops not on the map, or bigger than every truck, are left out and listed. The
   dialog counts the addresses with no location and takes a pasted Google Maps link for each, saved on
   the address (`updateDeliveryAddress`, or `updateCustomer` for the account's own). RL One calls no
   geocoder: customer addresses go to nobody unless staff open the link.
2. **What the truck takes** is never gone over: its floor spots × stack, and its weight.
3. **What the site needs.** A stop that needs a tail lift or a short vehicle goes on a truck that has it
   when one running can carry it. When none can, it goes on any, and the plan says which need is not
   met. A 40 ft trailer, a pallet truck and a 24-hour booking are listed as "arrange first", and a
   ship-to that wants a call as "call before arriving": no truck is checked for those.
4. **The fewest trips.** Greedy packings by size and by bearing from the plant are tried, then an exact
   search says whether one trip fewer could carry it all (it gives up after 20,000 tries, keeping the
   best found).
5. **Morning stops** (a window ending by noon) go on their truck's first trip where they fit.
6. **Trucks back by** the end of the day, where they can be: trips are shared between the trucks so the
   last is back soonest. Each minute past it costs more than any drive or window.
7. **Windows met**, then the least time on the road and the fewest km. Within a trip, stops start at the
   nearest neighbour and are improved by reversing runs of stops and moving single ones.

A truck's next trip leaves when its last one is back plus the reload time; a truck already out that
day starts when that trip is back. A truck's usual driver who is on another trip then is not put on
two: the later trip has no driver, and the plan says who is busy, and where.

Each rule's limits are on the dialog and can be changed: the trucks running with their spaces, weight
and tail lift (kept in Setup > Transport), and **First trucks leave** and **Trucks back by**, which start
at the trip settings' and hold for that plan only (`PlanTripsPayload.departAt`, `dayEndsAt`). Each stop
shows its town, PO, arrival and what the plan could not give it.

The dialog shows the plan first, and which trucks run (all active ones unless some are left
out). Using it deletes the day's planned trips and makes new ones; trips already out or done stay.
So does a planned trip with order lines planned on it, or a stop that is not a drop
(`TripPlanResult.kept`): the planner packs BOLs only, and deleting the trip would put its lines
back to unplanned. Its truck starts its next trip when it is back, its lines' drops included.

The dialog lists each trip it deletes (`replaced`) with its driver, leaving time and notes, which
the new trips don't take over, and any BOL on it that the plan leaves out. **Use this plan** sends
those trips back (`replaces`), and is refused, with the new plan shown, when the day has changed
so that it would delete others. A plan with no trips deletes nothing.

Code: `packages/domain/src/Trip.ts` (contract), `TripPlanner.ts` (clock and planner),
`apps/server/src/transport/TripService.ts`, `apps/web/src/routes/_staff/trips/index.tsx`,
`list.tsx` and `$tripNo.print.tsx`, migration `20261230100000_transport_planning.sql`.

## Delivery schedule

Delivery and invoicing > Delivery schedule (`/trips/schedule`, `deliverySchedule`) is
the old system's Delivery Schedule (PCKe014): open order lines due between two dates, a row per
delivery still owed (a call-off line has one per instalment). What a line in instalments has still to
be called off has no day, so it is on neither view here, nor in the morning brief's deliveries at
risk: Shipping lists it as Not scheduled, and the delivery board marks its card so. Each row shows the customer,
where it goes (name, town, post code and zone: the delivery address's, else the account's),
the customer PO, the customer ref (what the customer calls the item, from the spec), the item,
the quantity, the pallets it should take, the job's and the free
stock (red when they don't cover the line; free stock goes to the part's open deliveries in due
order, whichever dates are shown, so a row has what the ones before it leave), where the job is (its last machine with goods
booked), late and board flags, and the trip it is planned on. It filters by planned or
unplanned and by sufficient or insufficient stock, sorts by due date, customer, zone or trip,
prints landscape and downloads as CSV. Staff who build trips (`despatch.edit`) plan a line
onto a planned trip from its row.

A line is **late** when its day has passed, or when stock doesn't cover it and its job's last
step is planned after the due date. The board flag is the board status's (to order, on
order, late).

Both views open with the **overdue** lines first: everything still owed that was due before
today (`overdue` in the payload, the *Overdue too* filter). Picking a date leaves them out.

**By day** (`/trips/by-day`, `deliveryScheduleByDay`) is the old system's Delivery Schedule By
Day (PCKe016): ten of the plant's working days from a date (a day works when the plant
calendar, else the company's week, gives it hours, and most machines aren't closed), one table with a heading and totals a day: due date,
order, customer, zone, customer PO, item, quantity, pallets, where the job is and the late and board flags; a line stock covers is shaded. A line due on a
day the plant is shut shows on the working day before.

Code: `packages/domain/src/DeliverySchedule.ts`, `apps/server/src/transport/ScheduleRepo.ts`,
`apps/web/src/components/trips/schedule.tsx`.

## Delivery board

**Board** on the Delivery schedule (`/trips/schedule?view=board`, `deliveryBoard`; Trello card 62)
plans deliveries Trello style, as the shop did on its Delivery Trello board. Lanes, left to right:
**Unscheduled** (deliveries due by the last day shown, and up to three months overdue, that
nobody has placed), **Hold**, **Customer pick-up / courier**, then one per weekday, Monday to
Friday of the week shown and the next. A day lists its notes, its delivery trips (truck, pallet
spaces used of the truck's, driver, BOLs) with the order lines planned on each, then the
deliveries planned for the day with no trip yet.

A card is a delivery schedule row (an order line, or one call-off instalment) with its place:
`delivery_board_places` keeps the lane, the day and the card's place in its lane's order per
line and instalment (a card in Unscheduled that nobody put in order has no row). A line on a trip shows on the trip's day
whatever its place says. `moveDeliveryCard` moves one: onto a trip it plans the line onto it
(`TripService.planLines`, so the whole line goes, every instalment); anywhere else it takes the
line off its trip. A line on a trip that has left can't move. The browser asks which trip when a
card is dropped on a day that has planned trips (or makes a new one with `createTrip`); a drop
on a trip or on "No trip yet" says which already. Each card also has **Move to…**, and **Add to
trip…**, which lists every trip still to go out on the days shown.

Unscheduled is beside the strip of lanes, not in it, and each lane scrolls on its own
(`LANE_LIST`), so a card and the trip it goes on are on screen together however many cards wait and
however far the day is. The strip opens on today (`useOpenOnToday`).

A card whose order has other lines still to ship says "Line 1 of 3 on the order"
(`orderLineIndex`, `orderLineCount`: open lines with something left to ship, by line number,
wherever their cards are), and shows the order's special instructions.

Trips are named as staff say them (Trello card 76): `dayNo` numbers a day's delivery trips by
departure (no time first, then by trip number), "Trip 1", "Trip 2", with RT-… beside.
**Add trip** at the top of each day makes one in two clicks: a trip on one of our trucks
(`createTrip`; trucks with no trip that day listed first, the truck's usual driver), or a
**courier trip**. A trip's ⋯ menu changes its driver (`updateTrip`) or deletes it while planned
(`deleteTrip`). A card's ⋯ menu has a **Trip** picker listing its day's planned trips and
courier trips (its due day while it is on no day), which moves it with `moveDeliveryCard`
without the Move dialog.

Courier trips (`delivery_courier_trips`, `saveCourierTrip`, `deleteCourierTrip`) belong to the
board alone: a day and an optional carrier name, numbered "Courier 1", "Courier 2" by when they
were added. They have no truck or driver of ours, so they are not `trips` rows and never reach
the trips board, a load or pick list, the route estimate or driver mode. A card goes on one
through `moveDeliveryCard`'s `courierTripId` (`delivery_board_places.courier_trip_id`); this
takes the one delivery (line and instalment), and takes its line off any truck trip. Deleting a
courier trip leaves its deliveries on the day. The **Customer pick-up / courier** lane stays for
customer pick-ups and courier work not yet given a day.

**Trips** (`/trips/schedule?view=trips`; Trello card 79) is the same board data laid out by
trip for the week shown (the board's first five days): a **Not on a trip** column (deliveries
planned for one of those days with no trip, and unplaced ones due by Friday), then each day's
trips side by side, our trips then courier trips, each headed with its name, day, truck, driver,
pallet spaces used and status. Cards drag between columns through the same `moveDeliveryCard`;
a drop on Not on a trip keeps the card on its day, off its trip. A trip that has left is locked.

**Order in a lane** (Trello card 75): cards sit in each lane in the order staff drag them into,
the same for everyone. `delivery_board_places.sort_order` holds a card's place in Unscheduled,
Hold, Customer pick-up / courier, a day's "no trip yet" or a courier trip, each a lane of its
own (low first; null, nobody has ordered it, sorts after by due date). On a trip the order is the trip's own, `trip_order_lines.seq`,
which the trips board, the trip sheet and `getTrip` already follow; the board shows it, and
reordering a trip's cards rewrites it (a planned trip only; its BOLs keep `trip_stops.seq`,
set on the trips board). A card's `position` is whichever applies. `orderDeliveryLane` takes a
spot and its cards top first; `moveDeliveryCard` takes the same list as `order` for a card let
go among a lane's cards. Either way the listed cards take the places they held, rearranged
(`lanePositions`), so cards a filter hides keep theirs among them. A card moved without an
order goes last (in Unscheduled, back among the unordered); one that stays put keeps its place.
Items carry a `kind` (`delivery`, `stop` or `note`), so stops and notes share a lane's order.

**Stock filter** (Trello card 74): the board's Stock filter (All / Ready (enough stock) /
Short) is the table's `stock` search parameter, applied in the browser on each card's
`covered` (stock on hand covers what is still owed), so lane counts follow it and a reorder
still lists every card. The Trips tab follows it too, and shows each trip's cards in the
trip's order; dragging a card onto another in a trip column reorders the trip as on the board
(the Not on a trip column mixes days, so it has no order to drag into).

**Sideways scroll** (Trello card 73): the lanes' strip hides its own scroll bar, which sat
under the tallest lane, and shows two synced copies, pinned under the app's top bar and at the
bottom of the screen (`PinnedScrollStrip`). The Trips tab's columns scroll the same way.

Notes (`delivery_board_notes`, `saveDeliveryNote`, `moveDeliveryNote`, `deleteDeliveryNote`)
are short free text in Hold, Customer pick-up / courier, on a day, or on one of the day's trips
or courier trips (`trip_no`, `courier_trip_id`; a deleted trip leaves the note on its day).
Since Trello card 81 they are cards in the lane's order: `sort_order` shares the numbers of the
cards and stops where they sit (on a trip, `trip_order_lines.seq`, so a trip's lines and notes
are one order), order items carry `kind: "note"`, and `moveDeliveryNote` takes an `order` as
`moveDeliveryCard` does. A note nobody has put in order (`position` null: a new one, one moved
without an order, or one from before) sits at the top, and on a day with trips heads the day.
A trip that has left takes notes but not a new order. Each note has a colour from a fixed
palette (`DeliveryNoteColour`: yellow, the default, green, blue, pink, purple, grey), set when
it is added or from its menu. Moving needs `despatch.edit`; the board, `despatch.view`.

**Send to Google Maps** (Trello card 82): each trip on the Board and Trips tabs has a map
button with its directions, built in the browser from `DeliveryBoardTrip.route` (the trip's
`tripRoute`, so its planned lines in the board's order, then its stops) and each courier trip's
from `DeliveryBoard.courierRoutes` (its deliveries' ship-tos in its order, ending at the last).
Stops with no address are listed as skipped. Stops that are not deliveries (quick pick-ups and
drop-offs, PO pickups) are cards too: see "Board stops" below.

**Tags** (Trello card 78): staff keep the list (`delivery_board_tags`: name, colour, and
whether it means a blind shipment or a part of the day; `listDeliveryTags`, `saveDeliveryTag`, `deleteDeliveryTag`)
from **Tags** above the board or a card's tag menu. Rush, Morning and Blind ship to start;
removing a tag takes it off every card. `setDeliveryCardTags` ticks and unticks a
card's (`delivery_board_card_tags`, per line and instalment). It is sent only what changed, never
the whole set, and the menu sends its ticks in turn (`useSaveInTurn`), so no tick is lost to
another made at the same moment, by the same person or someone else. Cards labelled Rush before tags kept
it as the Rush tag.

**Appointments** (card 78) replace the Appointment label: `setDeliveryCardAppointment` keeps a
time (`starts_at`), a window (`starts_at` to `ends_at`) or neither ("Appointment (time not
set)", what the old label became), with a short note, in `delivery_board_appointments`. The
editor shows the customer's usual delivery window as a hint and starts a window from it.

**Print BOL** (card 80). Before goods ship, a delivery's BOL is its draft note
([despatch-drafts.md](despatch-drafts.md)): the board shows the open draft a card is on
(`bolDraftNo`, matched as Shipping's "despatch note not printed" report matches) and when it was
last printed. A card on no draft has **Print BOL**: a short dialog makes the draft with
`createDraftDespatch` (the card's quantity and pallets, its day or today, its trip if planned,
and the other deliveries to the same customer and address on the same trip or day ticked to go
too; blind by the [one rule](#from-the-board-to-the-driver)), then opens the draft
note's print page. A card on a draft has **Print BOL**, or **Reprint BOL** once printed. The
print page's `back` search param holds the board's address: **Print** records the print
(`markDraftDespatchPrinted`, `draft_despatches.printed_at` / `printed_by`; needs
`despatch.edit`, so read-only staff print without recording) and returns there, as does
**Delivery board**; the board puts its scroll position back. The real BOL is made when the
draft is confirmed on Shipping, and the card leaves the board once the line has shipped.

Code: `packages/domain/src/DeliveryBoard.ts`, `apps/server/src/transport/DeliveryBoardService.ts`,
`apps/web/src/components/trips/delivery-board.tsx`, `apps/web/src/components/trips/delivery-trips-tab.tsx`
(tags, appointments and Print BOL in `delivery-card-tags.tsx`, `delivery-card-appointment.tsx`,
`delivery-card-bol.tsx`; the menu that moves a shipped BOL in `move-stop-menu.tsx`).

### From the board to the driver

What the board says of a delivery reaches whoever makes its BOL, the truck and the driver, by one
rule in `packages/domain/src/DeliveryPlan.ts` (server and browser use the same functions):

- **When.** `deliveryPlanOf` takes the customer's usual window and the marks of the deliveries
  going together: an appointment's window wins, else the part of the day a tag stands for (a tag's
  **Morning** or **Afternoon**, `delivery_board_tags.delivery_window`), else the usual window,
  which also stays when it already falls inside the tag's. With several appointments the earliest
  counts, with every note.
- **Blind.** `startsBlind`: a delivery tagged blind, or an address that always ships blind, starts
  the BOL blind, whether it is made with Ship, Print BOL, on Shipping, from a trip or by an
  assistant. Staff can still untick it. A delivery tagged blind to an address with no name is
  refused (`BLIND_TAG_NEEDS_ADDRESS`), since its BOL would carry our name. Tagging a card blind
  after its draft was made makes the draft blind, and to be printed again.
- **Kept on the BOL.** `despatch_notes.delivery_window`, `appointment` and `board_tags` hold it as
  the BOL was made, since its card leaves the board. A window changed on the BOL by hand drops the
  appointment. An order line planned on a trip with no BOL yet reads the board as it is now.
- **Where it shows.** The trip's card, the drop list, the pick list's planned lines and driver mode
  show the time and the tags; the BOL and draft BOL print the time only, since the receiver keeps
  them. The estimated arrival counts as late against the same window.

### Left from earlier days

Each day's board starts empty, so a load or a truck from the day before could go out of sight at
midnight. Today's day board and the delivery board say what earlier days left behind, a line a day
with a link to it ("From 12/31/26: 3 loads not on a trip, 2 trips still out, 1 trip not started"; `TripBoard.left`,
`DeliveryBoard.left`, read by `leftBefore` in `earlierDays.ts`):

- **Loads not on a trip**: BOLs shipped that day on our own truck that never went on one, with no
  delivery and no signed copy, up to 14 days back (`LEFT_LOADS_DAYS`; an older one is taken as
  delivered). They are counted, not listed among today's: Plan the day would take them all. One that
  came back or was taken off a trip is in today's list already, so it isn't counted.
- **Trips still out**: trips of that day not back, however long ago.
- **Trips not started**: trips planned for that day that never left, with a stop on them, however long
  ago. The office moves their BOLs to another trip or deletes them.

### Shipped, not on a trip

A BOL that comes off a trip after it shipped (taken off, moved with `moveTripStop`, its trip
deleted, or replaced by Plan the day) keeps the trip's number and day
(`despatch_notes.off_trip_no`, `off_trip_date`). Until it is on another trip, delivered, or has a
proof of delivery (uploaded, or its signed copy on file), it waits under Waiting for a trip on every day from its ship date or that trip's
day, whichever is first, and in "Shipped, not on a trip" above the delivery board. Before this it
showed only on its ship date, so one planned for tomorrow vanished from both days.

**Add to trip** and **Move** put it on any planned trip from today on (`moveTripStop`), as its last
stop. Nothing on the BOL or its invoice changes, so nobody has to change the ship date, which is
also the invoice date, to get goods onto another day's truck. The board lists the BOLs already
shipped on each trip, with the same menu.

## Driver mode

A driver's phone opens RL One at Driver mode (`/driver`), on the whole screen, sized for a
phone (375 px wide) first.

- **Signing in.** Each driver signs in on their own phone with their own @rlpackaging.ca
  Microsoft account, the way operators do on the shop floor ([auth.md](auth.md)). An admin
  gives the account the **Driver** role, and Setup > Transport puts the same email on the
  driver, which is how RL One knows whose trips to show. A driver's home page is Driver mode.
  Despatch staff (`despatch.edit`) can open it too, pick any driver and record a delivery on
  their behalf, for a driver whose phone is flat; the trip card's "Driver view" opens it for
  that trip's driver and day.
- **What a driver sees.** The Driver role holds `deliveries.drive` and `contacts.view`, and
  nothing else: their own trips for the day, in stop order, with each stop's address, phone,
  who to ask for there, delivery window, call-ahead note and delivery instructions, pallets and weight. No prices,
  no other screens. "Navigate" opens Google Maps to the stop, "Call" rings its phone, and the
  call-ahead tick is the same one the office sees on the trip.
- **Over midnight.** A trip that is out stays on the phone until it is done, whatever the date: today
  has the trips of earlier days still out, first, saying which day each is from. One of an earlier day
  that never left ("from 12/31/26: not started") stays too, until it is done or the office deletes it,
  empties it or gives it to another driver: nobody may have marked it out. It keeps one just
  done for the 30 minutes its deliveries can be changed (`tripsToDrive`). The phone asks for
  "today" and RL One says which day that is, so the screen stays the same one at midnight and a
  form that is open stays open. It says a BOL has come off its trip only when the trip is there without
  it or has gone from its own day (`saysOffTrip`). A time on another day than the trip's has its
  date, here and on the day board.
- **A phone with a wrong clock.** A delivery is stamped by RL One's clock: the phone sends when it
  was recorded and when it is sending it (`capturedAt`, `sentAt`), and RL One takes the time between
  the two off its own clock. So one sent at once is stamped now, and one that waited for a signal
  is stamped as long ago as it waited, even on a phone that is hours out. The receipt says the same
  time once the phone has loaded a day (`DriverDay.now`). When a record reached the office more than
  15 minutes after it was signed, the BOL says when.
- **At the door.** The driver records who received it, whether it was all good, short,
  damaged or refused (anything but all good needs a note), a finger signature, a photo if
  they want one, and the phone's location if it gives one. The phone draws these onto one
  JPEG receipt, and a second, smaller one for the customer: the BOL number, the customer's
  PO, when it was delivered, who received it and the signature, without the photo, the
  location, the note or who drove.
- **Counts.** On a short load the driver can say how many of each line arrived, and on any
  delivery how many empty pallets came back ("Quantities and empty pallets").
- **Proof of delivery.** The receipt becomes the BOL's proof of delivery
  (`delivery-<despatch>.jpg`), unless someone has already uploaded a signed scan by hand,
  which is kept. The BOL shows who received it, the outcome and the note. The trip
  goes out with its first delivery, and is done when every stop has one; a trip with
  deliveries can't go back to planned.
- **No signal.** A delivery made offline, or whose send gets no answer within 20 seconds, is
  kept on the phone and shows as "waiting to send". It goes by itself when the phone is back
  online (and every 30 seconds), or with "Send now". Each delivery carries a key, so one that
  arrives twice is recorded once. One the server refuses (the stop came off the trip, say)
  stays on the phone with the reason, for the office to sort out, and its stop is still to do.
- **Blind loads.** A stop on a blind BOL (`TripStop.blind`) says so to the driver, and to say neither RL
  Packaging nor the customer. It goes by its consignee, and the form the receiver signs on names
  the paper "Packing slip" and the goods by description, as the blind BOL does
  (`components/driver/receipt-lines.ts`). The office's receipt keeps everything.
- **Opening it with no signal.** The day's stops are kept on the phone, and so are driver mode's
  page and files (`apps/web/src/lib/driver-page.ts`), each time it loads. The service worker
  (`apps/web/public/sw.js`) opens them when the server can't be reached, or has not answered in 6
  seconds, at `/driver` and, for someone whose home it is, at `/`. A line at the top says there is
  no connection, when the stops were loaded, and that what is recorded will be sent. Signing out
  deletes the page and the stops, never a signed delivery.

Code: `packages/domain/src/DriverMode.ts` (contract), `apps/server/src/transport/DriverService.ts`,
`apps/web/src/components/driver/`, migration `20261229010330_driver_mode.sql`.

### Not delivered

A load that could not be dropped (nobody there, the site closed, out of time) comes back to the
plant, and its BOL needs another trip. That is **Not delivered**, not **Refused**: a refused load
was offered to someone, who signed.

- **Who says so.** The driver, with **Not delivered** on the stop and a reason (a usual one to tap,
  or typed); it waits on the phone without signal, like a delivery. Despatch staff
  (`despatch.edit`) do it from driver mode, the trip's card once it has left, or the BOL from its
  trip's day on.
- **On that trip** the stop stays, marked Not delivered with the reason, and counts as done, so
  the trip can finish.
- **The BOL is free** for another trip. It is under Waiting for a trip on every day from the day it
  came back, and in "Came back undelivered" above the delivery board, until it is on one. On the
  next trip the stop says which trip it came back from and why. The shipment and its invoice stand
  as they were, with a warning on the invoice (below); if the goods aren't going again, cancel the BOL or record a return as usual.
- **Delivered after all.** While the BOL is on no other trip, the driver can still deliver the stop
  (**Deliver after all**). The attempt stays on record. Once it is on another trip or has been
  delivered, the stop says where it went (`TripStop.wentAgain`) in place of the button, and a form
  already open can't be confirmed: a load is delivered on one trip only.
- Nothing is emailed to the customer. Those watching the BOL or its order are told
  ([notifications.md](notifications.md)).

### Changing a delivery

A record made by mistake (the wrong stop, name or outcome) can be put right. The outcome, who
received it and the note change; the signature, the times and the place stay as captured.

- **Who.** The driver who recorded it, with **Change delivery** on the stop, for 30 minutes after it
  reached the office (`DRIVER_CHANGE_MINUTES`). Despatch staff (`despatch.edit`) at any time, there
  or with **Correct delivery record** on the BOL.
- **Nothing is overwritten.** The record as it was is kept, with who changed it, when and why, and
  is listed on the BOL under Earlier records.
- **Changed to Not delivered**, the BOL waits for another trip. The receipt signed on the phone
  moves to the old record and stops being the proof of delivery; a scan uploaded by hand stays.
- **Not once it is going again.** The record can't be changed to a delivery while the BOL is on
  another trip: take it off that trip first.
- **No email goes out on a change.** The BOL says so when the customer was already emailed.

The delivery that stands is the BOL's row in `stop_deliveries`; attempts and earlier records are
rows in `delivery_history`. Neither needs a trip, so a delivery by a carrier or a pickup is
recorded the same way (below; `DeliveryRecords.sign` and `fail` take a null trip). A failed stop
points at its attempt (`trip_stops.not_delivered_id`), and only the others must be unique per BOL.

Code: `apps/server/src/transport/DeliveryRecords.ts`,
`apps/web/src/components/delivery/delivery-record-dialogs.tsx`, migration
`20270210033104_not_delivered_and_changed_deliveries.sql`.

### Recording a delivery from the office

A BOL that goes by carrier, or that the customer picks up, is on no trip, so no driver records it.
**Record delivery** under Proof of delivery on the BOL does (`recordDeliveryWithoutTrip`,
`despatch.edit`), with the same outcomes: all good, short, damaged, refused or not delivered. It
takes when it happened, who received it (optional for a load that was refused, as nobody did), a note (needed for anything but all good), the counts
below, and a scan or photo of the signed BOL if there is one.

- **A pickup is signed on screen.** The customer signs with a mouse, finger or pen; the receipt
  drawn from it becomes the proof of delivery, unless a scan is there or is added.
- **Nobody is emailed.** The owner's rule emails our own trucks' deliveries only.
- **A drop-ship too.** The supplier delivers it, so the office records it here even when the BOL says
  our truck.
- **Not for our own truck.** A BOL that goes on our truck is recorded on its trip, by its driver or
  by the office in the driver's place. With no trip it is refused: put it on one, or change how it
  goes.
- **Correct delivery record** changes it afterwards, as any other.

### Quantities and empty pallets

Both are optional, in driver mode, in Record delivery and when a record is corrected.

- **How many arrived.** On a short delivery, each line of the BOL has a box for how many came. A
  line left blank came in full, or nobody counted. They are kept with the record
  (`stop_deliveries.short_lines`) and shown on the BOL; stock, the order and the invoice don't
  change, since a return or credit note does that.
- **Empty pallets collected.** Counted by size, for the sizes RL stocks
  ([empty-pallets.md](empty-pallets.md)). They go into stock when the delivery is saved, at $0 like
  pallets added by hand, with the reference "Collected on BOL …". Correcting the count moves stock
  by the difference; changing the record to Not delivered takes them off again.

### Deliveries with a problem

A delivery that was short, damaged or refused, or a carrier or pickup load that was not delivered,
stays open until someone deals with it. One definition (`DELIVERY_PROBLEM` in
`apps/server/src/transport/deliveryProblems.ts`) feeds everything here. A load that came back on
our own truck is not one: it waits on the delivery board for another trip.

- **Dealt with** by a customer return on the BOL that is credited or marked as needing no credit
  (below), by a credit note on its invoice raised after the delivery, by lowering what its pending
  invoice bills (`updatePendingInvoice`, with why; it can be corrected until it is issued, up to what
  shipped), or by **Nothing more needed** on the BOL with a reason (`resolveDeliveryProblem`,
  `delivery_problem_resolutions`), which can be opened again. Voiding the credit note or
  cancelling the return opens it again too, and so does correcting the outcome or the quantities
  after someone closed it.
- **A refused or undelivered load stays open while its invoice still bills any of it**, the pallets
  usually: crediting the goods alone doesn't close it (`stillBilled`). A return marked as needing no
  credit, or Nothing more needed, does.
- **A complaint** can be raised from the BOL's note about it, with what went wrong as its notes. It
  records what the customer said and doesn't close the problem.
- **The queue.** "Deliveries with a problem" under Waiting on you counts the open ones for staff
  with `despatch.edit`, `orders.edit` or `invoices.issue`, and opens BOLs filtered to them.
- **Who is told.** The customer's rep and whoever entered the order, as a **Problems** notice.
  Whoever watches the BOL or its order hears of it as a change to a record they watch. With none of
  them, everyone with the Sales or Order desk role is told ([notifications.md](notifications.md)).
- **The invoice warns.** While it is open, the invoice's page and panel and the Issue and Post
  dialogs name the BOL and say what went wrong. A load that came back on our own truck and is still to
  go again warns there too (`goesAgain`), though it is not in the queue: its invoice would bill goods
  nobody has. Nothing is blocked: accounts decide.
- **The order says what is owed.** While a load of it was short, refused or not delivered and nobody
  has dealt with it (`SalesOrder.undelivered`), an order that shipped in full reads "Shipped, not all
  delivered", and says load by load what arrived and what is outstanding. Its status in the order book
  stays Complete: everything shipped.

### Not delivered yet

An invoice is raised when the BOL is made, so a pending one often bills goods still on their way. Its
`notDelivered` says what nobody has recorded yet (`INVOICE_NOT_DELIVERED_JSON` in
`deliveryProblems.ts`, `notDeliveredText` in the domain): a trip that has not left, is out or is done
without a word; no trip; a pickup not collected; a carrier's load with no delivery or signed copy; or a
supplier who has not delivered. The Issue window says it, and blocks nothing. It is null once a delivery
or signed BOL is recorded, or when a delivery problem says more.

### Shipped direct

Goods a supplier takes straight to the customer leave no trace here but the PO's receipt.
`direct_arrivals(despatch_no)` shares what was received on the line's drop-ship PO over its BOLs, oldest
first.

- **Billed for what arrived.** Once the PO line is closed (received complete, completed, cancelled) with
  less received than shipped, the pending invoice is lowered to it, with an amendment that names the PO
  (`billArrived`); a cancelled receipt raises it again. An issued invoice never changes: the BOL becomes
  a delivery problem ("Supplier sent 800 of 1000 on PO …") until it is credited. While the PO is open, or
  closed with no receipt at all, nothing is changed and the invoice only says so. A figure somebody typed
  lower stays.
- **No more than was delivered.** After the PO is closed, a BOL can ship direct only what the supplier
  delivered and no BOL has shipped yet.
- **The supplier has to have the order.** Shipping direct on a PO nobody sent is refused until whoever
  ships says the supplier has it (`supplierHasOrder`).
- **No trip.** A BOL all of whose lines ship direct is not ours to drive: it never waits for a trip and
  can't be put on one. Its delivery can be recorded from the office.

### The address a load went to

A BOL names its delivery address by id, so a change would rewrite where old loads went. Triggers on
`delivery_addresses` and `customers` (`keep_bol_address`) copy the old address onto every BOL that has
gone (`bol_has_gone`) as the change is made: shipped before today, on a trip that left, delivered (by
us, a carrier, or a supplier whose drop-ship is booked as received) or signed for. Its page, paper,
customs invoice and customer invoice read that copy (`despatch_notes.kept_address`, with its place
on the map in `kept_location`); BOLs still to go follow the change, address and place together.

**A trip's stop keeps its own copy** (`trip_stops.sent_address` and `sent_location`), made the same
way once its truck has left or the load came back. The stop's address, pin, **Navigate**, the trip's
Google Maps link, kilometres and times all read it (`STOP_SHIP_TO`, `STOP_LOCATION`), so a driver
never reads one address and is sent to another, and a finished trip is not timed again. It is the
stop's, not the BOL's: a load that came back can go to the new address on its next trip while the
trip it came back from stays as it was. Putting another pin on the same address counts as a change;
only an address that had no place yet can still be put on the map for a truck that is out.
**Back to planned** drops the copies, as the truck did not leave.

### Signed copies still missing

`PROOF_STATUS` (`apps/server/src/despatch/proofStatus.ts`) says where each BOL's proof of delivery
stands: uploaded, on file on paper, missing, or not needed because the BOL is cancelled or the load
was refused or came back. The queue, the BOLs list's filter and its column all read it.

**Signed copy on file** (`setProofOnFile`) marks one BOL, or many ticked in the list, as kept on paper,
with who and when. The goods arrived, so the BOL waits for no trip (`signedAtSql`) and counts for
[on time](sales.md#moved-dates), unless it came back undelivered since. It is not a file: an invoice that needs the signed BOL still waits for one. **Upload
signed BOLs…** takes many scans at once and matches each to the BOL number in its name
(`apps/web/src/components/despatch/proof-files.ts`); a BOL that has a proof is never overwritten there.

### Returns to credit

Recording a return puts the goods right, not the money. Until a credit note is on it, or someone
with `invoices.credit` says why it needs none (`setCustomerReturnNoCredit`), a return:

- is counted under "Returns to credit" for accounts, managers and admins, which opens Customer
  returns filtered to **To credit** (`RETURN_TO_CREDIT` in
  `apps/server/src/despatch/returnsToCredit.ts` is the one definition);
- keeps its BOL's delivery problem open, if it has one, and that can't be closed another way;
- shows on the invoice that bills the goods, and on the Issue and Post dialogs.

Recording one tells the Accounts role (or, with nobody in it, everyone who can credit) as a
**Problems** notice. Voiding the credit note brings the return back.

Taking a return's goods off the BOL's invoice while it is pending settles the return without anyone
saying so (`settleReturnsTakenOff`, `customer_returns.taken_off_invoice_id`), and it can't be credited
as well. Oldest return first, and only a return whose goods are all off; what the invoice was lowered by
before the return was recorded doesn't count. Raising the quantity again puts the return back, before
issue or, on an amended invoice, after. A refused load settled this way stays a problem while its
invoice still bills anything, such as the pallets.

With **Ship them again** the order line reopens and the next BOL bills the goods a second time. The
invoices of later BOLs for that line then warn that they bill the goods again, naming the return,
until it is credited. The warning never stops an invoice: accounts decide.

### Ready for pickup

A BOL the customer picks up has **Ready for pickup** (`setReadyForPickup`, `despatch.edit`) until
its delivery is recorded. It records who marked it and when, and tells the same people as above and
the watchers. RL One then shows a message for the customer: the PO, the lines, the pallets and
weight, the BOL number and RL's address. Marking it emails the customer nothing: someone presses
**Send email** there (`emailPickupReady`, [email.md](email.md), "Documents staff email"), or copies
it. Changing the BOL to
another delivery method clears the mark.

**Pickups waiting** on the dashboard counts the ones marked ready with no delivery or proof
recorded (`PICKUP_WAITING`, `apps/server/src/transport/pickups.ts`). The BOLs list filters to them
and says how long each has waited.

Code: `DriverService.recordWithoutTrip`, `apps/server/src/transport/DeliveryFollowUps.ts`,
`apps/web/src/components/delivery/`, `apps/web/src/components/despatch/delivery-problem.tsx` and
`ready-for-pickup.tsx`, migration `20270210072112_delivery_problems_and_pickup.sql`.

### Emailing the proof of delivery

The owner's decisions of 2026-12-29 ([departures.md](departures.md), "The customer is emailed
the proof of delivery, from our trucks only"):

- **Customers switched on.** A customer's **Email proof of delivery** (the customer's edit
  sheet, Delivery section; off by default, `customers.email_proof_of_delivery`) decides
  whether it is ever emailed. Nobody else is.
- **Our trucks only.** Only a delivery confirmed in driver mode is emailed, including one
  despatch staff record when they cover for a driver. A carrier's signed BOL uploaded as a
  scan is never emailed.
- **The signature, never the photo.** The email attaches the customer's copy the phone drew
  (the BOL, PO, ship-to, the goods with what was short, when and who signed; a blind load's names only
  what its packing slip does; `proof-of-delivery-BOL-<despatch>.jpg`), never the receipt, which can hold the driver's
  photo. A delivery queued on a phone before it drew a customer's copy has none, and is never
  emailed.
- **By itself only when all good.** Once an all-good delivery is saved, and after the phone
  has its answer, RL One emails the customer (`afterCommit`, so a mail that fails never
  holds up or undoes the driver's confirm). The same delivery sent again from the phone's
  queue emails nothing more, and neither does one recorded again once an automatic email went
  out. A short, damaged or refused delivery is not emailed by itself: the BOL's **Email proof
  of delivery** (`despatch.edit`) sends it once the office has spoken to the customer, and
  sends an all-good one again. The button is not offered for a carrier's scan.
- **Who it goes to.** The delivery address's contact email, else the order's contact: who placed
  it (**Ordered by**), else the contact on the item ordered (the spec's contact). With none, nothing is sent and the BOL says "Proof of delivery not emailed: no
  email address".
- **Who gets the replies.** One sent from the BOL's button copies whoever pressed it, and the
  replies come to them. One RL One sends by itself copies nobody and takes replies at orders@.
- **What it says.** Subject "Delivered: your PO <PO> (BOL <no>)", or "Delivered: BOL <no>"
  with no PO. Plain text: delivered on MM/DD/YY at the time, received by whom, the lines and
  quantities, and RL Packaging's closing. No prices, costs, notes, staff names or photo.
- **The record.** Each email and each attempt is an `email_sends` row (`document_type`
  `despatch`, `automatic` when RL One sent it by itself), listed on the BOL under Proof of
  delivery ([email.md](email.md)).

Code: `apps/server/src/despatch/ProofEmails.ts`, `DriverService.record`,
`apps/web/src/components/despatch/proof-of-delivery.tsx`, migration
`20270210000556_proof_of_delivery_emails.sql`.

## Freight

The old system can add a delivery charge (freight) to a despatch's invoice for accounts that
tick **Apply Delivery Charge**. RL One has the same mechanism on shipments, switched off until the owner
decides how RL Packaging charges freight (go-live questionnaire A14, D3;
[quote-to-invoice-gaps.md](quote-to-invoice-gaps.md) 6.5 and decision 2).

**Setup > Freight** (`/setup/freight`, `setup.view` to see, `setup.edit` to change) holds one
setting, **How freight is worked out**:

| Method | The freight line |
| --- | --- |
| No automatic freight (the default) | None. Nothing changes on any invoice. |
| Delivery code price | The price of the delivery code on the delivery address, else the account's (Setup > Codes, PCKm017). |
| Zone of the delivery post code | The price of the zone the delivery post code is in (the post codes below), else the address's own zone. A post code with its own price uses that (PCKm020, PCKm027). |
| Default delivery cost per pallet | The despatch's pallets times the default pallet cost: the double wall cost when any item is double or triple wall, else the single wall cost (PCKm019). |
| Zone rate card | The rate card's standard rate for the zone and the despatch's pallets (below). |

An order that already bills freight as a charge (one whose description starts "Freight", or whose charge item is the one for freight) gets none
from any method.

A load whose freight terms are Collect or Third party gets none either: somebody else pays the carrier
(`othersPayFreight`). Freight can be billed on one by typing it, with why (`freightReason`, on the BOL and
in its history); so can keeping it when **Change delivery** moves a load with freight to those terms.
The Issue window names every pending invoice that bills such freight, and why if anyone said
(`freightOthersPay`), whenever it was raised.

A delivery code, zone or post code price is per the unit it is priced in: per pallet uses the
despatch's pallets, per weight its gross weight, per volume its volume, per quantity what
ships, and a lot unit (or no unit) is charged once per despatch. A despatch is weighed in pounds
and measured in cubic feet, converted to the price's unit (kilograms, tons, tonnes, litres). When
something it needs is missing (no pallets entered, no delivery code, a zone without a price) there
is no freight, and the despatch dialog says why. Pallets typed on only some lines count as missing
there; once shipped, the BOL counts the stock pallets of the lines left blank and is charged for
all of them.

The page also keeps the **default delivery costs** (single and double wall pallet cost,
how many stack on a pallet, and the standard pallet size; the costs are blank without
`prices.view`) and the **delivery post codes**: a Canadian postal code or US ZIP code, or the
start of one ("V5A" with *every post code starting with it* covers V5A 1A1), mapped to a zone,
with an optional price of its own and a colour for the schedules. Post codes are stored upper
case without spaces; an exact code wins over a prefix, and a longer prefix over a shorter one. A
post code's colour highlights its rows on the delivery schedule, the schedule by day and the
collection schedule (a tint and a stripe down the row's left edge; on the schedule by day a
row covered by stock keeps its own tint and shows the stripe alone). The delivery schedule's
zone is the delivery address's, else the zone its post code maps to, else the account's.

**On the despatch.** The despatch dialog shows the proposed freight line (description, amount
and how it was worked out) before the shipper confirms; **Change freight** types another
amount or description and **Remove freight** leaves it off (`proposeDespatchFreight`;
`createDespatch` `freight`). The freight goes on the despatch's invoice as a charge line, taxed
like the rest of the invoice. Until the invoice is issued, **Change freight** on the BOL page
changes it, removes it, or works it out again from the current settings
(`setDespatchFreight`); after that a credit note or manual invoice corrects it. Only accounts
with Apply Delivery Charge get automatic freight; staff can type freight for any despatch.

Code: `packages/domain/src/Freight.ts`, `apps/server/src/freight/FreightService.ts`,
`apps/web/src/components/freight/`, migration `20270101090000_freight.sql`.

### The zone rate card

Setup > Freight's **Freight rate card** (`freight_zones`, `freight_zone_rates`) says what a delivery
to a zone costs, in Canadian dollars. A zone (Setup > Codes) has rates per pallet or per trip, from a
number of pallets up, for standard, heavy and rush deliveries, and a minimum. **Fuel on the rate
card** is a % on top of all of them. The amount is `zoneFreight` in
`packages/domain/src/FreightRates.ts`:

    the rate of the row the pallets fall in, × pallets when it is per pallet
    at least the zone's minimum
    + fuel %

An address is in the zone of its post code (the delivery post codes), else the zone its **city** is
listed in, else the zone on the address or account. A city is in one zone, matched without case,
spaces or punctuation. A service left blank is not offered, and the screen says so.

Freight is proposed from the card, never added by itself:

- **On a quote**: a delivered price ([quoting.md](quoting.md), "Freight from the rate card").
- **On an order**: **Work out freight**, on order entry's charges and on Edit charges, takes the
  pallets of the lines (from the items' pallet quantity) and the service, and adds a charge staff
  can change, billed as the charge item for freight. A US$ order's is converted at the order's rate
  (`proposeFreight`).
- **On a shipment**: only with the method above set to Zone rate card.

The card is all prices, so staff without `prices.view` get none of it and can't change it.
Migration `*_quoting_follow_ups.sql`.

### The owner's choice

RL One adds no freight until someone picks a method. The owner needs to say:

1. **Does RL Packaging charge freight on the invoice at all,** or is it in the box price, or
   billed some other way? If not on the invoice, leave the method at *No automatic freight*.
2. **If it does, how is it worked out:** a flat price per delivery area (*delivery code*),
   a price for the zone a post code falls in (*zone*), a rate by zone and pallets (*zone rate
   card*), or a cost per pallet (*default delivery cost*)? Then fill in those prices (Setup > Codes for delivery codes and zones,
   Setup > Freight for post codes and pallet costs) and tick Apply Delivery Charge on the
   accounts that pay it.
3. **Who pays for which deliveries:** should customer pickups or collect freight terms ever
   be charged? RL One charges whatever the method gives for a ticked account, whatever the
   delivery method; the shipper removes it where it does not apply.

## Collection trips

Delivery and invoicing > Collection trips (`/trips/collections`, `listCollectionTrips`) is
the old system's Collection Trips (PCKm031): runs on our own trucks to fetch purchase order
lines from suppliers. A collection trip is a trip like a delivery trip, not a second
transport system: the same trucks and drivers, numbered RT-… with the delivery trips, and
planned, out or done. The delivery screens (day board, all trips) show only delivery trips;
driver mode shows the driver's collection trips too, and Plan the day leaves out a truck on a
collection trip that day.

- **A collection trip** has a day, a truck, a driver (the truck's usual one unless changed), a
  departure time and notes. What it carries is PO lines in collection order, each from its
  PO's supplier address (else the supplier's own). Only a line with something left to collect
  goes on one.
- **What a trip collects.** Each line on a trip has a quantity: all that is left to collect
  unless set by hand on the trip's page ("collect 600 of the 1,000"). What is left to collect
  is the line's quantity less what it has received or what other trips have collected,
  whichever is more, so goods collected but not yet booked in are not fetched twice. When the
  trip collects the line (the driver's Collected, or the trip done) it records what it
  collected: the driver can say they collected only part, else it is the trip's quantity.
- **A line on several trips.** A line is on at most one trip that has yet to collect it. Once
  a trip has collected part of it, the rest goes on another trip from the schedule, which
  shows "collected part; N left" beside the earlier trip. Each trip keeps what it collected,
  and the trip's page says which other trips the line is on. The line becomes **Collected** on
  the schedule only once nothing is left to collect.
- **The load.** A line takes its pallet types' total when it has any (the old system's PCKm031p:
  how many of each pallet type, from Setup > Codes), else the pallets set by hand on the trip,
  else the trip's quantity over the bought item's pallet quantity, at least one. The trip
  shows its pallets against the truck's (red when over), how many suppliers it calls at, and
  the area (ft²) of board or blanks it fetches. Weight is not counted: PO lines carry none.
- **Planning.** A line goes on a planned trip from its row on the collection schedule
  (the old system's PCKm031s), at the end; the trip's page reorders its lines, sets the
  quantity to collect, pallets and pallet types, and takes lines off.
- **Status.** Planned: it can change. Out: the truck has left and the trip is locked; back
  to planned to change it. Done: the truck is back, and every line on it is collected: each
  records what it collected, and becomes **Collected** if nothing is left. A trip with nothing to collect can't leave, and only a planned trip can be
  deleted. A done trip keeps its lines: that is each line's trip and trip date on the
  schedule.
- **Booking in.** The goods come in on goods-in as before: once the trip has left, its page
  links to Receive by supplier for each supplier on it.
- **Driver mode.** The driver's phone lists their collection trips for the day after their
  delivery trips: each pick-up in order with the supplier's address, navigate and call, what
  to fetch and its pallets. **Collected** marks the line collected (**Collected only part**
  records how much, leaving the rest for another trip); the first puts a planned
  trip on the road and the last makes it done. "Not collected after all" takes one back (and
  a done trip back on the road). Confirming needs signal, unlike a delivery, which waits on
  the phone.
- **Plan the day.** A truck on a collection trip that day that is not done is left out of
  the plan, and the dialog says it is out collecting; ticking it plans deliveries on it
  anyway. Collection trips have no clock, so the planner does not fit deliveries around one.
  A delivery trip with a collection stop is not a collection trip: see below.
- **Zones and colours.** The collection schedule shows the zone the collection address's post
  code maps to (Setup > Freight, PCKm020), sorts and groups by it, and highlights a row in
  its post code's colour, as the delivery schedules do.
- **Collection sheet.** Each trip prints a collection sheet for the driver, a PDF of one letter
  page as the pick and drop lists are (`/trips/collections/<trip>/print`, `?supplier=` for one
  supplier's): the suppliers in the
  order the truck calls, what to collect at each, its pallets, and a column for who handed
  it over.

**The collection schedule** (Purchasing > Collection schedule, PCKe019) gives each PO line a
**collection status**: On order (the default), Ready, Collected or Late. Staff change the
statuses on the rows and save them with **Update statuses** (the old system's "Update Amended
Statuses?", `setCollectionStatuses`, `purchasing.edit`); the schedule shows lines with the
statuses ticked and the collection trip and trip date of each, sorts by trip, and downloads
them in its CSV. Late is a status staff set, as in the old system, not worked out from the due
date.

Code: `packages/domain/src/CollectionTrip.ts` (contract),
`apps/server/src/transport/CollectionTripService.ts`,
`apps/web/src/routes/_staff/trips/collections/`, `apps/web/src/components/trips/collection-trip.tsx`,
migrations `20270101080000_collection_trips.sql` and
`20270104300000_collection_trip_quantities.sql`.

## Collection stops

A delivery trip can call at a supplier on the way and bring PO lines back: a **collection
stop**. It is the same collection as on a collection trip (the lines are in
`trip_collections`, with the stop's `pickup_id`), not a second way of collecting; the stop
is a place in the trip's order (`trip_pickups`), sharing one sequence with the drops.

- **Adding one.** The trip's card on the day board has **Add collection stop**: the supplier,
  which of its addresses to collect from (its own by default), where on the trip (after
  which drop), the outstanding PO lines to collect there and notes (`saveTripPickup`,
  `despatch.edit`; the line list needs `purchasing.view`). Edit changes the address, lines
  and notes; the arrows move it among the drops like a stop (`setTripStops` with `pickups`,
  each placed by how many drops come before it); Take off removes it (`removeTripPickup`).
  A stop that has lost its last line goes away by itself.
- **From the collection schedule.** The trip choice on a line lists planned collection trips
  and planned delivery trips. A line put on a delivery trip goes to its supplier's stop at
  the PO's collection address, or a new stop at the end of the trip. A line is on one trip
  at a time, of either kind; the schedule links a delivery trip to its day on the board and
  its CSV says which kind each trip is.
- **Times and the route.** A supplier, and each supplier address, has a map position set
  like a customer's delivery address (a Google Maps link or "lat, lng"). A stop whose
  address has one is in the ETAs and the Google Maps route; an address without one has no
  position of its own (it does not borrow the supplier's), and the stop says its time is not
  estimated. It adds no unloading time.
- **The load.** The trip counts the pallets it carries at each point: everything to deliver
  leaves the plant, each drop takes its pallets off and each collection stop puts its lines'
  pallets on. The trip's spots used is the most it carries at once, against the truck's
  spots. Order lines planned on but not despatched count aboard the whole trip. Weight is
  not added: PO lines carry none.
- **Printouts.** The pick list and drop list show the stop in its place, marked PICK-UP,
  with the supplier, address, PO lines and pallets; the pick list says how much room to leave.
- **Driver mode.** The stop is in its place among the drops with Navigate and Call, and each
  line has the collection trip's **Collected** and **Collected only part** (`confirmCollection`
  works on delivery trips too). The trip is done once every drop is delivered and every line
  collected; marking it done in the office collects what is left, as a collection trip does.
  Goods are booked in on goods-in as before.
- **Locks.** Once a line is collected its stop cannot be removed and the line cannot be
  taken off it; a trip with collections recorded cannot go back to planned.
- **Plan the day.** A truck whose delivery trip has a collection stop is not "out
  collecting". The planner keeps such a planned trip as it is (it does not move its drops or
  delete it) and plans that truck's other work after it is back; the dialog lists the trips
  it kept.

Code: `apps/server/src/transport/tripOrder.ts` (the shared order),
`CollectionTripService.savePickup`/`removePickup`, `TripService` (timeline and load),
`apps/web/src/components/trips/collection-stop.tsx`, migration
`20270127000000_collection_stops.sql`.

## Board stops

The delivery board (Trello card 77) also takes stops that are not deliveries, added with **Add
stop** in a lane, on a day or on a trip:

- **A quick stop** picks up or drops off something not in the system: what it is ("6 empty
  pallets", "sample to ZZ Co"), an address typed in (or filled from a customer's account or
  delivery address, or a supplier's own or order address, which brings its map position, contact
  and phone), who to ask for, a phone, pallets and notes for the driver (`saveQuickStop`).
- **A PO pickup** fetches purchase order lines (`addPoPickup`): staff find open lines with
  something left to collect by PO number or supplier, as the collection stop dialog does
  (`listPurchaseOrderLines`, so it needs `purchasing.view`), and get one PO pickup per supplier
  and collection address. A line is in one place at a time: putting it on the board takes it
  off any other planned trip or PO pickup, and a line on a trip that has left, or with nothing
  left to collect, is refused.

Both are rows of `trip_pickups`, the table of a delivery trip's stops that are not drops, with a
`kind` (`collect` for a collection stop or PO pickup, `pickup` and `dropoff` for quick stops).
On no trip a stop has a `lane` and `plan_date`, like `delivery_board_places`; the board lists
those on the days shown and, until done, those in the holding lanes. `moveBoardStop` moves one
as a delivery card moves: onto a planned delivery trip of the same day it goes after the trip's
last stop (`seq`, the one order shared with the drops: the trips board's arrows move it among
them), and off a trip it waits on its lane or day. A stop on a trip that has left can't move.

Off a trip a stop takes its place in its lane's order (Trello card 75) beside the delivery
cards: `trip_pickups.sort_order` counts in the same numbers as
`delivery_board_places.sort_order`, a lane's order (`orderDeliveryLane`, and the `order` of
`moveDeliveryCard` and `moveBoardStop`) lists both kinds (`DeliveryBoardItem` with `kind`
`delivery` or `stop`), and a stop that comes into a lane goes last, or, in Unscheduled, among
the cards nobody has ordered. On a trip the board's order is the trip's delivery lines
(`trip_order_lines.seq`) and its stops show after them in the trip's order of stops (`seq`,
shared with its BOLs, not with the planned lines): a lane order on a trip leaves stops be, so
they are reordered on the trips board, not by dragging on the delivery board. Courier trips
take no stops. The Stock filter never hides a stop.

- **On a trip** a quick stop is one of the trip's `pickups` (`TripPickup` with its `kind`,
  `description` and `doneAt`): on the trip card, on the pick list and drop list (PICK-UP or
  DROP-OFF, the pick list saying what to load for a drop-off and what room to leave for a
  pick-up), in the Google Maps route and on the clock when its address came with a map position
  (otherwise "time not estimated", as a collection stop off the map), and in the load: a
  pick-up's pallets ride from where it is picked up, a drop-off's from the plant to where it is
  dropped.
- **A PO pickup on a trip is the trip's collection stop.** Moving it on puts its lines in
  `trip_collections` at the stop (the collection stops' `writeCollections`), so the driver's
  **Collected**, marking the trip done and booking in on goods-in work unchanged. Moving it off
  (refused once a line is collected) brings the lines back to `trip_pickup_lines`, where they
  wait while it is on no trip. Collection stops made on the trips board show on the board under
  their trip as PO pickups.
- **Driver mode** shows a quick stop in its place with Navigate, Call and **Done**
  (`markQuickStopDone`; it needs signal, as a collection does). The first stop done puts a
  planned trip on the road; the trip is done once every drop is delivered, every line collected
  and every quick stop done. Marking a trip done in the office ticks its quick stops done.
  Staff can also tick one done from its board menu (`setBoardStopDone`).
- **Deleting a trip** puts its board stops back on its day with no trip: quick stops as they
  are, PO pickups made on the board with their lines waiting on them. A collection stop made on
  the trips board goes with the trip, as before. **Take off** on the trips board sends a quick
  stop back to the trip's day.
- **Deleting a stop** (`deleteBoardStop`) is refused on a trip that has left, and for a PO
  pickup once a line is collected.

Code: `packages/domain/src/DeliveryBoard.ts` (`BoardStop`), `CollectionTripService.addPoPickups`,
`placePickup` and `deletePickup`, `DeliveryBoardService` (quick stops),
`apps/web/src/components/trips/board-stops.tsx`, migration `20270205110000_board_stops.sql`.

## Decisions still open

These go to the owner. RL One uses the default shown until they answer.

- **When trips are built.** RL One makes the despatch (stock off, invoice raised) when goods
  are loaded, so a trip's stops are despatches already made. Order lines can be planned onto a
  trip beforehand, and **Ship** on them makes the BOL and invoice and adds the stop, a customer and
  delivery address at a time (the old system's despatch by trip, PCKt009). rl-erp plans packing
  slips before they ship; whether RL One should make BOLs before loading is still open.
- **Floor spots.** RL One has no pallet footprint, so each pallet counts as one pallet space
  (a truck has floor spots × stack of them), and a stop's count can be changed by hand (a
  48×96 sheet pallet takes two). A planned line's pallets come from the spec's pallet
  quantity.
- **Emailing the signed bill of lading.** rl-erp planned to email it to the customer but never
  sent it. Answered by the owner on 2026-12-29: our trucks' deliveries are emailed to customers
  switched on, with the signature only (Driver mode, "Emailing the proof of delivery").
- **Freight.** How freight is charged (above, "The owner's choice"). Default: no automatic
  freight.
- **A shared phone per truck.** Driver mode assumes each driver has their own account and
  phone. If a truck's phone is shared, the driver of the day would sign in to it; a shared
  account per truck is not supported.
