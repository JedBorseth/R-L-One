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
2. **Ship and invoice**.

The line stays open with the rest outstanding and comes back on Ready to ship when more
stock is on a pallet. The BOL marks the line **Part**; a line shipped in full is marked
**Complete** and closes.

## Close a line short

When the rest will never be made or shipped, tick **Close … short** beside the **Ship** quantity
before **Ship and invoice**. Example: ZZ1001 ordered 1,000 and 950 came off the machine: ship
950 and tick **Close 50 short**. The line is finished, the BOL says **Complete**, and it leaves
Ready to ship, Delivery requirements and Outstanding orders. The order still shows the 1,000
ordered. **Confirm shipment…** on a [draft](draft-despatch-notes.md) has the same tick.

If some of what won't ship was [billed ahead](raise-a-manual-invoice.md#invoice-from-an-open-order),
the dialog says how many. Accounts then find it under
[Billed, not shipped](invoices.md#billed-not-shipped) and credit it.

The tick only shows when less than what is outstanding ships. A line with call-offs has it on
the last one still to deliver, not while others are to come: to drop those, take them off the
order and amend the line's quantity. Cancelling the BOL opens the line again.

## Ship more (overs)

Type the bigger quantity in **Ship**. Under **Outstanding** the dialog shows "up to …", the
most the line can take: what is left of the order quantity plus the **over/under %**
allowance (10%, a quoting setting). More than that is refused with "Line … can ship at most
…". The stock still has to be on the pallets.

Example: ZZ1001 ordered 1,000, 600 already shipped. The line owes 400 and can ship up to 500
(1,000 + 10% − 600).

## Good to know

- One percentage for the whole company. A line marked **Exact quantity** has no allowance: it ships
  no more than ordered, and its acknowledgement says so. Sales tick it when entering the order, or
  later ([Change an order's PO, delivery or line details](../sales/change-order-details.md)).
- Call-off lines ship one instalment per BOL.
- A part shipment's invoice bills only what shipped.

## Coming from the old system

The old system asks "Despatch Excess Stock to Customer" and then takes any quantity. RL One asks
nothing but holds the line to its order quantity plus the over/under %. **Close … short** is the
old complete tick on the despatch row.

## Related

- [Ship order lines](despatch-order-lines.md)
- [Balance list](balance-list.md)
