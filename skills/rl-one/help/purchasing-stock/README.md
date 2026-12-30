---
title: Purchasing and stock
summary: How board and bought-in goods are ordered, received and stocked, who does what, and the words the screens use.
screens: []
roles: [purchasing, manager, admin, production, accounts, readonly]
---

# Purchasing and stock

This area covers everything RL Packaging buys and keeps: board for jobs and stock sheets,
chipboard rolls, sundries, bought-in products, and the finished boxes sitting in stock on
pallets. Two sidebar sections hold it: **Purchasing** and **Inventory**, plus a set of reports under
**Reports**.

## How board flows

1. **A job needs board.** Every open job whose item is made on mill board and has no board
   ordered, held or issued shows on [Board to order](board-to-order.md).
2. **Where does it come from?** Either straight from Board to order (the buyer accepts or changes
   the proposed PO line), or the office sends the job for a
   [board decision](decide-where-board-comes-from.md): the decider picks **stock sheets** on hand
   or an **order** from a supplier.
3. **The PO.** RL One raises one board PO per supplier. Stock sheet sizes are re-ordered against
   their minimum from [Board inventory](reorder-stock-sheets.md), not per job.
4. **Send it.** [Print or mark the PO as sent](send-a-purchase-order.md); a printed or sent PO
   locks against changes.
5. **Chase it.** The [PO chase list](chase-late-purchase-orders.md) and
   [Collection schedule](collection-schedule.md) show what is late or due;
   [Expected deliveries](expected-deliveries.md) keeps the day each line is really expected
   (its ETA), apart from the due date.
6. **Goods in.** [Receive goods](receive-goods.md) against the PO, or a whole delivery note
   [by supplier](receive-by-supplier.md). Board bought for a job is held (allocated) for that job.
7. **Issue.** Production issues the board to the job from the job's page (**Issue material**);
   see the [production area](../production/README.md). The job is costed with what is issued.
