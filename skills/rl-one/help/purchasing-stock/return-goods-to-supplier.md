---
title: Return goods to a supplier
summary: Send goods from a receipt back to the supplier for credit or replacement, and print the returns note.
screens: ["/goods-in/$grnNo", "/supplier-returns/$returnId/print", "/reports/supplier-returns"]
roles: [purchasing, manager, admin]
---

# Return goods to a supplier

Wrong grade, damaged, not what was ordered: record the return against the receipt line it came
in on, print a returns note to go back with the goods, and tell RL One whether to expect a
replacement or a credit.

## Where

The GRN's page → **Return** on the line. Needs `purchasing.edit`. All returns are on Reports →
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
5. Click **Return goods**. The message offers the **Returns note**.
6. Print the returns note and send it with the goods.

## The returns note

Says what is coming back, against which PO and delivery note, why, and what to do: "Please send
a replacement for these goods against the same purchase order", "Please issue a credit note for
these goods", or, when kept, "We are keeping these goods. Please issue a credit note for them."
It has a space for the supplier to sign for them. Printing records nothing. Reprint it from the
GRN's **Returns to supplier** panel or the Supplier returns report.

## Good to know

- Goods on a supplier invoice can't be returned out of stock until they are cleared from the
  invoice; goods kept in stock can still be returned for a credit.
- Returns on lines that pay for outwork or a back-to-back job are refused: cancel the receipt.
- A whole receipt booked by mistake is [cancelled](cancel-a-goods-receipt.md), not returned.
- The **How** column on lists reads **For credit**, **Kept in stock** or **To be sent again**.

## Coming from the old system

Replaces Return (`PCKt001err`) and the Supplier Returns report (`PCKp062`). The buyer says
whether the supplier will send the goods again.

## Related

- [Goods received](goods-received.md)
- [Supplier follow-ups](supplier-follow-ups.md)
- [Purchasing reports](purchasing-reports.md)
