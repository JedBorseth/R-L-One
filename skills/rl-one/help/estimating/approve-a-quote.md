---
title: Submit a quote for approval, and approve one
summary: When a quote needs approval, how the author submits it, and how an approver approves it (all of it or price by price), sends it back, rejects it, or takes an approval back.
screens: ["/quotes/$quoteNo", "/quotes"]
roles: [sales, estimating, manager, admin]
---

# Submit a quote for approval, and approve one

When approval is turned on, a quote must be approved before it can be printed for the customer,
marked sent or converted. The author submits it; an approver checks prices and margins and
decides.

## When a quote needs approval

Set on Setup → Quoting rates → **Approval** ([Quoting rates](quoting-rates.md)): with
**Approval required** on "Every quote" and at least one approver named, a quote needs approval
unless:

- its author is one of the approvers, and nobody who isn't an approver has changed its customer,
  inputs or prices since, or
- its largest quantity's total is under **Auto-approve under**, and no quantity's margin is under the
  **Minimum margin**. A quote under the minimum margin needs approval however small it is; the
  Approval panel names the quantities (to staff who see margins). So does one with a cost missing (no
  board price, say), because its margin can't be worked out.

With nobody named, nothing needs approval. An approver must be named there **and** hold
`quotes.approve` (Quoting, Manager, Admin). If nobody named there holds it, anyone who does can
approve, so quotes don't get stuck.

The quote's approval badge reads Needs approval, Awaiting approval, Approved, Changes asked or
Rejected.

## Submit (the author)

1. Finish the quote: it needs a customer and at least one priced quantity.
2. In the **Approval** panel, click **Submit for approval**. The quote is saved first.
3. Check the prices in the dialog and who it goes to, write a **Note to the approver** (target
   price, competitor, rush, anything unusual) and click **Submit for approval**.

The panel then says who it is **Waiting for**. The approvers are notified on the bell and their phones, and reminded each working morning while it
waits. You're notified when it is approved, sent back or rejected.

While it waits, only an approver can change it. To change it yourself, click **Withdraw** in the
panel (its author, whoever last changed its prices and whoever submitted it can), edit, then submit
again. If the approver asks for changes, the panel shows their comment: update the quote, save it,
and click **Submit again**. The window repeats their comment, to check it is done before the quote
goes back to them.

### Submit a quote that needs no approval

An approver's own quote, or one under **Auto-approve under**, can be submitted too: when Claude
wrote it for you and you want to look it over first, or you want another approver's opinion.
Open the draft and choose **⋯** → **Submit for approval**. It goes on **Needs my approval** and
can't be printed for the customer, sent or converted until you or another approver approves it,
or you withdraw it.

Claude can do this as well: ask it to submit each quote it makes for approval. It makes quotes
under your name, so an approver's need no approval unless they are submitted. Claude can't
approve one; that is done on the screen.

## Decide (the approver)

1. Click the notification, or open the dashboard's **Quotes to approve** card or Quotes →
   **Needs my approval**.
2. Open the quote. The Approval panel shows the author's note, why the quote needs approval, the
   **Minimum margin**, and, per quantity, cost,
   price, totals and margin (margins under the **Minimum margin** are flagged). Under them is what is
   billed beside the prices: each die, plate or tooling charge, and the freight. **Check the prices**
   above it names typed prices older than the job, prices lower than the version the customer has, a
   bigger quantity that costs more each, and quantities with no cost. On a requote, a column gives
   the earlier version's price at each quantity. On a quote made from a request, **Asked for** says
   the board and print they wanted.
3. You can edit the quote first if a price needs a nudge.
4. To answer price by price, open **Answer each price**: untick **Approve** at a quantity you don't approve, and type a
   **Minimum / pc** where the price may come down, but no lower than that. Leave it all alone to
   approve every price as it is.
5. **The margin can't be worked out** shows when a cost is missing, and says which. Have it priced and
   saved, or send the quote back. To approve it all the same, tick **Approve it anyway: I know its
   margin isn't known**; the quote then says it was approved without knowing the margin.
6. Click **Approve**, **Send back with comments** or **Reject**. A comment is needed to send back
   or reject.

On **Needs my approval**, clicking a row opens the quote in a quick look beside the list with the
same Approval panel. Once you approve it, send it back or reject it, the next one waiting opens. The
oldest is first. The arrows at the top move between them without answering. To edit a quote first, click **Open full quote**.

A quantity you didn't approve can't go to the customer: its **Send** tick comes off. With a minimum,
the author can change a typed price down to it without asking you again.

## Take an approval back

On an approved draft or sent quote, an approver clicks **Take back approval** in the panel, says why
if it helps, and confirms. The quote waits for approval again and its author is told. The customer
still has any prices already sent.

## Good to know

- Approving saves the quote first, so what you approve is what is on screen.
- If someone who is not an approver changes an approved quote's prices, pallet price or inputs, it goes back
  to needing approval (the screen warns before saving), unless the typed price stays at or above the
  minimum the approver gave it. Notes and requirements don't count.
- The same goes for a quote an approver made: once someone who is not an approver changes its
  prices or inputs, it needs approval, and the Approval panel shows after they save. They can
  submit it, or withdraw it.
- Saving a draft also brings its prices up to today's rates. If that moves them, it counts as
  changing the prices.
- A quote converted by AI must be marked checked before it can be submitted or approved.
- An old quote brought in by the import becomes yours when you are the first to save it, mark it
  checked or submit it: it shows on your **Mine** tab, and an approver's then needs no approval.
- If the approval settings change so that a waiting quote no longer needs approval, it leaves
  approval by itself and its author is told. If the approvers change, it waits for the new ones.
- Don't want these on your phone? Turn off **Quote approvals** in
  [Notification settings](../general/comments-and-notifications.md).
- **Orders too.** A rep who types an order line's price below the quoted one gives a reason, and you
  are told. Under the minimum margin the line waits for your **Approve price** on the order
  ([How an order line is priced](../sales/how-a-line-is-priced.md#below-the-quoted-price)).
- Each step is recorded in the quote's History with who and when.

## Related

- [Quote editor](quote-editor.md)
- [Send a quote](send-a-quote.md)
- [Quoting rates and settings](quoting-rates.md)
