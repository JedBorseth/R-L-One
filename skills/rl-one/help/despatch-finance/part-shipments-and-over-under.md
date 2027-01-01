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
2. Under the line, say what becomes of the rest. Neither is picked for you, and it won't ship until
   you choose:
   - **The rest will follow**: the line stays open. It says what will bring it: "job 300120 is still
     open", "they are in stock", a PO, or "nothing is making them yet".
   - **Close the line … short: the rest never ships**: see below.
3. **Ship and invoice**.

With **The rest will follow**, the line stays open with the rest outstanding and comes back on Ready to ship when more
stock is on a pallet. The BOL marks the line **Part**; a line shipped in full is marked
**Complete** and closes.

## Close a line short

When the rest will never be made or shipped, pick **Close the line … short** under the line
before **Ship and invoice**. Example: ZZ1001 ordered 1,000 and 950 came off the machine: ship
950 and pick **Close the line 50 short: the rest never ships**. The line is finished, the BOL says **Complete**, and it leaves
Ready to ship, Delivery requirements and Outstanding orders. The order still shows the 1,000
ordered, and says "950 of 1,000 shipped, closed short"; the line's status is **Closed short**, and its
history says "Closed 50 short of 1,000". The customer's
[order-status page](../sales/order-status-links.md) says "950 of 1,000 shipped, and no more to come".

**Confirm shipment…** on a [draft](draft-despatch-notes.md) shows what was picked when the draft was
made, under **The rest** on the draft's page: change it there if it is no longer so. It asks only when
nobody has said.

If some of what won't ship was [billed ahead](raise-a-manual-invoice.md#invoice-from-an-open-order),
the dialog says how many. Accounts then find it under
[Billed, not shipped](invoices.md#billed-not-shipped) and credit it.

**Left one open that should have closed?** On the order, open the line's menu → **Close the rest
short…** (needs `orders.edit`). Its job is completed as it stands, or cancelled if nobody started it.
It asks where boxes already made go and whether board on order is cancelled. The order then says the
same as when the line is closed on the BOL.

While a line is open with nothing in stock and no job or PO to bring the rest, the customer's
[order-status page](../sales/order-status-links.md) says "To be confirmed", not a date.

It only asks when less than what is outstanding ships. A line with call-offs asks on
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
- Boxes made over the order become free stock once the line has shipped and its job is complete, so
  another order can use them.

## Coming from the old system

The old system asks "Despatch Excess Stock to Customer" and then takes any quantity. RL One asks
nothing but holds the line to its order quantity plus the over/under %. **Close the line … short** is the
old complete tick on the despatch row.

## Related

- [Ship order lines](despatch-order-lines.md)
- [Balance list](balance-list.md)
