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
3. In the **In stock** column, the **Direct** tick is on, whatever stock we hold of the
   item. Leave it on. Untick it only when these goods really do come out of our own stock.
   Once its PO is closed, the cell says what the supplier delivered, and no more than that can ship.
4. If a note says the PO **has not been sent** to the supplier, nobody has asked them to ship. Send
   it from the PO (`purchasing.edit`), or tick **The supplier already has this order** if they were
   told another way. The list marks such a PO **Not sent** too.
5. Fill in the rest and click **Ship and invoice**.
6. On the BOL's page, **The supplier delivers these goods straight to the customer** says the PO
   is still open. Once they arrive: Click **Receive PO …** (needs `purchasing.edit`, which Order desk has, or
   `goods.receive`), leave **Delivered straight to
   the customer** ticked, type the quantity and click **Book receipt**. That closes the PO line
   and leaves a receipt for the supplier's invoice. It adds no stock.

## What the customer is billed

The invoice starts at the quantity on the BOL. What the supplier really delivered decides it:

- **The PO closes with less received than shipped** (800 of 1,000): an invoice still **To issue** is
  lowered to the 800 by itself, with its tax. Its history says which PO. More received later, or the
  receipt cancelled, puts it back.
- **Part received and the PO still open**: nothing changes yet. The invoice and its **Issue** window
  say that only part has come. To bill only that now, use **Edit** → **Bill what arrived**.
- **Already issued**: the invoice stays as it is. The BOL goes on
  [deliveries with a problem](deliveries-with-a-problem.md) as short until you credit it.
- **PO closed with nothing received**: nothing changes, and the Issue window says nobody recorded
  what was delivered.

## Good to know

- No truck of ours takes it, so it never waits for a trip. The ship window and the BOL's page say
  **Supplier delivers**. The printed BOL says **Shipped direct**, without naming the supplier.
- Recorded it by mistake? [Cancel the receipt](../purchasing-stock/cancel-a-goods-receipt.md) with a
  reason (`purchasing.edit` or `goods.receive`); the PO is expected again.
- A direct line takes no stock off pallets; the BOL and invoice are raised as usual.
- The shipment alone doesn't close the PO line: until the PO is received, it still shows as on
  order and turns up on the [chase list](../purchasing-stock/chase-late-purchase-orders.md).
- Receive it rather than **Complete** the line: completing it leaves nothing to match the
  supplier's invoice to.
- A back-to-back PO delivered to us is received into stock and shipped like anything else.

## Coming from the old system

Replaces the back-to-back despatch screens (`PCKt018b`, `PCKt018bc`, `PCKt018bd`).

## Related

- [Ship order lines](despatch-order-lines.md)