8. **Pay.** Accounts [matches the supplier's invoice](match-a-supplier-invoice.md) to the receipts.

Bought-in products and sundries follow the same path from step 3: a
[purchase order](raise-a-purchase-order.md), receipt, invoice. A
[back-to-back order](back-to-back-order.md) makes the customer's sales order and the supplier's
PO together.

## Finished stock and pallets

Stock is held on **pallets**: each pallet is one part, one quantity, at one location, either
**free** or **allocated** to a job. Goods in, booking production to stock, shipping, issues,
adjustments, transfers and stocktakes all move pallets, and every move is written to the
[Inventory audit](stock-audit.md). Finished boxes are on [Inventory](stock.md); board sheet sizes on
[Board inventory](reorder-stock-sheets.md).

## Who does what

| Role | In this area |
| --- | --- |
| Purchasing | Everything: suppliers, POs, board decisions, goods in, returns, stock adjustments and stocktakes. Sees costs. |
| Warehouse / Shipping | Receives goods and returns them to the supplier, issues board to jobs, edits stock parts, transfers, allocates, adjusts stock and runs stocktakes. Sees suppliers and POs but raises none. No costs. |
| Order desk | Suppliers and POs: raises, changes and sends them. Sees costs. Receives nothing and changes no stock. |
| Production / Planning | Sees it all; edits stock parts, transfers and allocates pallets, adjusts stock, counts and posts stocktakes. No costs. |
| Accounts | Sees it all with costs; marks supplier invoices posted. |
| Quoting | Sees it, with costs (so Board to order and Supplier invoices open). |
| Sales / CSR, Read-only | Can look at suppliers, POs and stock, without costs; changes nothing here. |
| Shop floor | Stock screens and Expected deliveries (to see what is coming, not change it), no costs. |
| Manager, Admin | Everything. |

Money (prices, PO values, stock values) shows only to people with **costs.view** (Order desk,
Quoting, Purchasing, Accounts, Manager, Admin). Others see quantities with the money columns left
out.

## Pages in this area

**Purchasing**

- [Suppliers](suppliers.md): the supplier list and a supplier's page.
- [Add or edit a supplier](add-a-supplier.md), [contacts and addresses](supplier-contacts-and-addresses.md), [supplier prices](supplier-prices.md).
- [Purchase orders](purchase-orders.md): the PO list. [A purchase order's page](purchase-order-page.md).
- [Raise a purchase order](raise-a-purchase-order.md), [change or cancel one](change-or-cancel-a-po.md).
- [Back-to-back order](back-to-back-order.md), [order chipboard rolls](order-chipboard-rolls.md), [order bought-in and kit parts](order-bought-in-and-kit-parts.md).
- [To order](to-order.md): one page with a tab for board, stock sheets, rolls, ink, tooling and empty pallets, and every PO not sent.
- [Board to order](board-to-order.md), [Board decisions](decide-where-board-comes-from.md).
- [Send a PO](send-a-purchase-order.md), [Print board orders](print-board-orders.md).
- [PO order book](po-order-book.md), [PO chase list](chase-late-purchase-orders.md), [Collection schedule](collection-schedule.md).
- [Expected deliveries](expected-deliveries.md): what is still to arrive, by day, with ETAs, a calendar and the forklift tablet view.
- [Receive goods](receive-goods.md), [Receive by supplier](receive-by-supplier.md), [Goods received](goods-received.md), [Cancel a goods receipt](cancel-a-goods-receipt.md), [Supplier follow-ups](supplier-follow-ups.md).
- [Return goods to a supplier](return-goods-to-supplier.md), [Match a supplier invoice](match-a-supplier-invoice.md).
- [Supplier quote requests](supplier-quote-requests.md), [Delete board orders](delete-board-orders.md).

**Inventory**

- [Inventory](stock.md) and a part's page, [add or edit a stock part](add-or-edit-a-stock-part.md).
- [Board inventory and re-ordering stock sheets](reorder-stock-sheets.md), [set minimums](set-minimum-stock.md).
- [Roll stock](roll-stock.md), [Roll stock to order](roll-stock-to-order.md) (a full truck of rolls) and [Roll grades](roll-grades.md).
- [Ink](ink.md) (each ink colour as stock) and [Ink to order](ink-to-order.md) (inks short for jobs or below minimum, raised as one ink PO).
- [Empty pallets](empty-pallets.md): pallet sizes, the count of empty pallets (used up by bookings, reused, taken off) and pallets to order.
- [Adjust stock](adjust-stock.md), [used in warehouse](used-in-warehouse.md), [transfer and allocate](transfer-and-allocate-stock.md).
- [Finished stock](finished-stock.md), [inventory by location](stock-by-location.md), [customer location inventory](customer-location-stock.md).
- [Trim](trim.md) and [trace a board PO](trace-a-board-po.md): offcuts reused at $0, and recall tracing from a board PO.
- [Inventory audit](stock-audit.md), [Valuation and minimums](valuation-and-minimums.md).
- [Run a stocktake](run-a-stocktake.md), [count on a phone or tablet](count-a-stocktake.md).

**Reports**: [purchasing reports](purchasing-reports.md), [stock lists](stock-reports.md), [stock valuations](stock-valuation-reports.md).

## Words

- **Board**: corrugated sheets. A sheet size is **width × length** in inches (`48 × 96 in`).
- **Board grade**: the board's make-up and test, like `ECT 32 C`.
- **Stock sheet / stock board**: a sheet size RL keeps in stock for any job, re-ordered against a minimum.
- **Custom sheets** (job board, mill board): board bought for one job, at the item's sheet size; held for that job when it arrives.
- **Trim**: offcuts of board big enough to use again, kept in stock by size like stock sheets.
- **Overrun**: finished goods a job made beyond its order, sent to stock when the job is closed out.
- **Types of stock**: the Stock tabs, Stock sheets, Finished, Rolls, Trim, Overrun, Custom sheets and Other.
- **Roll**: chipboard on a roll, bought by the ton, stocked in pounds, shown as tons, pounds, MSF and linear feet.
- **MSF**: thousand square feet. Board is priced per MSF from the supplier's price bands.
- **Number up**: how many blanks one sheet gives.
- **Board decision**: the choice of stock sheets or an order for a job, made by whoever holds the decide permission.
- **Top-up**: a proposal for the rest of a job's board when part is already covered.
- **PO**: purchase order. Types: Board, Sundry, Stocked product, Back-to-back. Categories: Raw material, Outwork, Bought-in, Sundries.
- **Locked**: a PO that has been printed or sent; unlock it to change it.
- **GRN**: goods received note, one receipt against one PO.
- **Supplier advice note**: the supplier's delivery note number, typed at goods in.
- **Shipping tolerance**: how far over or under a delivery may be (default ±10%).
- **Follow-up**: a flag to ask a supplier for credit or to send the rest.
- **Return**: goods sent back to a supplier from a receipt, with a printed returns note.
- **Collection**: goods RL's own truck picks up from a supplier. Collection status: On order, Ready, Collected, Late.
- **Chase**: calling a supplier about a late or due PO line.
- **Acknowledged (Ack)**: the supplier has confirmed a PO line.
- **Supplier quote request**: asking a supplier to price an item at some quantities.
- **Pallet**: the unit of stock. **Free** or **allocated** (held for a job).
- **On hand / physical**: stock on pallets. **Free**: not allocated. **On order**: still to come on POs. **Required**: needed by open jobs or orders.
- **Available**: on hand less allocated, plus on order (Board inventory); stock + on order − required (Material stock list).
- **Location**: where a pallet sits (a bin or bay); a **warehouse** groups locations. A **customer location** is a site of the customer's own where RL keeps that customer's stock.
- **Minimum / re-order level**: the stock a part should not drop below, and the level at which to re-order.
- **Stocktake**: a frozen count list, counted live, posted as adjustments in one step.
- **Valuation**: stock value at each pallet's own unit cost, as at any date.
- **Inventory audit**: every stock movement, with its reason.
