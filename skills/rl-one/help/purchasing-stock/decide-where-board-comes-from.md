---
title: Decide where a job's board comes from (Board decisions)
summary: Send a job for a board decision, choose stock sheets or an order, and process the decision into a board PO or a job sheet.
screens: ["/board-decisions"]
roles: [purchasing, manager, admin, sales, estimating, production, accounts, readonly]
---

# Decide where a job's board comes from

The office hands a job to whoever decides board sourcing. They choose **stock sheets** on hand
or an **order** from a supplier, or send it back with a question. The office then processes it.

## Where

Purchasing → **Board decisions**. Anyone with `purchasing.view` sees it.

- **Send** a job and **cancel** a decision: the office (`orders.edit` or `purchasing.edit`).
- **Decide** and **Send back**: `purchasing.decide` (Purchasing / Stores, Manager, Admin).
- **Process** (raise the PO or print the job sheet): `purchasing.edit`.

## Tabs

**Awaiting decision** (the decider's queue), **Ready to process** and **Sent back** (the
office's), and **All**. The page opens on the tab that is yours.

## 1. Send a job for a decision

On the job's page click **Send for board decision**, add a **Note for the decider**, and click
**Send for decision**. (Or tick "Send for a board decision" on the order line when entering the
order.) The job shows **Waiting for a decision**.

## 2. Decide

1. On **Awaiting decision**, click **Decide** on the job.
2. The dialog shows what the job needs and anything **Already covered**.
3. Choose where the board comes from:
   - **Use stock sheets**: pick a stock sheet of the job's grade (each shows how many up it
     takes), and **Sheets to use**.
   - **Order board**: **Supplier**, **Sheets**, price and **Due**, prefilled from Board to
     order's proposal.
4. Optionally a **Note for the office**, then **Use stock sheets** or **Order board**.

The job moves to **Decided, to process**. **Change decision** changes it until it is processed.
To ask a question instead, click **Send back**, enter a **Question or reason**, and confirm.

## 3. Process

On **Ready to process**:

- An order: click **Raise board PO**. The PO is raised for the job, as from Board to order. It
  is refused if the job's board is already covered by then, so it is never ordered twice.
- Stock sheets: click **Process and print job sheet**. The job sheet prints with the stock
  sheet, its size, number up and sheets. **Print job sheet** reprints it later.

On **Sent back**, read the question and click **Send again** with an **Answer or note**, or
**Cancel decision** if it is no longer needed.

## Good to know

- Each step is kept with who and when; **History** on a card, and the job's page, show it.
- A job on a stock decision leaves Board to order and shows as from stock.
- Cancelling or completing the job cancels its open decision.
- The decision does not reserve or issue the stock sheets to the job; production issues them.
- The order uses the item's grade and sheet size: to change either, change the item.
- The job's page (**Board needed**) and its job sheet show the board's MSF, before and after
  the decision.

## Coming from OrderlineBOX

New in RL One. OrderlineBOX settled board where the order was keyed ("Use Stock Board", or the
item's supplier) and recorded nobody's choice.

## Related

- [Order board for jobs](board-to-order.md)
- [Board stock](reorder-stock-sheets.md)
- [Production area](../production/README.md): job sheets and issuing board
