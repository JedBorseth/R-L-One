---
title: Mark a quote lost
summary: Record that the customer said no, with a lost reason, so win/loss figures stay honest.
screens: ["/quotes/$quoteNo", "/quotes", "/crm"]
roles: [sales, estimating, manager, admin]
---

# Mark a quote lost

When the customer turns a quote down or stops answering, mark it lost with the reason. The
Lost tab on the Quotes list counts lost quotes by reason.

## Where

On a draft or sent quote, or one won and not converted, click its
[status](change-a-quotes-status.md) and pick **Lost…**, on the quote or on its row in the Quotes list.
Or as you complete its follow-up
([Complete a task](../sales/manage-a-crm-task.md#complete-a-task)), or for several at once from the
[quotes list](quotes-list.md#mark-several-quotes-lost). Needs `estimating.edit`.

## Steps

1. Click the quote's status, then **Lost…**.
2. Under **Why did we lose it?** pick a reason (Price, Lead time, Quality, Lost to competitor,
   No longer needed, Other, or whatever your codes list holds).
3. Add a **Note** if it helps: who they went with, their price, what would have won it.
4. Click **Mark lost**.

## Good to know

- A reason is required while any lost reason is set up. The list is kept on Setup → Code
  tables, "Lost reason".
- The quote's open CRM follow-ups are completed, noting the reason, and so are those of the versions
  it replaced.
- To quote the customer again, [Requote](requote.md) the lost quote.
- Marked by mistake? **Not lost**, in the quote's status, puts it back to sent (draft if it was never
  sent) and clears the reason.
- The customer said yes after all? Pick **Not lost**, then [convert](convert-a-quote.md) the quote, or
  [mark it won](mark-a-quote-won.md) for somebody else to convert.

## Related

- [Quotes list](quotes-list.md)
