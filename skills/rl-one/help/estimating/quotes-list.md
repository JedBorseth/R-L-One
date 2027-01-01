---
title: Quotes list
summary: Every quote with its smallest quantity, price, margin and status; + opens its other prices; click a status to change it; low margins are flagged; tabs for approvals, drafts, sent, won and lost; Mine and Expired switches; filter by rep; tick several to print them together, mark them lost or move Custom ones to their type.
screens: ["/quotes"]
roles: [sales, estimating, manager, admin, readonly, accounts]
---

# Quotes list

All quotes in one list, with the figures that matter for chasing them. Start a new quote from
here or open one to work on it.

## Where

Sales → **Quotes**. Needs `quotes.view` (the office roles: not Shop floor, Warehouse / Shipping,
Driver or Outside designer). **New quote** shows only to staff who can create quotes
(`estimating.edit`: Sales / CSR, Order desk, Quoting, Manager, Admin).

## The figures across the top

- **Drafts in progress**: quotes not sent yet, leaving out what an AI read and nobody has checked.
- **Waiting on customer**: sent quotes, with their value at the top quantity (each quote's
  largest total, not the smallest one the list shows) and how many have expired.
- **Weighted pipeline** (only with `prices.view`): open sent quotes' value at the top quantity ×
  their win chance, and how many are unrated.
- **Win rate**: won ÷ (won + lost).
- **Needs my approval**: quotes submitted and waiting for you.

