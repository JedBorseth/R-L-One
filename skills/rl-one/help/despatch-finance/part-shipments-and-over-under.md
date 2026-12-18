---
title: Part shipments and over/under
summary: Ship less than a line owes and leave the balance open, or ship more up to the over/under allowance.
screens: ["/despatch"]
roles: [purchasing, manager, admin]
---

# Part shipments and over/under

Corrugated runs rarely come out exactly at the ordered quantity. RL One lets a BOL ship less
than a line still owes, or a little more.

## Ship less (part shipment)

1. In the **Create BOL** dialog, type the smaller quantity in **Ship**.
2. **Despatch and invoice**.

The line stays open with the rest outstanding and comes back on Ready to despatch when more
stock is on a pallet. The BOL marks the line **Part**; a line shipped in full is marked
**Complete** and closes.

To stop owing the rest, change the order line on the sales order: the despatch dialog has no
"close short" tick.

## Ship more (overs)

Type the bigger quantity in **Ship**. Under **Outstanding** the dialog shows "up to …", the
most the line can take: what is left of the order quantity plus the **over/under %**
allowance (10%, a quoting setting). More than that is refused with "Line … can ship at most
…". The stock still has to be on the pallets.

Example: ZZ1001 ordered 1,000, 600 already shipped. The line owes 400 and can ship up to 500
(1,000 + 10% − 600).

## Good to know

- One per-company percentage; there is no per-customer or per-order allowance.
- Call-off lines ship one instalment per BOL.
- A part shipment's invoice bills only what shipped.

## Coming from the old system

The old system asks "Despatch Excess Stock to Customer" and then takes any quantity. RL One asks
nothing but holds the line to its order quantity plus the over/under %.

## Related

- [Despatch order lines](despatch-order-lines.md)
- [Balance list](balance-list.md)
