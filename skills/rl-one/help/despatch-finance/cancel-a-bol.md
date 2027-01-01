---
title: Cancel a BOL
summary: Undo a shipment that didn't go or went on the wrong note, while its invoice is still pending.
screens: ["/despatches/$despatchNo"]
roles: [purchasing, manager, admin]
---

# Cancel a BOL

Use this when the goods did not go (the truck never came) or went on the wrong note. It puts
everything back as it was.

## Where

A BOL's page → **Cancel BOL**. Needs `despatch.edit`.

## Steps

1. Open the BOL and click **Cancel BOL**.
2. Read what will happen. If the customer has signed for the goods, the dialog says so: record a
   [return](record-a-customer-return.md) instead if they went. Type a **Reason** ("Truck did not turn up").
3. Confirm. RL One says "BOL … cancelled" and "Invoice … was voided with it".

## What happens

- The stock goes back on the pallets it came from.
- The order lines reopen for whatever is left to ship.
- The pending invoice is voided, and any one-off order charges go back on the order for the
  next shipment.
- If this BOL brought a [price increase](../sales/run-a-customer-price-increase.md) onto an order line, the
  line goes back to its price before, unless another BOL ships at the new price or it was priced again
  since.
- Empty pallets counted on its delivery no longer ask for a credit under
  [Customer pallets](customer-pallets.md), unless they were dealt with already.
- The BOL stays listed as **Cancelled**. It cannot be undone.

## When you can't

- Once the invoice is **Issued** or **Posted**, the shipment stands. The dialog says so and
  points you to raise a [credit note](raise-a-credit-note.md) on the invoice.
- A BOL with a customer return recorded against it can't be cancelled, unless the return was a
  mistake and is [cancelled](record-a-customer-return.md#recorded-by-mistake) first.

## Coming from the old system

The old system has no way to undo a despatch: it was invoiced, credited and the stock fixed by
hand.

## Related

- [Which correction?](which-correction.md)