They count every quote, whatever the list below is filtered to or has loaded.
[Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds them
away.

## Tabs

| Tab | Shows |
| --- | --- |
| All | Every quote, old ones read by an AI included. |
| Needs my approval | Quotes submitted to you as an approver, your own included if you submitted them. |
| AI, not checked | Old quotes an AI read from the Excel files that nobody has checked ([how](check-an-ai-conversion.md)). Only appears while there are some. |
| To convert | [Won](mark-a-quote-won.md), waiting for somebody to make the item and the order. |
| Drafts, Sent, Won, Lost | By status. Drafts leaves out the AI ones not checked. |

Beside the tabs, a pair of dates and two switches narrow any tab:

- **Dated … to …**: quotes with a quote date between the two days; fill in one to leave the other
  end open. **×** clears them.
- **Mine**: quotes you started, quotes priced for a [quote request](../sales/quote-requests.md) you
  recorded, and old ones the import brought in that you were the first to work on. **Mine** with **Sent** is what you are waiting to hear about.
- **Expired**: drafts and sent quotes past their valid-to date. Not on **To convert**, **Won** or **Lost**.

On **Lost**, chips under the tabs count lost quotes by reason; click one to see only those.

## Columns

| Column | What it is |
| --- | --- |
| Quote | The quote number (`ZZ1001`, a requote `ZZ1001.1`), with "v2 of 3" (its version) or "Replaced by …" when it has requotes. |
| + | Opens the quote's other prices (see below). Only on a quote with more than one. |
| Customer | Or "No customer" for a draft without one. |
| Title | What the quote is for and how many prices it has ("3 prices"). |
| Customer ref | What the customer calls the item (BOX32), when the quote has one. On a narrower screen it is left out; **View** brings it back. |
| Min qty, Unit price, Margin, Total | The price at the quote's smallest quantity, read across as one price. Unit price and Total need `prices.view`; Margin needs `margins.view` too (Sales / CSR, Order desk, Quoting, Accounts, Manager, Admin), and is red under the minimum margin, amber within 5 points of it. "No cost" instead of a margin means nothing on the quote has a cost yet, so it says nothing about the profit. On a narrower screen Total is left out first. |
| Win | The win chance set on the quote. |
| Status | Where the quote stands: Draft, needs approval; Awaiting approval; Approved; Sent; Won, to convert; Won; Lost. Click it to [change it](change-a-quotes-status.md). |
| Date | Quote date, and "expired" once an open quote is past its valid-to date (hold the pointer over it for that date). |

**View** also has **Type**, **Approval**, **Rep** (the customer's) and **Author** (who started it)
as columns of their own.

## See all of a quote's prices

- Click **+** at the start of a row, or Tab to it and press Enter. The quote's other quantities
  open under it, each with its unit price, margin and total in the same columns. **−** closes
  them. It does not open the quote.
- **Show all prices**, at the top right of the list, opens every quote; **Hide all prices**
  closes them. Going into a quote and Back keeps them open.
- A red flag beside the title, **Low at 10,000**, says the margin at that quantity is
  under the minimum margin (Setup → Quoting rates), so a weak price does not hide while the
  quote is closed. Only staff who see margins get it.

## Find and sort


Search with **Search quotes, customers, refs, dies, notes…**: it matches the quote number, customer,
title and the customer's name for the item, so typing what the customer calls the item
("box32") finds its quotes. A size finds quotes however it is typed: `14.75x11.375x50`,
`14.75 × 11.375 × 50`, `14 3/4 X 11 3/8`. It also finds a die number on the quote, words in the customer or
internal notes, and the contact it is for (if you may see contacts). The filters narrow by customer, rep, type, status, approval and author,
and a column heading sorts. The **Type** filter also finds Custom quotes by their style: **Trays**
lists a Custom quote whose style is Tray too. All of them cover every quote on file, however old: the list has no
limit, and more rows load as you scroll. Click a row to open the quote.

On **Needs my approval** a row opens the quote in a **quick look** on the right instead: the
author's note, each quantity's cost, price and margin, the customer requirements and the quote's
details, with **Approve**, **Send back with comments** and **Reject**
([Approve a quote](approve-a-quote.md)). The arrows at its top step to the previous and next quote
waiting, and answering one opens the next; **Open full quote** opens its page. This tab lists the oldest
first.

**Export CSV** saves every quote that matches, one a line, with each of its prices in columns of
its own from the smallest quantity up: Qty 1, Unit price 1, Margin % 1, Total 1, Qty 2…

## Change a quote's status

Click the status on its row and pick the change: convert it to an order, mark it sent, won or lost,
or undo a mistake. The quote doesn't open. See [Change a quote's status](change-a-quotes-status.md).

## Print several quotes together

Staff who can print customer copies (`prices.view`: Sales / CSR, Order desk, Quoting, Accounts,
Manager, Admin) get a tick box on each row.

1. Tick the quotes to send: they must all be for one customer. Searching for the customer first
   helps; ticks stay as you change tab or page.
2. The bar above the list says how many are picked and for whom. Click **Print together**: they
   open as one [customer's copy](quote-customers-copy.md), to print or save as one PDF.

If the ticked quotes are for different customers, the bar says so and **Print together** stays
greyed out: one document is for one customer. The same goes for a quote that needs approval,
was converted by AI and not checked, or has no customer. **Clear** unticks them all.

## Mark several quotes lost

1. Tick the draft and sent quotes the customers turned down or never answered. They can be for
   different customers. **Sent** with **Expired** on finds the ones that ran out.
2. In the bar above the list click **Mark … lost**. Won and lost quotes among them are left alone.
3. Pick one reason for them all, add a **Note** if it helps, and click **Mark lost**. If any can't
   be marked, RL One says which and why; the rest are done.

Needs `estimating.edit`. See [Mark a quote lost](mark-a-quote-lost.md).

## Move Custom quotes to their type

Trays, boxes, pads and die-cut jobs quoted as **Custom** can be moved to the type they are.

1. Set the **Type** filter to **Custom (free-form)** (or to **Trays**, which finds Custom trays too),
   and tick the drafts. Other quotes among them are left alone.
2. In the bar above the list click **Change type**.
3. Each quote says where its style sends it, what does not carry across and what to check after.
   One that can't be moved says why. To send them all to one type, pick it in **Move to**.
4. Click **Change … quotes**. Prices somebody typed stay to the cent.

Needs `estimating.edit`. What carries across, and one quote at a time:
[Change a Custom quote to its right type](quote-editor.md#change-a-custom-quote-to-its-right-type).

## Good to know

- The coloured dots after a quote number are its [item flags](item-flags.md): those of its quote sheet type, and its item's own.
- Staff without `estimating.edit` and without both `costs.view` and `prices.view` (Read-only,
  Production / Planning, Purchasing) open a read-only overview of a quote instead of the
  editor. Shop floor and Warehouse / Shipping don't see quotes at all.
- The dashboard's **Quotes to approve** card opens the Needs my approval tab.

## Coming from the old system

The old system had no quote record: a quotation was a spec with approved prices, printed from
Quotations (`PCKp004`). In RL One a quote is its own record and only a won quote becomes an item.

## Related

- [Quote a new box](quote-a-new-box.md)
- [Quote editor](quote-editor.md)
- [Submit a quote for approval, and approve one](approve-a-quote.md)
