---
title: Record a delivery (proof of delivery)
summary: At the customer's door, record who received the load, whether it was all good, a signature and an optional photo.
screens: ["/driver"]
roles: [driver, purchasing, manager, admin]
---

# Record a delivery (proof of delivery)

The driver's signed record that the goods arrived. It becomes the BOL's proof of delivery.

## Where

Driver mode → the stop → **Deliver**.

## Steps

1. Tap **Deliver** on the stop.
2. **Received by**: the name of the person taking the load. If they refuse it, this becomes **Refused
   by** and is optional.
3. **Anything wrong with the load?**: **All good**, **Short**, **Damaged** or **Refused**.
4. **Note**: optional when all good ("left at dock door 3"); required otherwise ("1 pallet
   short").
   **Short** also asks **How many arrived?** for each line. Leave a line blank if all of it came or
   nobody counted.
5. **Count empty pallets collected**: tap it if you take empties back, and type how many of each
   size. They go into RL's stock of [empty pallets](../purchasing-stock/empty-pallets.md).
6. **Signature**: the receiver signs on the screen with a finger. If they won't sign, sign
   yourself and say so in the note.
7. **Photo (optional)**: **Take photo** of the load as left. **Remove photo** to retake.
8. The phone's location is added if it gives one.
9. Tap **Confirm delivery**. "Delivered: Signed and sent to the office." Or, without signal,
   "Saved on this phone. It goes to the office by itself when there is signal."
   A load refused at the door says "Refused" instead.
10. Tap **Next stop: …** or **All stops**.

## What happens

- The phone draws everything onto one receipt image, which becomes the BOL's proof of delivery.
  A signed scan already uploaded by the office is kept instead.
- Both copies list the goods and quantities, with "Short: 140 of 150" on a line that came short.
- It also draws a customer's copy: the BOL, PO, where it went, the goods, when, who received it and
  the signature, without the photo, the location or the note. For a [blind load](blind-bol.md) it is a
  packing slip's, with no RL Packaging, customer name or item number. A customer switched on to **Email proof of delivery** is
  emailed it when the delivery is **All good**
  ([Email proof of delivery](email-proof-of-delivery.md)).
- The BOL's page shows who received it, the outcome and the note.
- The stop shows "Delivered · signed by …" ("Refused · by …" for a refused load, when they gave a name).
- The first delivery puts the trip **Out**; the last makes it **Done**.

## Good to know

- Errors before confirming: "Enter the name of the person receiving the load.", "Add a short
  note about what was …", "Get a signature first: the pad is empty."
- "Not taken": the office has changed or cancelled this BOL since. Call the office before you
  leave the goods.
- Nobody there to take it, or you couldn't unload? Don't sign for it: tap
  **Not delivered** on the stop instead ([Not delivered](not-delivered.md)). **Refused** is for a
  load someone was there to turn away.
- Got it wrong? **Change delivery** on the stop, for 30 minutes; after that the office does it
  ([Change a delivery record](change-a-delivery-record.md)).
- Short, damaged or refused goods are only noted here. The office is told, and deals with them
  ([Deliveries with a problem](deliveries-with-a-problem.md)).
- Going by carrier, or picked up by the customer? The office records it on the BOL
  ([Record a delivery from the office](record-delivery-from-the-office.md)).

## Related

- [Not delivered](not-delivered.md)
- [Change a delivery record](change-a-delivery-record.md)
- [Driver mode with no signal](driver-mode-offline.md)
- [Proof of delivery](proof-of-delivery.md)
- [Email proof of delivery to the customer](email-proof-of-delivery.md)
