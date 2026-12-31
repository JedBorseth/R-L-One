---
title: Return goods to a supplier
summary: Send goods from a receipt back to the supplier for credit or replacement, billed already or not, record the credit note owed, and print the returns note.
screens: ["/goods-in/$grnNo", "/supplier-returns/$returnId/print", "/reports/supplier-returns"]
roles: [purchasing, manager, admin]
---

# Return goods to a supplier

Wrong grade, damaged, not what was ordered: record the return against the receipt line it came
in on, print a returns note to go back with the goods, and tell RL One whether to expect a
replacement or a credit.

## Where

The GRN's page → **Return** on the line. Needs `goods.receive` (Purchasing, Warehouse /
Shipping, Manager, Admin). All returns are on Reports →
**Supplier returns**.

## Steps

1. Open the receipt (Goods received → the GRN).
2. Click **Return** on the line.
3. Enter **Quantity returned**, **Returned on** and the **Reason** (for example "Wrong grade
   delivered").
4. Choose how:
   - **Keep the goods in stock**: records the return for a credit only; nothing leaves stock.
   - **The supplier sends them again**: the PO line reopens for the replacement.
   - Neither: the goods leave stock and a follow-up asks the supplier for credit.
5. Click **Return goods**. The message offers the **Returns note**. If the supplier had already billed
   the goods, RL One then asks for its credit note ([below](#goods-the-supplier-has-billed)).
6. Print the returns note and send it with the goods.

## Goods the supplier has billed

Goods on a supplier invoice, posted or not, can go back. The invoice stays as it is and the supplier
owes a credit note:

- After **Return goods**, **Record a supplier's credit note** opens with the goods, the PO and what they were
  billed at filled in. If its credit note is in hand, type the **Credit note no.** and date, check the
  tax, and record it. If not, close it.
- Until then the return shows the invoice under **Billed on** with **credit due**, and a
  [follow-up](supplier-follow-ups.md) asks for the credit. When it comes, click **Credit note** on the
  return, or **Record credit note** on [Supplier invoices](match-a-supplier-invoice.md) and press
  **Credited**. **Billed on** then says **settled**.
- Goods the supplier has credited already, as damaged say, are not asked for again: only what is billed
  and not credited is.
- Goods from the receipt that aren't billed yet count as going back first.
- With **The supplier sends them again** the credit is still asked for: the replacement is received
  and billed on its own.

Recording a credit note needs `costs.view`, with `purchasing.edit` or `invoicing.edit`. Without them the
follow-up waits for someone who has.

## The returns note

Says what is coming back, against which PO and delivery note, why, and what to do: "Please send
a replacement for these goods against the same purchase order", "Please issue a credit note for
these goods", or, when kept, "We are keeping these goods. Please issue a credit note for them."
It has a space for the supplier to sign for them. Printing records nothing. Reprint it from the
GRN's **Returns to supplier** panel or the Supplier returns report.

## Recorded by mistake

On the GRN's **Returns to supplier** panel, click **Cancel** on the return and give a **Reason**.
The goods go back on the pallets they came from and count as received on the PO again, and a
follow-up still asking for credit is cleared. The return stays on the receipt, marked cancelled
with who, when and why, and is left off the Supplier returns report. With no other return on it,
the receipt can then be cancelled too.

It is refused once its follow-up has been cleared (that says the supplier's credit was dealt
with), or once the replacement has been received: cancel that receipt first.

## Good to know

- Returns on lines that pay for outwork or a back-to-back job are refused: cancel the receipt.
- A whole receipt booked by mistake is [cancelled](cancel-a-goods-receipt.md), not returned.
- Each return has a speech bubble for comments and a paperclip for its files (the supplier's credit
  note, a photo) and history.
- The **How** column on lists reads **For credit**, **Kept in stock**, **To be sent again** or
  **Cancelled**.

## Coming from the old system

Replaces Return (`PCKt001err`) and the Supplier Returns report (`PCKp062`). The buyer says
whether the supplier will send the goods again.

## Related

- [Goods received](goods-received.md)
- [Supplier follow-ups](supplier-follow-ups.md)
- [Purchasing reports](purchasing-reports.md)
