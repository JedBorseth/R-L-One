---
title: Cancel a goods receipt
summary: Undo a receipt booked by mistake, putting its stock and PO quantities back.
screens: ["/goods-in/$grnNo", "/purchasing/$poNo"]
roles: [purchasing, manager, admin]
---

# Cancel a goods receipt

For a receipt booked by mistake: the wrong PO, the wrong quantity, a delivery that never came.
To send good stock back to a supplier, [return it](return-goods-to-supplier.md) instead.

## Where

The GRN's page, or the receipt's row in **Goods received** on the PO's page → **Cancel receipt**. Needs
`goods.receive` (Purchasing, Warehouse / Shipping, Manager, Admin).

## Steps

1. Click **Cancel receipt**.
2. Type the **Reason** (for example "Booked to the wrong PO").
3. Click **Cancel receipt** (or **Keep receipt**).

## What happens

- The stock it put away is taken back out of its pallets.
- Its quantities come off the PO, which is expected again.
- Any outwork step it completed is reopened.
- Its supplier follow-ups are cleared.
- The receipt is kept, marked cancelled with who, when and why.

## When it is refused

- Any of its stock has been issued, moved, allocated, adjusted or shipped since.
- The job it booked onto is no longer open (reopen the job first).
- It is on a supplier invoice: clear it from the invoice first
  ([Match a supplier invoice](match-a-supplier-invoice.md)).

## Coming from the old system

The old system deleted the receipt ("CANCEL Receipt" on `PCKt006`); RL One keeps it, marked
cancelled.

## Related

- [Goods received](goods-received.md)
- [Receive goods](receive-goods.md)
