---
title: Ship a back-to-back line direct from the supplier
summary: Ship a line bought on a back-to-back PO that the supplier delivers straight to the customer, taking no stock.
screens: ["/despatch"]
roles: [purchasing, manager, admin]
---

# Ship a back-to-back line direct from the supplier

When an order line is bought in on a back-to-back PO that delivers to the customer, the goods
never come through our warehouse. You still make a BOL so the customer is invoiced.

## Before you start

The PO must deliver to the customer: choose **Customer's delivery address** under **Supplier
delivers to** when you [enter the back-to-back order](../purchasing-stock/back-to-back-order.md),
or under **Deliver to** in **Edit** on the PO.

## Where

Delivery and invoicing → **Shipping**. Needs `despatch.edit`.

## Steps

1. Find the line on Ready to ship. It shows even with no stock, with its PO under **Back-to-back
   PO**.
2. Tick it and click **Create shipment…**.
3. In the **In stock** column, the **Direct** tick is on when nothing is in stock. Leave it on.
4. Fill in the rest and click **Ship and invoice**.

## Good to know

- A direct line takes no stock off pallets; the BOL and invoice are raised as usual.
- The PO line is not closed by the shipment: complete it on the PO once the supplier has
  delivered. Until then it still shows as on order.
- A back-to-back PO delivered to us is received into stock and shipped like anything else.

## Coming from the old system

Replaces the back-to-back despatch screens (`PCKt018b`, `PCKt018bc`, `PCKt018bd`).

## Related

- [Ship order lines](despatch-order-lines.md)
