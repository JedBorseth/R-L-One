---
title: Proof of delivery
summary: Keep the signed BOL or the driver's signed receipt on the shipment, find BOLs still missing one, and clear many at once.
screens: ["/despatches", "/despatches/$despatchNo"]
roles: [purchasing, manager, admin, driver]
---

# Proof of delivery

Each BOL keeps one signed proof of delivery (POD), so anyone can show the customer it arrived.

## Where it comes from

- **Driver mode**: when our driver records a delivery, the phone makes a signed receipt
  (signature, who received it, outcome, note, photo, location) and it becomes the BOL's proof
  of delivery automatically ([record a delivery](record-a-delivery.md)).
- **Record delivery** on the BOL, for a carrier or a customer pickup: add the signed BOL as a file,
  or have the customer sign on screen for a pickup
  ([Record a delivery from the office](record-delivery-from-the-office.md)).
- **Upload**: just the file, with nothing said about how the delivery went.

## Upload a signed BOL

Needs `despatch.edit`.

1. Open the BOL's page, or stay on the side sheet that opens when you ship. The **Proof of
   delivery** section says **Missing**.
2. Click **Upload proof of delivery…** and choose a PDF or a photo (JPEG, PNG or WebP).
3. RL One says "Proof of delivery saved for BOL …".

**Replace…** swaps it for another file.

**The customer can open it from their order-status page** is ticked when you upload, so they can
see the signed BOL themselves ([order-status links](../sales/order-status-links.md)). Untick it to
keep the file to ourselves. For goods a supplier shipped straight to the customer it starts
unticked, as the paperwork may name the supplier. Files uploaded before this was added are not
shown until you tick it.

## Find BOLs without one

Delivery and invoicing → **BOLs** → **Proof of delivery: Missing**, or **Proofs of delivery missing**
on the dashboard. The Proof of delivery column says when it was uploaded, **On paper**, **Missing** or
**Not needed** (the load was refused or came back, so nobody signed for it).

## Clear many at once

On that list, with `despatch.edit`:

- **Upload signed BOLs…**: drop up to 100 scans or photos together. Each goes to the BOL whose number is
  in its name, such as "BOL 600123.pdf". Check the customer beside each one, type the **BOL number**
  where RL One couldn't tell, then **Save … files**. A BOL that has a proof already is left alone.
- **Signed copy on file**: tick the BOLs whose signed copy is in the filing cabinet, or **Tick all**,
  then click it. They leave the list. **Undo** is in the message. On one BOL, the same button is
  under **Proof of delivery**, and **Not on file after all** takes it back.

## Good to know

- A file can be at most 5 MB; large photos are shrunk in the browser first.
- A BOL marked **Signed copy on file** has nothing to show the customer or send with an invoice, and an
  invoice that [needs the signed BOL](issue-and-post-invoices.md#an-invoice-that-needs-the-signed-bol)
  still waits. Upload the scan later if you want it: it takes over.
- A scan uploaded by hand is kept even if a driver later records the delivery.
- The BOL's page shows who received it, the outcome and the note the driver recorded.
- If a delivery is changed to [not delivered](not-delivered.md), the driver's receipt stops being
  the proof of delivery. It is kept with the old record: **View its receipt** under **Earlier
  records**. A scan uploaded by hand stays.
- Viewing it needs `contacts.view`, since a signed scan shows the customer's address.
- A customer switched on to **Email proof of delivery** is emailed a copy with the signature
  (never the photo) when our driver confirms an all-good delivery; a carrier's scan is never
  emailed ([Email proof of delivery](email-proof-of-delivery.md)).
- It can go with the invoice in one PDF ([Print invoices](print-invoices.md)), and some
  customers' invoices wait for it ([Issue and post](issue-and-post-invoices.md)).

## Coming from the old system

The old system keeps no proof of delivery; the signed BOL stays on paper.

## Related

- [Record a delivery from the office](record-delivery-from-the-office.md)
- [Driver mode](driver-mode.md)
- [Email proof of delivery to the customer](email-proof-of-delivery.md)
