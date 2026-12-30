---
title: Change a delivery record
summary: Put right a delivery recorded wrong (the outcome, who received it or the note), keeping the record as it was.
screens: ["/driver", "/despatches/$despatchNo"]
roles: [driver, purchasing, manager, admin]
---

# Change a delivery record

For a delivery recorded on the wrong stop, with the wrong name, or as all good when it was short.

## Where

- Driver: Driver mode → the stop → **Change delivery**. Only your own, for 30 minutes after it
  reached the office. After that, ask the office.
- Shipping staff (`despatch.edit`): the BOL's page → **Proof of delivery** → **Correct delivery
  record**, at any time; or **Change delivery** in [Driver view](cover-for-a-driver.md).

(**Change delivery** at the top of a BOL's page is something else: the
[method, window and carrier](change-delivery-or-freight.md).)

## Steps

1. Pick what happened: **All good**, **Short**, **Damaged**, **Refused** or **Not delivered**.
2. Correct **Received by** and the note. Anything but all good needs a note.
3. Correct how many of each line arrived (when short) and the empty pallets collected. A changed
   pallet count moves RL's stock of empty pallets by the difference.
4. **Why change it?** is optional, and helps whoever reads it later.
5. **Save change**.

## What happens

- The record as it was stays on the BOL's page under **Earlier records**, with who changed it, when
  and why.
- The signature, the times and the place don't change.
- Changed to **Not delivered**, the BOL waits for another trip ([Not delivered](not-delivered.md)),
  and the driver's receipt is no longer its proof of delivery. It is kept with the old record.

## Good to know

- A problem someone had closed opens again when you change the outcome or how many arrived, unless
  it is now all good ([Deliveries with a problem](deliveries-with-a-problem.md)).
- The customer isn't emailed about a change. If they were already emailed the proof of delivery,
  RL One says so: let them know yourself.
- "BOL … is on RT-… now, to go again": take it off that trip first.
- It needs signal.

## Related

- [Record a delivery](record-a-delivery.md)
- [Proof of delivery](proof-of-delivery.md)
- [Fix a wrong shipment or invoice](which-correction.md)
