---
title: Goods received
summary: Find receipts (GRNs) and open follow-ups, read a goods received note, and print load tags for its pallets and board.
screens: ["/goods-in", "/goods-in/$grnNo", "/goods-in/$grnNo/tags"]
roles: [purchasing, manager, admin, accounts, estimating, sales, production, readonly]
---

# Goods received

Goods received against purchase orders, and what to take up with suppliers.

## Where

Purchasing → **Goods received**. Needs `purchasing.view`.

## The list

- **Supplier follow-ups**: damaged or over-received goods to ask credit for, and lines closed
  short to ask the supplier to send the rest. See [Supplier follow-ups](supplier-follow-ups.md).
- **Receipts**: filter by **Supplier** (by name), **PO no.**, **Received from** / **Received to**.
  Columns: **GRN**, **PO**, **Supplier**, **Received on**, **Advice no.**, **Lines**,
  **Quantity**. Click a GRN to open it. A cancelled receipt stays on the list, marked
  **Cancelled** with its quantity struck through.
- **Receive by supplier** books one delivery note across several POs
  ([Receive by supplier](receive-by-supplier.md)).

## A goods received note

- **Receipt**: the purchase order, **Received on**, **Supplier advice no.**
- **Lines**: **PO line**, **Part**, **Quantity**, **Damaged**, **Closed the line**, and the
  **Pallets** it made. Each line has **Return** to send goods back to the supplier.
- **Returns to supplier** from this receipt, with their returns notes.
- **Supplier follow-ups** on the lines it booked.
- **Cancel receipt** for a receipt booked by mistake.

These are on its **Details** tab. **Documents** keeps its files, such as the delivery note or a
photo of damaged goods (**Photos of the damage** above the lines goes there when some came in
damaged); **Comments** and **History** are beside it
([A record's tabs](../general/record-tabs.md)).

A cancelled GRN says who cancelled it, when and why: "It counts for nothing."

## Load tags

**Load tags** on a receipt that made pallets opens a PDF with one tag for each: item, quantity, PO, the
day it was received, and the job if it was bought for one. **Print** or **Download PDF** from there.
It is optional: nothing waits for a tag. Untick a pallet to leave its tag out.

Board prints a tag for each stack: the grade and size in inches, the item and job it was bought for
(or "Stock board"), the PO and the sheets in the stack. Type **Sheets in a stack** when it came in
more than one: 1,000 sheets at 400 prints tags for 400, 400 and 200. Left blank, the line prints one
tag. This only counts the tags; the stock stays one total of sheets. Rolls and goods that aren't
stocked have none.

## Related

- [Receive goods](receive-goods.md)
- [Cancel a goods receipt](cancel-a-goods-receipt.md)
- [Return goods to a supplier](return-goods-to-supplier.md)
- [Unmatched receipts and supplier invoices](purchasing-reports.md)
