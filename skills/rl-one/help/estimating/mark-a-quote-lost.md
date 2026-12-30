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

On a draft or sent quote, **Lost**. Or as you complete its follow-up
([Complete a task](../sales/manage-a-crm-task.md#complete-a-task)), or for several at once from the
[quotes list](quotes-list.md#mark-several-quotes-lost). Needs `estimating.edit`.

## Steps

1. Click **Lost**.
2. Under **Why did we lose it?** pick a reason (Price, Lead time, Quality, Lost to competitor,
   No longer needed, Other, or whatever your codes list holds).
3. Add a **Note** if it helps: who they went with, their price, what would have won it.
4. Click **Mark lost**.

## Good to know

- A reason is required while any lost reason is set up. The list is kept on Setup → Code
  tables, "Lost reason".
- The quote's open CRM follow-up is completed, noting the reason.
- To quote the customer again, [Requote](requote.md) the lost quote. It is never reopened.
- There is no **Won** button: [converting](convert-a-quote.md) a quote is what marks it won.

## Related

- [Quotes list](quotes-list.md)
