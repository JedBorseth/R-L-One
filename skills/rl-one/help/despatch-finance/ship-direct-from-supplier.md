---
title: Ship a back-to-back line direct from the supplier
summary: Despatch a line bought on a back-to-back PO that the supplier delivers straight to the customer, taking no stock.
screens: ["/despatch"]
roles: [purchasing, manager, admin]
---

# Ship a back-to-back line direct from the supplier

When an order line is bought in on a back-to-back PO that delivers to the customer, the goods
never come through our warehouse. You still make a BOL so the customer is invoiced.

## Where

Despatch and invoicing → **Despatch**. Needs `despatch.edit`.

## Steps

1. Find the line on Ready to despatch. It shows even with no stock, marked "Back-to-back PO …".
2. Tick it and click **Create despatch…**.
3. In the **In stock** column, the **Direct** tick is on when nothing is in stock. Leave it on.
4. Fill in the rest and click **Despatch and invoice**.

## Good to know

- A direct line takes no stock off pallets; the BOL and invoice are raised as usual.
- The PO line is still received or completed on the PO as before.
- A back-to-back PO delivered to us is received into stock and despatched like anything else.

## Coming from the old system

Replaces the back-to-back despatch screens (`PCKt018b`, `PCKt018bc`, `PCKt018bd`).

## Related

- [Despatch order lines](despatch-order-lines.md)
