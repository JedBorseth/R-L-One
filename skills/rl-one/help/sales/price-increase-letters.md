---
title: Print price increase letters
summary: Print, download as PDF, or copy into an email, the letter telling each customer their prices before and after a customer price increase.
screens: ["/price-increases/$id/letters"]
roles: [sales, estimating, accounts, manager, admin]
---

# Print price increase letters

Each customer covered by a customer increase gets a letter: the %, the date it takes effect, and
each of their prices before and after.

## Where

Sales → Pricing → **Price increases** → the customer increase → **Letters**. Needs `prices.view`.

## Steps

1. Open the increase and press **Letters**. (On a draft with unsaved changes, save it first.)
2. The customer picker shows **Every customer (n)**: the letters as one PDF, one letter per
   customer, each starting a new page, on the letterhead.
3. To print them all, press **Print n letters**; **Download PDF** saves the file.
4. To send one customer theirs by email, pick the customer, then **Copy text** and paste it into
   your email, or **Download PDF** and attach it, or **Print** it.

## Good to know

- A letter lists the customer's price list prices where a part has one, else the item's quoted
  breaks. An item sold by the lot shows the price of the whole lot for a quoted break, and a price
  each for a price list.
- A customer on US dollars sees US dollar prices, converted at today's US$ selling rate as their
  orders are.
- Only customers whose prices change get a letter. "No letters" means none of them do.
- Record-only increases have no letters.
- RL One doesn't send the letters itself.
- The letter is signed with your name.
- A letter fits one page when it can stay readable: full size, then with its spacing closed up,
  then shrunk a little. A letter with ten prices or fewer is always one page. A longer one prints
  full size over several pages: the table's headings repeat on each page, a row is never split,
  the last rows stay with the sign-off, and each page is numbered at the foot.

## Related

- [Run a customer price increase](run-a-customer-price-increase.md)
- [Price increases](price-increases.md)
