---
title: Record a delivery from the office
summary: Record how a carrier's delivery or a customer pickup went, on the BOL: who received it, any problem, a signature or the signed BOL.
screens: ["/despatches/$despatchNo"]
roles: [purchasing, manager, admin]
---

# Record a delivery from the office

For a BOL that no driver of ours records: one a carrier took, or one the customer picked up.

## Where

The BOL's page → **Proof of delivery** → **Record delivery**. Needs `despatch.edit`. It shows on a
confirmed BOL that isn't on a trip, until a delivery is recorded.

## Steps

1. Click **Record delivery**.
2. Pick what happened: **All good**, **Short**, **Damaged**, **Refused** or **Not delivered**.
3. **Delivered** (or **Picked up**): when. It starts at now.
4. **Received by**: who took the load. For a refused load it is **Refused by**, and optional.
5. **What was wrong**: a short note, needed for anything but all good.
6. When it was **Short**, **How many arrived?** asks for each line. Leave a line blank if all of it
   came or nobody counted.
7. **Count empty pallets collected**: optional, by size.
8. For a pickup, the customer can sign under **Customer's signature** with a finger, pen or mouse.
9. **Signed BOL, scan or photo**: add the file if you have it.
10. **Save delivery**.

## What happens

- The BOL shows who received it, how it went, the note and the counts.
- The signature or the file becomes the [proof of delivery](proof-of-delivery.md). With both, the
  file is the one kept.
- Empty pallets go into RL's stock of [empty pallets](../purchasing-stock/empty-pallets.md) at no
  cost.
- Anything but all good goes on [Deliveries with a problem](deliveries-with-a-problem.md), and the
  customer's rep and whoever entered the order are told.
- The customer isn't emailed.

## Good to know

- Going on our own truck? Its driver records it, or you do in
  [Driver view](cover-for-a-driver.md). RL One refuses it here: put the BOL on a trip, or
  [change how it goes](change-delivery-or-freight.md).
- Recorded it wrong? **Correct delivery record** ([Change a delivery record](change-a-delivery-record.md)).
- With neither a signature nor a file, the delivery is recorded and the proof of delivery still
  shows Missing: upload it when it comes, or click **Signed copy on file** if it stays on paper. The
  record says "Delivered", not "Signed", as nobody signed on screen.

## Coming from the old system

New: the old system keeps no record of how a delivery went.

## Related

- [Customer pickups](customer-pickup.md)
- [Proof of delivery](proof-of-delivery.md)
- [Record a delivery (the driver)](record-a-delivery.md)
