---
title: Driver mode
summary: The driver's phone screen: today's trips and stops in order, with navigation, calling and recording each delivery.
screens: ["/driver"]
roles: [driver, purchasing, manager, admin]
---

# Driver mode

What a driver uses on the road. It fills the phone screen and shows only that driver's trips
for the day.

## Where

A driver signs in on their own phone with their own @rlpackaging.ca Microsoft account and
lands on **Driver mode**. Needs `deliveries.drive` (the Driver role) or `despatch.edit`.
Shipping staff open it with **Driver view** on a trip card; the sidebar entry (Delivery and
invoicing → **Driver mode**) shows only to people holding `deliveries.drive`, which includes
Manager and Admin but not Warehouse / Shipping, Production / Planning or Order desk.

## What a driver sees

- At the top: **Driver mode**, their name and the day, and **Sign out**.
- Each delivery trip (RT-…) with "… of … to go" and **Navigate the trip** (Google Maps, in legs
  of up to nine stops).
- Each **stop**, in order: customer, address, who to ask for there (when the
  [delivery address](../sales/delivery-addresses.md) has a contact), PO, BOL, ETA, pallets, the appointment
  or delivery window and the tags from the [delivery board](delivery-board.md) in bold, the
  customer's standing (delivery) instructions, the order's own special instructions, a note **For you only** (never on the BOL, so don't read it out to the receiver) and, when the customer wants a call, **Call ahead** with
  the note and a tick for "called".
- What the site needs (a tail lift, say), with "this truck doesn't have one" when it hasn't, and how
  late the stop is running. A stop that is done shows when it was delivered.
- A trip still out from an earlier day comes first and says which ("from 12/31/26"). One that never
  left says "not started": do it, or ask the office to move it. Both stay until
  they are done, so a trip that runs past midnight doesn't disappear. A stop made on another day than
  the trip's shows the date with the time.
- **On this load**: how many of which item, on the stop and on its delivery form.
- Trips still to do come first; a trip that is done moves below them.
- On each stop: **Navigate** (Google Maps to the stop), **Call** (rings its phone; an extension is on the button and is dialled after a pause),
  **Deliver** and **Not delivered** ([a load that comes back](not-delivered.md)).
- **Blind load** on a stop: don't say it is from RL Packaging or the customer it names. The stop goes
  by who receives it, and the screen they sign shows only what the
  [blind packing slip](blind-bol.md) does.
- "Came back" on a stop: this load was out before and is going again, with why.
- In their place among the stops: **collection stops** at a supplier
  ([collections](driver-collections.md)), and **quick stops** the office added on the
  [delivery board](delivery-board.md): a **Pick up** or **Drop off** tag, what it is ("6 empty
  pallets"), the address, who to ask for, **Navigate**, **Call** and **Done**. Tap **Done**
  once it's made (**Not done after all** takes it back); like a collection, this needs signal.
- After the delivery trips, any **collection trips** for the day
  ([collections](driver-collections.md)).

## Steps (a driver's day)

1. Open RL One on the phone. Today's stops load.
2. Tap **Navigate** to drive to the first stop. Call ahead if the stop says so and tick it.
3. At the door, tap **Deliver** and [record the delivery](record-a-delivery.md).
   Say how many arrived if it's short, and count any empty pallets you take back.
   If you can't drop it, tap **Not delivered** and say why.
4. Tap **Next stop: …** and carry on. "All of today's stops are done." at the end.

## Good to know

- No prices and no other screens: the Driver role holds only `deliveries.drive` and
  `contacts.view`.
- "No trips for you today." means none are planned for this driver today, and none from an earlier
  day is left to do.
- Deliveries are stamped with the office's time, even when the phone's clock is wrong. One that
  waited for a signal is stamped when it was signed, not when it was sent.
- "This account is not set up as a driver" means the office hasn't put this email on a driver
  in [Transport setup](set-up-a-driver.md).
- The call-ahead tick is the same one the office sees on the trip card. It needs signal: without
  it the tick comes off again and says so.
- The phone's Back button goes from a delivery to the list of stops. If the delivery is signed
  but not confirmed, it asks first.
- A trip is done once every stop is delivered, not delivered, collected or done.
- Tapped the wrong thing? **Change delivery** on the stop, for 30 minutes
  ([Change a delivery record](change-a-delivery-record.md)).
- Customers switched on to **Email proof of delivery** are emailed the signed copy (no photo)
  when you confirm an all-good delivery. You don't need to do anything
  ([Email proof of delivery](email-proof-of-delivery.md)).
- The day's stops are kept on the phone, so driver mode opens without signal
  ([no signal](driver-mode-offline.md)).

## Coming from the old system

New: the old system's office confirms drops after the trip.

## Related

- [Record a delivery](record-a-delivery.md)
- [Not delivered](not-delivered.md)
- [Cover for a driver](cover-for-a-driver.md)
