---
title: Not delivered (a load that came back)
summary: Record that a load couldn't be delivered and came back, with why, then put its BOL on another trip.
screens: ["/driver", "/trips", "/trips/schedule", "/despatches/$despatchNo"]
roles: [driver, purchasing, manager, admin]
---

# Not delivered (a load that came back)

The customer was closed, nobody could take it, or the day ran out: the load comes back on the
truck. Mark the stop **Not delivered**, and its BOL can go on another trip.

## Where

- Driver: Driver mode → the stop → **Not delivered**.
- Shipping staff (`despatch.edit`): the same in [Driver view](cover-for-a-driver.md); or the stop on
  the trip's card on **Trips**, once the truck has left; or the BOL's page, **Proof of delivery**,
  from the trip's day on.

## Steps

1. Tap **Not delivered** on the stop.
2. Tap why (**Customer closed**, **Nobody to receive it**, **Couldn't unload there**, **Wrong
   address**, **Ran out of time**) or type it.
3. Tap **Save as not delivered**. Bring the load back.

## Send it again

Needs `despatch.edit`.

1. Open **Trips** on the day it will go. The BOL is under **Waiting for a trip**, with "Came back
   from RT-…" and why. It is there every day from the day it came back.
2. **Add to trip**, or **New trip**.

The [delivery board](delivery-board.md) also lists it at the top, under **Came back undelivered**,
until it is on a trip.

## Good to know

- The stop stays on the first trip, marked **Not delivered**, and counts as done there.
- The [invoice](invoice-page.md) warns that the load was not delivered and waits for another trip,
  until it is delivered, returned or credited. So do the **Issue** and **Mark posted** windows. The
  [order](../sales/sales-order-record.md) shows what is outstanding.
- The BOL and its invoice don't change, and the goods stay shipped. If they aren't going again,
  [cancel the BOL](cancel-a-bol.md) (invoice still To issue) or
  [record a return](record-a-customer-return.md).
- Delivered after all, the same day? Tap **Deliver after all** on the stop, as long as the BOL isn't
  on another trip. Once it is, the stop says "It is on RT-… now: deliver it there." instead.
- Marked by mistake? See [Change a delivery record](change-a-delivery-record.md).
- If someone was there and turned the load away, [record the delivery](record-a-delivery.md) as
  **Refused** instead.
- Nothing is emailed to the customer. People watching the BOL or its order are told.
- It works without signal ([no signal](driver-mode-offline.md)).

## Related

- [Trips day board](trips-day-board.md)
- [Driver mode](driver-mode.md)
