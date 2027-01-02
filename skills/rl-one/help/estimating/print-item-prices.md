---
title: Print an item's approved prices
summary: Print or download an item's approved prices as a quotation for the customer, without making a quote first; one item, or several of one customer's in one PDF.
screens: ["/specs/print"]
roles: [sales, estimating, accounts, manager, admin]
---

# Print an item's approved prices

A customer asks for the prices of an item you already make. You don't need a new quote: **Print
prices** puts the item's approved prices on the same paper as a quote, under the item's number.

## Where

- One item: the [item page](item-page.md), **Details**, **Price breaks**, **Print prices**.
- Several items of one customer: the customer's record, **Items** tab. Tick the items, then
  **Print prices of 3 items** above the list.

Needs `prices.view` and the quote workings, as printing a quote does (Sales / CSR, Order desk,
Quoting, Accounts, Manager, Admin). Others don't see the button.

## Steps

1. Click **Print prices**. The PDF shows on the screen.
2. Check it. To change what it says, change the item: there is nothing to fill in here.
3. Click **Print**, or **Download PDF** to save the file and email it from your own mailbox. The file
   is named after the item (`ZZ1001.1 - Duck Box.pdf`).

## What is on it

The customer's name, addresses and rep, today's date, **Item #** in place of a quote number, and for
each item: our ref and the customer's ref, the description, size, board, join and print, the notes
for the customer, and a price for each quantity the item has. Then the cost of each pallet, the
minimum order and lead time, the closing and the terms, as on [a quote](quote-customers-copy.md).
No costs or margins print, whoever prints it.

- **The prices are the ones orders use today**: those of the latest approved or live version, even if
  you are looking at another version.
- **An approved increase that starts later** is listed under today's prices with its date: "Prices from
  03/01/27" for 1 March. It is never shown as today's price.
- **A customer billed in US dollars** gets the US$ price an order charges, from their US$ price list
  when they have one, beside the Canadian one.
- **Valid until** is today plus the days in Setup → Machines and rates → **Quoting rates**.
- Each item starts a page of its own. One PDF holds up to 20 items.

## Why the button is grey

The reason is written under it:

| It says | Do this |
| --- | --- |
| The item has no approved price yet | [Approve it](approve-an-item.md) at its prices. |
| It is approved with no price | [Set its price breaks](set-item-prices.md). |
| It is archived | [Restore it](copy-move-archive-items.md). |
| It was converted by AI and not checked | [Check it](check-an-ai-conversion.md). |
| It is a stock item of our own | It has no customer to print for. Make a [quote](quote-a-new-box.md) for the customer instead. |
| Setup has no US$ selling divisor | A manager sets it in [Quoting rates](quoting-rates.md). |

## Good to know

- One-time charges on the item (plates, a cutting die) are not printed: they were for its first order.
- Nothing is saved: RL One does not record that you printed it or sent it.
- On the customer's **Items** tab, only items that can have an approved price have a box to tick.
- To give a new price, or a quantity the item has no price for, make a quote
  ([Rebuild an old item](rebuild-an-item.md), or a new quote).

## Coming from the old system

Replaces printing a quotation from the customer's specs (`PCKp004`) for items with no quote behind
them.

## Related

- [Customer's copy of a quote](quote-customers-copy.md)
- [Item page](item-page.md)
- [Set an item's prices](set-item-prices.md)
- [A customer's record](../sales/customer-record.md)
