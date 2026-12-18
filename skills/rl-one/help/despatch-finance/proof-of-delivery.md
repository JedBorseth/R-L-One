---
title: Proof of delivery
summary: Keep the signed BOL or the driver's signed receipt on the despatch, and find BOLs still missing one.
screens: ["/despatches", "/despatches/$despatchNo"]
roles: [purchasing, manager, admin, driver]
---

# Proof of delivery

Each BOL keeps one signed proof of delivery (POD), so anyone can show the customer it arrived.

## Where it comes from

- **Driver mode**: when our driver records a delivery, the phone makes a signed receipt
  (signature, who received it, outcome, note, photo, location) and it becomes the BOL's proof
  of delivery automatically ([record a delivery](record-a-delivery.md)).
- **Upload**: for carriers and pickups, scan or photograph the signed BOL and upload it.

## Upload a signed BOL

Needs `despatch.edit`.

1. Open the BOL's page. The **Proof of delivery** section says **Missing**.
2. Click **Upload proof of delivery…** and choose a PDF or a photo (JPEG, PNG or WebP).
3. RL One says "Proof of delivery saved for BOL …".

**Replace…** swaps it for another file.

## Find BOLs without one

Despatch and invoicing → **BOLs** → **Proof of delivery: Missing**. The Proof of delivery
column also shows Missing.

## Good to know

- A file can be at most 5 MB; large photos are shrunk in the browser first.
- A scan uploaded by hand is kept even if a driver later records the delivery.
- The BOL's page shows who received it, the outcome and the note the driver recorded.
- Viewing it needs `contacts.view`, since a signed scan shows the customer's address.
- RL One doesn't email the signed BOL to the customer.

## Coming from the old system

The old system keeps no proof of delivery; the signed BOL stays on paper.

## Related

- [Driver mode](driver-mode.md)
