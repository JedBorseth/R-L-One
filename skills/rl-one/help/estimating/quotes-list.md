---
title: Quotes list
summary: Every quote with its status, approval, price and win chance; tabs for yours, approvals, drafts, sent, won and lost; tick several of one customer's to print them together.
screens: ["/quotes"]
roles: [sales, estimating, manager, admin, readonly, accounts]
---

# Quotes list

All quotes in one list, with the figures that matter for chasing them. Start a new quote from
here or open one to work on it.

## Where

Sales → **Quotes**. Needs `estimating.view` (every role but Driver). **New quote** shows only to
staff who can create quotes (`estimating.edit`: Sales / CSR, Estimating, Manager, Admin).

## The figures across the top

- **Drafts in progress**: quotes not sent yet.
- **Waiting on customer**: sent quotes, with their value at the top quantity and how many have
  expired.
- **Weighted pipeline** (only with `prices.view`): open sent quotes' value × their win chance,
  and how many are unrated.
- **Win rate**: won ÷ (won + lost).
- **Needs my approval**: quotes submitted and waiting for you.

[Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds them
away.

## Tabs

| Tab | Shows |
| --- | --- |
| All | Every quote. |
| Mine | Quotes you started. |
| Needs my approval | Quotes submitted to you as an approver. |
| AI, not checked | Quotes an AI read from an old file that nobody has checked. Only appears while there are some. |
| Drafts, Sent, Won, Lost | By status. |

On **Lost**, chips under the tabs count lost quotes by reason; click one to see only those.

## Columns

| Column | What it is |
| --- | --- |
| Quote | The quote number (`ZZ1001`, a requote `ZZ1001.1`), with "Version n of m" or "Replaced by …" when it has requotes. |
| Customer | Or "No customer" for a draft without one. |
| Title | What the quote is for, with **Customer ref** under it: what the customer calls the item (BOX32), when the quote has one. |
| Type | The quote type (Slotted boxes, Die cut…). |
| Top qty, Unit price, Total | At the largest quantity. Prices need `prices.view`. |
| Win | The win chance set on the quote. |
| Margin | Needs costs and prices; shown red under the minimum margin. |
| Status | Draft, Sent, Won, Lost. |
| Approval | Where it stands with the approvers. |
| Date | Quote date, and "valid to" or "expired" with the date. |
| Author | Who started it. |

Search with **Search quotes, customers, refs…**: it matches the quote number, customer,
title and the customer's name for the item, so typing what the customer calls the item
("box32") finds its quotes. The column filters narrow by customer, type,
status, approval and author. Click a row to open the quote.

## Print several quotes together

Staff who can print customer copies (`prices.view` and the quote workings: Sales / CSR,
Estimating, Manager, Admin) get a tick box on each row.

1. Tick the quotes to send: they must all be for one customer. Searching for the customer first
   helps; ticks stay as you change tab or page.
2. The bar above the list says how many are picked and for whom. Click **Print together**: they
   open as one [customer's copy](quote-customers-copy.md), to print or save as one PDF.

If the ticked quotes are for different customers, the bar says so and **Print together** stays
greyed out: one document is for one customer. The same goes for a quote that needs approval,
was converted by AI and not checked, or has no customer. **Clear** unticks them all.

## Good to know

- Staff without `estimating.edit` and without both `costs.view` and `prices.view` (Read-only,
  Production, Purchasing, Shop floor) open a read-only overview of a quote instead of the
  editor.
- The dashboard's **Quotes to approve** card opens the Needs my approval tab.

## Coming from OrderlineBOX

OrderlineBOX had no quote record: a quotation was a spec with approved prices, printed from
Quotations (`PCKp004`). In RL One a quote is its own record and only a won quote becomes an item.

## Related

- [Quote a new box](quote-a-new-box.md)
- [Quote editor](quote-editor.md)
- [Submit a quote for approval, and approve one](approve-a-quote.md)
