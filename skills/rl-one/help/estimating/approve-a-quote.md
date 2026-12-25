---
title: Submit a quote for approval, and approve one
summary: When a quote needs approval, how the author submits it, and how an approver approves, sends back or rejects it.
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
- its largest quantity's total is under **Auto-approve under**.

With nobody named, nothing needs approval. An approver must be named there **and** hold
`quotes.approve` (Quoting, Manager, Admin).

The quote's approval badge reads Needs approval, Awaiting approval, Approved, Changes asked or
Rejected.

## Submit (the author)

1. Finish the quote: it needs a customer and at least one priced quantity.
2. In the **Approval** panel, click **Submit for approval**. The quote is saved first.
3. Check the prices in the dialog, write a **Note to the approver** (target price, competitor,
   rush, anything unusual) and click **Submit for approval**.

While it waits, only an approver can change it. To change it yourself, click **Withdraw** in the
panel, edit, then submit again. If the approver asks for changes, the panel shows their comment:
update the quote, save it, and click **Submit again**.

## Decide (the approver)

1. Open the dashboard's **Quotes to approve** card, or Quotes → **Needs my approval**.
2. Open the quote. The Approval panel shows the author's note and, per quantity, cost,
   price, totals and margin (margins under the **Minimum margin** are flagged).
3. You can edit the quote first if a price needs a nudge.
4. Click **Approve**, **Send back with comments** or **Reject**. A comment is needed to send back
   or reject.

## Good to know

- Approving saves the quote first, so what you approve is what is on screen.
- If someone who is not an approver changes an approved quote's prices or inputs, it goes back
  to needing approval (the screen warns before saving). Notes and requirements don't count.
- The same goes for a quote an approver made: once someone who is not an approver changes its
  prices or inputs, it needs approval, and the Approval panel shows after they save. They can
  submit it, or withdraw it.
- Saving a draft also brings its prices up to today's rates. If that moves them, it counts as
  changing the prices.
- A quote converted by AI must be marked checked before it can be submitted or approved.
- Each step is recorded in the quote's History with who and when.

## Related

- [Quote editor](quote-editor.md)
- [Send a quote](send-a-quote.md)
- [Quoting rates and settings](quoting-rates.md)
