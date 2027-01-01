---
title: Inventory audit
summary: Every stock movement, newest first, with its type, reference and reason.
screens: ["/stock/movements"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Inventory audit

Every stock movement, newest first: goods in, production, shipping, issues, adjustments,
warehouse use and transfers. Use it to find out why a part's stock is what it is.

## Where

Inventory → Trim, tracing and audit → **Inventory audit**. Needs `stock.view`. A part's page shows its own recent movements with a
link here.

## Changing stock

The audit only shows movements. To correct a quantity, click **Adjust stock** at the top (needs
`stock.adjust`: Production / Planning, Purchasing, Warehouse / Shipping, Manager or Admin; without
it the page says so). See [Adjust stock](adjust-stock.md); the adjustment then shows here as an
**Adjustment**.

## Filters and columns

The list is by **Date**, the latest first. Click **Date** to turn it round: the whole list is sorted, not
only the rows loaded.

Filter by **Type**, **From** / **To** dates (by **Date**) and part.

Columns: **Date** (the day it happened, from its receipt, BOL, issue or adjustment; stock value at a
date goes by it), **Keyed** (when it was entered), **Part**, **Pallet**, **Location** (where the stock
left or came to), **Type**, **Unit cost** (costs only), **Reference**,
**Reason code**, **Reason**, **By** (who made the movement; blank for imported history),
**Adjustment** (how much the movement added or took away, whatever its type), **Value** (that much at
its unit cost; costs only) and **Stock on hand** (the part's stock after the movement). The CSV has
them all; a narrow screen leaves some out.

Stock our own warehouse team used is a **Warehouse use** movement, not an **Adjustment**: see
[Used in warehouse](used-in-warehouse.md).

## Movement types

| Type | Made by |
| --- | --- |
| Goods received | A receipt at goods in (negative when a receipt is cancelled) |
| Produced | Booking a job to stock |
| Shipped | A shipment |
| Issued to job / Returned from job | Issuing material to a job, and returning it |
| Adjustment | [Adjust stock](adjust-stock.md) |
| Transfer out / Transfer in | [Transfer stock](transfer-and-allocate-stock.md) or customer location transfers |
| Returned to supplier | [A supplier return](return-goods-to-supplier.md) |
| Returned by customer | A customer return |
| Allocation | Allocating or freeing a pallet |
| Stocktake | [Posting a stocktake](run-a-stocktake.md), with the stocktake as reference |

## Coming from the old system

Replaces the stock audit (`STKw002`).

## Related

- [Inventory](stock.md)
- [Adjust stock](adjust-stock.md)
- [Valuation and minimums](valuation-and-minimums.md)
