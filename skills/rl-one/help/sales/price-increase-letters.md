---
title: Price increase letters
summary: Email, print, download as PDF, or copy the letter telling each customer their prices before and after a customer price increase.
screens: ["/price-increases/$id/letters"]
roles: [sales, estimating, accounts, manager, admin]
---

# Price increase letters

Each customer covered by a customer increase gets a letter: the %, the date it takes effect, and
each of their prices before and after.

## Where

Sales → Pricing → **Price increases** → the customer increase → **Letters**. Needs `prices.view`.

## Steps

1. Open the increase and press **Letters**. (On a draft with unsaved changes, save it first.)
2. The customer picker shows **Every customer (n)**: the letters as one PDF, one letter per
   customer, each starting a new page, on the letterhead.
3. To print them all, press **Print n letters**; **Download PDF** saves the file.
4. To send one customer theirs yourself, pick the customer, then **Copy text** and paste it into
   your email, or **Download PDF** and attach it, or **Print** it.

## Email them

Needs `prices.edit` or `estimating.edit`, and `contacts.view`. The increase must be approved: a
draft's prices can still change.

1. Press **Email letters** for every customer, or pick one customer and press **Email letter**.
2. Each customer's email is shown in turn ("Email 1 of 12"), with their letter as a PDF. **To** has
   the contact marked for **Price increase letters** ([contacts](customer-contacts.md)), else the
   account's own email. Check it and press **Send email**, or **Skip**. **Stop here** ends the run.

Nothing goes that you haven't seen and sent. It goes from orders@rlpackaging.ca, you get a copy, and
replies come to you. Pick a customer to see who their letter was emailed to, and when.

## Good to know

- A letter lists every quantity break of each item, current price and new price. The customer's
  price list for the item is added where it says something more: "5,000 and over", or **Other
  quantities** for a price from 0. A deliver-to price names its address. A US dollar account with
  its own US dollar price list sees that list, since its orders are priced from it.
- An item sold by the lot shows the price of the whole lot for a quoted break, and a price each for
  a price list.
- The letter says what RL One does: goods shipped before the date are billed at the current prices,
  and goods shipped on or after it at the new ones, including orders already placed.
- A customer on US dollars sees US dollar prices, converted at today's US$ selling rate as their
  orders are.
- Only customers whose prices change get a letter. "No letters" means none of them do.
- Record-only increases have no letters.
- RL One never sends the letters by itself.
- The letterhead prints the address, phone and email in Setup → Company.
- The letter is signed with your name.
- A letter fits one page when it can stay readable: full size, then with its spacing closed up,
  then shrunk a little. A letter with ten prices or fewer is always one page. A longer one prints
  full size over several pages: the table's headings repeat on each page, a row is never split,
  the last rows stay with the sign-off, and each page is numbered at the foot.

## Related

- [Run a customer price increase](run-a-customer-price-increase.md)
- [Price increases](price-increases.md)
