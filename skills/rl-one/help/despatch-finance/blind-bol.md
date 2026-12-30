---
title: Send a blind BOL
summary: Ship on a customer's behalf with a packing slip that shows no RL Packaging name, logo or address.
screens: ["/despatch", "/despatches/$despatchNo/print"]
roles: [purchasing, manager, admin]
---

# Send a blind BOL

When RL Packaging ships to a customer's own customer, the paperwork must not show who made the
boxes. A blind BOL is a plain "Packing slip".

## Where

Tick **Blind BOL (no RL Packaging name, logo or address)** in the Create BOL dialog, or tick
**Blind (no RL Packaging)** on the BOL's print page. Needs `despatch.edit`.

## Steps

1. Make sure the order delivers to a **named delivery address** (not the account address).
2. Tick the blind box when shipping, or later on the print page.
3. Print, or **Download PDF** to email it. Every reprint stays blind, because the choice is
   saved on the BOL.

## What a blind slip leaves off

Our logo and name, the customer's own name and account address, our invoice, account, order,
job and part numbers, pallet ids and the barcode. It keeps the note number and date, the ship-to
address (with its own contact name and phone, if it has them), the customer's PO and references,
quantities, carrier and the signature boxes.

## Good to know

- Only a shipment to a delivery address with a name can be blind. To the account address, or
  an unnamed address, the tick is greyed out: a blind note never shows the customer's own name.
- Turning blind off is always allowed.
- The BOL's page shows "Blind (no RL Packaging details)".

## Coming from the old system

Like "No Company Details?" on Despatch By Customer (`PCKt009`), but saved on the despatch.

## Related

- [Print a BOL](print-a-bol.md)
