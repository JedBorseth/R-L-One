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

Purchasing → Board orders → **Board decisions**. Anyone with `purchasing.view` sees it.

- **Send** a job and **cancel** a decision: the office (`orders.edit` or `purchasing.edit`).
- **Decide** and **Send back**: `purchasing.decide` (Purchasing, Manager, Admin).
- **Process** (raise the PO or print the job sheet): `purchasing.edit`. Issuing the board as you
  process also needs `production.book` or `stock.edit` (Purchasing, Manager, Admin; not Order
  desk, who go straight to the docket).

## Tabs

**Awaiting decision** (the decider's queue), **Ready to process** and **Sent back** (the
office's), and **All**. The page opens on the tab that is yours.

Each tab is a table with a row per job: the order, customer, item, **Board needed by**,
**Customer due**, the **Decision**, and **Notes and questions**, which is never cut short: why a
job was sent back is there in full. Click a heading to sort. The
button at the end of the row is the next thing to do; **⋯** has the rest (**Change decision**,
**Send back**, **Cancel decision**). The arrow at the start of a row opens its history.

## 1. Send a job for a decision

On the job's page, in the yellow note about its board, click **Send for board decision**, add a **Note for the decider**, and click
**Send for decision**. (Or tick "Send for a board decision" on the order line when entering the
order.) The job shows **Waiting for a decision**.

## 2. Decide

You don't need the printed docket to decide. **Job sheet** (the docket) on each row says whether it is
**Printed** (and when), **Not printed yet**, or **Reprint needed**, and **View job sheet** (the clipboard at the end of the row)
opens it beside the list. Viewing records nothing.

1. On **Awaiting decision**, click **Decide** on the job.
2. The dialog shows what the job needs, **Board needed by** and **Customer due** (see
   [When the board is needed](#when-the-board-is-needed)), anything **Already covered**, and
   any questions and answers so far. A partition shows how many come out of a sheet, how, and the
   sheets that takes.
3. Choose where the board comes from:
   - **Use stock sheets**: pick a sheet in the [stock board picker](#the-stock-board-picker),
     and check **Sheets to use**. Too few for the job shows how many are short; more than 10%
     short, the rest stays on [Board to order](board-to-order.md) for the item's own board, and
     the job sheet prints both.
   - **Order board**: **Supplier**, **Sheets**, price and **Due**, prefilled from Board to
     order's proposal. When the item has mill scores, **With mill scores** is ticked: untick
     it to order plain sheets ([with or without mill scores](order-board-with-or-without-mill-scores.md)).
4. If the item has another component (a second component, or a laminated item's inner sleeve)
   still short of board, the dialog names it with its sheets and supplier. Leave **Order this too
   when the office processes it** ticked to settle all the job's board at once, or untick it to
   leave that component on [Board to order](board-to-order.md).
5. Optionally a **Note for the office**, then **Use stock sheets** or **Order board**.

The job moves to **Decided, to process**. **Change decision** changes it until it is processed.

## Send back with a question

To ask the office something instead, click **⋯** on the row, then **Send back**, enter a **Question or reason**, and
confirm. The question is required: **Send back** with it empty is refused. Send back orders
nothing, so until the office answers, the job has no board on the way. What happens next:

- The job moves to **Sent back** and shows on the office's dashboard in **Board decisions sent
  back**, with the question, who sent it back and when, and the customer's due date.
- Whoever sent the job for a decision is told on the bell (and their phone or computer, if they
  turned notifications on).
- The office clicks **Answer** (on the dashboard) or **Send again** (here), types the
  **Answer**, and clicks **Send again**. The job goes back to **Awaiting decision**, and whoever
  sent it back is told the answer on the bell.
- The questions and answers stay together on the decision: the row shows them under
  **Notes and questions**, and the **Decide** dialog shows them at the top.

## The stock board picker

Lists every stock board with free sheets, of any grade, best use first; sheets with too few free
for the job come after the rest. For each sheet:

- **Sheet** (its size in inches), **Board** (its grade), **Free** sheets (red when fewer
  than the job needs). Free leaves out sheets promised to other jobs, which **Promised** shows
  when any sheet listed has some.
- **Up**: how many of the job's blanks one sheet gives; **turned** when some of them lie the other
  way round on the sheet.
- **% used**: the area of the blanks cut from one sheet over the sheet's area. The rest is
  trim, so a higher % wastes less board.
- **Sheets** the job needs of it and, with `costs.view`, their **Cost** at the free pallets'
  cost.
- A sheet whose board is not the item's is marked **Not the item's board**, saying how it
  differs (for example "44 ECT, not 32 ECT; B flute, not C").

Filters: **Grade** (ECT or test), **Flute**, **Liner** (when stock has more than one), **Item's
board only**, **Blank fits** (on at first) and **Enough free stock**. The best-fitting sheet of
the item's own board with enough free is chosen to start with; the line under the list says what the chosen
sheet gives.

A job put on another grade is issued that board as its own (not as a substitute), and the
sheets it needs are the sheets decided.

## 3. Process

On **Ready to process**:

- An order: click **Raise board PO**. The PO is raised for the job, as from Board to order. It
  is refused if the job's board is already covered by then, so it is never ordered twice.
  When the supplier has a board PO that has not been printed or sent yet, RL One asks first:
  **Add to PO N** puts the sheets on it, so the supplier gets one PO for several jobs, or
  **Raise a new PO**.
  It prints the item's [linerboard combination](../estimating/linerboard-combination.md), as
  every board PO does.
- Either way, when the decision orders the other components too, their sheets go on the same PO
  (or their own supplier's), or free sheets of their size are held for the job. One that can't be
  ordered (no supplier, say) stays on Board to order, and the row's history says so.
- Stock sheets: click **Process and print**, and choose whether to issue the board first (below).
  The job sheet then opens to print, with the stock sheet, its size, number up and sheets.
  **Print job sheet** reprints it later.

### Issue the board before the docket prints

**Process and print** asks whether to issue the sheets to the job now, so the docket prints the
quantity **Issued**:

1. **Sheets to issue** starts at the sheets the job needs plus the usual 5%. Change it, or the
   **Extra sheets** percent (0 to 10), as when
   [issuing from the job's page](../production/issue-board.md).
2. **Take from** shows which PO the sheets come from: the oldest first, unless you pick one.
3. Click **Issue board and print docket**. The sheets come off stock, the decision is processed
   and the docket opens.

**Print docket without issuing** processes the job and leaves the board to be issued later, from
the job's page. If the decision is changed while you have it open, the dialog starts over on the
new sheets and says so; the old ones can't be issued. If the issue is refused (another job took the sheets, say), the dialog says why:
nothing is issued or processed and the docket does not open, so change the sheets or the PO and
try again. A job with board already issued shows how much instead of asking. Board being ordered
from a supplier is not offered: it is issued once it has come in.

On **Sent back**, read the question and click **Send again** with an **Answer**, or
**Cancel decision** if it is no longer needed.

## When the board is needed

Each job shows **Board needed by** and **Customer due** side by side, the same as on
[Board to order](board-to-order.md):

- **Customer due** is the due date on the customer's order line (the job's own for a stock job).
- **Board needed by** is the board required date typed on the order, else the day of the job's
  first planned step that is not done yet, else an estimate, marked **est.**: a few of the plant's working
  days before the customer's due date. Catch-up days and days the plant is closed don't count.
  The number of days is **Board needed by** on Setup → [Production
  calendar](../production/production-calendar.md) (3 to start with).
- **Order board** proposes **Board needed by** as the board's **Due** date.

## Good to know

- "Sheets not known" is a partition with no pieces on file. **Open the item** and
  [put them on it](../estimating/complete-an-old-item.md), or choose stock sheets and type how many.
- **Trim** of the job's grade with free sheets is listed first in the stock board picker, with a
  **Trim $0** badge. When one trim size covers the whole job, it is picked to start with ("Trim
  … covers this job at $0"). Quotes still price the job at full board cost. See
  [Trim](trim.md).

- Each step is kept with who and when; the arrow at the start of a row, and the job's page, show it.
- The dashboard panel **Board decisions sent back** shows on the Overview, Sales and Purchasing
  dashboards for the office. If you arranged your own dashboard before it existed, add it with
  **Customize**.
- A job on a stock decision leaves Board to order at once and shows as from stock.
- Board to order's **Use stock board** decides stock sheets the same way, in one step (see
  [Order board for jobs](board-to-order.md)).
- The decision is the exact sheets the job needs; any overage is added when the board is
  issued.
- Cancelling or completing the job cancels its open decision.
- Stock sheets decided for a job are **promised** to it: another job can't be decided onto them,
  and shows its board in stock only from what is left. A job whose item is cut from the stock
  sheet is promised its sheets when it is raised. "Only 200 free sheets of … are left" names the
  jobs that have the rest: choose fewer, another sheet, or order; or use **Change decision** on
  the other job. The sheets stay in free stock until production issues them.
- The decision comes before the docket, because the docket prints the stock sheet chosen. If the
  docket was printed first, choosing stock sheets (or changing or dropping them) makes that copy
  void: its row says **Reprint needed** until it is printed again. Choosing **Order board** does not.
- The order uses the item's grade and sheet size: to change either, change the item.
- The job's page (**Board needed**) and its job sheet show the board's MSF, before and after
  the decision.

## Coming from the old system

New in RL One. The old system settled board where the order was keyed ("Use Stock Board", or the
item's supplier) and recorded nobody's choice.

## Related

- [Order board for jobs](board-to-order.md)
- [Board inventory](reorder-stock-sheets.md)
- [Production area](../production/README.md): job sheets and issuing board
