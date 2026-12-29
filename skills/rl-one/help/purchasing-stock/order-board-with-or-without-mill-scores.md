---
title: Order board with or without mill scores
summary: Choose whether a job's board sheets come from the mill scored with the item's mill scores (the default) or plain, and change it on the PO line before it is printed.
screens: ["/board-to-order", "/board-decisions", "/purchasing/$poNo"]
roles: [purchasing, manager, admin]
---

# Order board with or without mill scores

When a job's item has **mill scores** (the scores across the sheet, set in the item's score
editor), its board can come from the mill already scored, or plain so you score it yourself
(for example to cut the sheets down first). RL One orders **with mill scores** unless you
untick it.

## Where

- **Board to order**: each job line whose sheet has mill scores shows **With mill scores
  (5.875 – 4.375 – 5.875″)**, ticked.
- **Board decisions**: the **Decide** dialog shows the same tick under **Order board**.
- **The PO page**: the board line's **Mill scores** column has them, or **No mill scores**; **Line
  actions → Edit** has the tick.

Needs `purchasing.edit` to raise or edit the PO, and `purchasing.decide` to decide.

## Steps

1. On [Board to order](board-to-order.md), leave **With mill scores** ticked to order scored
   sheets, or untick it to order plain sheets. The line then says the PO will print "No mill
   scores".
2. Tick the line and raise the PO as usual.
3. To change it later, open the PO, choose **Line actions → Edit** on the board line, tick or
   untick **With mill scores**, and **Save**.

A [board decision](decide-where-board-comes-from.md) to order works the same way: the tick is
in the Decide dialog, and the PO raised when it is processed takes it.

## What the PO prints

- With mill scores: **Mill scores 5.875 – 4.375 – 5.875″** under the board line, in inches.
- Without: **No mill scores**.
- A line with no mill scores to choose prints neither.

## Good to know

- Only board lines for a job (customer order or stock job) whose item has mill scores offer the
  choice. Stock sheets re-ordered against their minimum, an item's second component without
  scores, and a laminated item's inner sleeve show no tick.
- An item's second component orders with its own mill scores.
- The PO line keeps the scores it was raised with, so the PO prints what was ordered even if
  the item changes later. A board line added by hand for a job takes the item's scores when it
  is the item's grade and sheet width.
- A printed or sent PO is locked: unlock it to change the choice, then print or send it again
  ([Change or cancel a PO](change-or-cancel-a-po.md)).
- POs raised before this was added show no mill scores.

## Coming from the old system

Replaces the **Scores?** tick on the board section of Create Order (`PCKt001eb`), which said
the board was ordered pre-scored.

## Related

- [Board to order](board-to-order.md)
- [Decide where a job's board comes from](decide-where-board-comes-from.md)
- [Print board orders](print-board-orders.md)
