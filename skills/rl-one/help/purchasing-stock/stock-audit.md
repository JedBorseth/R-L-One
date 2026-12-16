---
title: Stock audit
summary: Every stock movement, newest first, with its type, reference and reason.
screens: ["/stock/movements"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Stock audit

Every stock movement, newest first: goods in, production, despatch, issues, adjustments and
transfers. Use it to find out why a part's stock is what it is.

## Where

Stock → **Stock audit**. Needs `stock.view`. A part's page shows its own recent movements with a
link here.

## Filters and columns

Filter by **Type**, **From** / **To** dates and part.

Columns: **When**, **Part**, **Type**, **Quantity**, **Unit cost** (costs only), **Reference**,
**Reason**, **Stock after**.

## Movement types

| Type | Made by |
| --- | --- |
| Goods received | A receipt at goods in (negative when a receipt is cancelled) |
| Produced | Booking a job to stock |
| Despatched | A despatch |
| Issued to job / Returned from job | Issuing material to a job, and returning it |
| Adjustment | [Adjust stock](adjust-stock.md) |
| Transfer out / Transfer in | [Transfer stock](transfer-and-allocate-stock.md) or customer location transfers |
| Returned to supplier | [A supplier return](return-goods-to-supplier.md) |
| Returned by customer | A customer return |
| Allocation | Allocating or freeing a pallet |
| Stocktake | [Posting a stocktake](run-a-stocktake.md), with the stocktake as reference |

## Coming from OrderlineBOX

Replaces the stock audit (`STKw002`).

## Related

- [Stock](stock.md)
- [Valuation and minimums](valuation-and-minimums.md)
