---
title: Supplier follow-ups
summary: Flags raised at goods in to ask a supplier for credit or to send the rest, and how to clear them.
screens: ["/goods-in", "/goods-in/$grnNo", "/purchasing/$poNo"]
roles: [purchasing, manager, admin]
---

# Supplier follow-ups

Goods in raises a follow-up on a PO line whenever there is something to take up with the
supplier. They stay open until someone clears them.

## What raises one

| Reason | Ask the supplier |
| --- | --- |
| Damaged goods recorded at goods in | **Ask supplier for credit** |
| Board that came as another size or grade | **Ask supplier for credit** |
| Received over the ordered quantity | **Ask supplier for credit** |
| Goods returned to the supplier for credit | **Ask supplier for credit** |
| Goods returned that the supplier had billed, even when it sends them again | **Ask supplier for credit** |
| Goods the supplier billed that have not come (**Billed, not received**) | **Ask supplier for credit** |
| Line closed short by more than the tolerance, when asked to | **Ask supplier to send the rest** |

## Where they show

On Goods received (**Supplier follow-ups**, across all POs), on the PO's page, on each GRN, and
as a **Follow up** flag on the PO and its line. Each is a row: what to ask for, the reason and
quantity, the line and item, the GRN, when it was raised and any note.

A **Not what was ordered** row has **Accept board** while its sheets are set aside: it lets the job use
them ([Not what was ordered](receive-goods.md#board-that-is-not-what-was-ordered)). The follow-up stays
open for the credit.

## Clear one

Needs `purchasing.edit`.

1. Take it up with the supplier.
2. Click **Clear** at the end of its row.
3. Optionally say **How it was resolved** (for example "Credit note received, or the rest
   arrives Friday").
4. Click **Clear follow-up**.

One asking for a credit clears itself when the supplier's credit note is recorded against it
([Supplier invoices](match-a-supplier-invoice.md), **Record credit note**), which Accounts can do too.

**Billed, not received** also goes by itself when the goods come. Goods credited as damaged or
over-delivered and sent back afterwards are not asked for again. Cancelling a PO clears what was asked
for on it, except credits still owed.

A cleared follow-up stays in the list as history, with who cleared it and when.

## Coming from the old system

New in RL One. The old system did not record damage or flag over- and short deliveries.

## Related

- [Receive goods](receive-goods.md)
- [Return goods to a supplier](return-goods-to-supplier.md)
