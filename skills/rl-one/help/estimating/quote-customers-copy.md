---
title: Customer's copy of a quote
summary: Print or download the PDF quote the customer gets, alone or with other quotes for the same customer (one PDF), and choose what it shows; how it fits its pages; the closing and terms on it.
screens: ["/quotes/$quoteNo/print", "/quotes/print"]
roles: [sales, estimating, manager, admin]
---

# Customer's copy of a quote

The quote the customer gets, as a PDF on letter paper: our logo with RL Packaging's name, address, phone and email
under it (from Setup → [Company](../general/company-details.md)), bill-to and ship-to, an
account block (date, quote number, account, the customer's phone, the quote's contact's email, valid until), **Your
contact at RL Packaging** (the customer's rep, with their phone and email), **Prepared by** (who
wrote the quote, with their email; left out when that is the rep), then each item with
its prices by quantity, the
closing and the terms. The screen shows the PDF itself; **Print** prints it and **Download PDF**
saves it, to email from your own mailbox. **Email from orders@** on the quote attaches the same
PDF ([Send a quote](send-a-quote.md)).

## Where

On a quote, **Print**. Several of one customer's quotes on one document: tick them on the [quotes
list](quotes-list.md) or the customer record's **Quotes** tab and click **Print together**, or use
**Add more quotes from this customer** on a quote's copy. Needs `prices.view` (Sales / CSR, Order
desk, Quoting, Accounts, Manager, Admin).

## What is on it

Per item: **Our ref** (our item number; the quote number when it is blank) and under it **Your
ref**, the customer's own name for the item (BOX32) from **Customer's name for it** under
Job, so it prints before any item exists; the product (title, the description lines and the notes for
the customer; the size prints once, in full, as the heading when the quote has no title); Join;
Printed (blank prints the colours the quote prints with, e.g. "1 colour" or "2 colours: Black,
PMS 186 red", or PLAIN for plain
board, so it always agrees with the description); one row per quantity ticked to **Send**, with
unit price and total;
what each pallet costs (**40 × 48 pallets (extra)**, naming the pallet when the quote has a
size, with how many pallets each quantity takes when that is known, or "Pallets included" when
they are free; nothing when the quote has no pallet charge); and one-time charges as "lot" rows, with "To
be confirmed" in place of an amount for one whose cost isn't known yet, and its status (estimated,
on file, supplied by you, your share) when the quote gives one. Outside work and bought-in parts
print by name when **On the customer's copy** is ticked on them, under **Extras**. A partition priced both ways prints a
second block of prices, assembled and unassembled, unless **Prices on the copy** gives only one. No costs or margins ever
print, and nor does the sheet we order from the board supplier or how many come out of it (those
stay on the quote's **Sheets to order**).

Set on the quote and saved with it. **Send**, **Customer's name for it** and **Ship to** are in
view on the Quote tab; the rest is under **More** → **Customer's copy**:

| Field | Does |
| --- | --- |
| Our ref (item #) | Our reference above; blank prints the quote number. |
| Join, Printed | Join is Glued, Stitched or Unglued (an older quote keeps what it had). Printed shows what blank prints, from the quote's print. |
| Price per | each (to 3 decimals), per M (prints the unit price × 1,000, to the cent), or per set (the price each, called a set). |
| Ship to | One of the customer's delivery addresses, each listed with its street and town, and the field shows the chosen address's street and town too; **Their default delivery address** shows which address that is (marked "(default)" in the field), and ships wherever the default is when the quote is printed or converted. A customer with none marked default shows **No default delivery address**; open the list to see where the order would ship. |
| Attention | Blank prints the quote's contact. |
| Approved by | Only when the quoting settings print an approval line: the name on it; blank leaves a line to sign. |
| Send (beside each quantity) | Untick a quantity to leave it off the copy. |
| Show delivered price | Offered when the quote prices freight: adds the price delivered. Unticked, the copy and the email say the freight on a line of its own: "Freight, not in the prices: $400.00 at 1,000". |
| Prices on the copy | On a partition priced both ways: both prices, or only the assembled or unassembled one. What was sent is kept on the quote, and converting starts at the one given. |
| Minimum order, Lead time | Print under the item: "Minimum order 500", "Lead time 10 working days". Blank prints nothing. The item keeps them when the quote is converted, with **How often they order**, which never prints. |
| Note to the customer (top of the copy) | A line at the top. |
| Special instructions | Printed with the terms. |

On the print screen, **Show US$ prices** adds a US$ column (ticked to start for a US$
customer): the CAD price ÷ the quote's own US$ selling divisor (shown under the prices in the
quote editor; it starts as the one in the quoting settings and stays with the quote). For a US$
customer it adds a **Total (US$)** column too, at the printed US$ price, as the order bills it.
Where the terms say "Prices are in Canadian dollars", a copy with US$ prices says Canadian dollars
and US dollars, as marked. Terms worded any other way print as they were typed, so check them.

## Steps

1. Open the quote and click **Print**.
2. Check the copy. To put several of the customer's quotes on one document, click **Add more
   quotes from this customer** (the panel above the copy says how many more can go on it), then
   pick from **Add another quote for this customer…** (open quotes that are approved and
   checked). Each quote prints as a numbered item; the arrows reorder them and × takes one off.
3. Click **Print** and choose your printer, or **Download PDF** to save the file. The PDF is
   named for you: the quote number and its title (`CPP1001 - Duck Box.pdf`), or the quote number
   alone when it has no title. A copy of several quotes names each quote on it the same way
   (`CPP1001 - Duck Box, CPP1002 - Goose Box`), or only the quote numbers when the titles would
   make the name too long. It never carries the customer's name. The browser tab shows the same
   name. The PDF takes a moment to make: **Print** and **Download PDF** wait until it is ready.
4. If the quote is still a draft, RL One then asks **Did quote … go to the customer?** (once each
   time you open the copy). Pick **How** it went, check **Sent to** and click **Mark sent**, or
   **Not yet** to leave it a draft. **Mark sent** at the top opens the same window at any time.
   With several drafts on the copy it marks them all. It does the same as
   [sending the quote](send-a-quote.md): the sent log, the follow-ups and the customer's contact
   log.

## How it fits the page

The PDF lays itself out; there are no margins or scale to set in the print dialog.

- A quote that fits on one page prints on one page at full size.
- A little too long, and the spacing tightens, then the whole quote shrinks slightly, never so
  far that the small print gets hard to read.
- A quote with four prices or fewer is always one page.
- A longer quote runs onto more pages at full size. The header repeats on each page, and no
  price row is split. An item that carries on is marked "(continued)". No page but the last is
  left mostly empty. The closing and the terms stay together. The foot of each page reads
  "Quote CPP1001 · Page 1 of 2", and only when there is more than one page.
- Several quotes on one document each start a new page.

## Good to know

- The copy won't print while a quote needs approval, was converted by AI and not checked, has no
  customer, or (several quotes) is for different customers. The screen says which. One document
  holds up to 20 quotes.
- A [multi-part quote](multi-part-quotes.md) prints all its parts on one copy, lettered A, B, C.
- An expired quote still prints, with its old date. A note above the copy offers **Re-date to
  today** (a draft) or **Requote from today** (a sent quote).
- Once sent, the copy stays as sent: a reprint matches what the customer got. Requote to change it.
- The rep's phone and email come from their code on Setup → Company and access → **Code tables** → Reps. Blank ones
  print nothing.
- Staff without `contacts.view` get no addresses, phone, email or attention on it.

## The closing and terms

After the items the copy prints the **closing** (a line inviting questions and the sign-off), then
**Terms**, with "Prices are valid until *date*" after them unless that is turned off. A closing
line of thanks stays last. Both come from Setup → Machines and rates → **Quoting rates** → **Quote terms**, and print exactly as typed there: each line on a
line of its own, in one column, never split; a blank line starts a new paragraph. Long terms move to a page of
their own, with the closing.

### Terms for one quote

On the quote, under **More** → **Customer's copy**, click **Change the terms for this quote**. The box
starts as Setup's terms; type what this customer should get and **Save**. **Use Setup's terms** goes
back.

A sent quote reprints with the terms it was sent with, whatever Setup says by then. The quote says
which version of Setup's terms that was, and its date. Quotes sent before RL One kept terms print
today's.

Staff who may change the quoting settings (`setup.edit`: Manager, Admin) see **Edit terms and
closing** above the copy, which opens the editor. See
[Quoting rates and settings](quoting-rates.md#quote-terms).

## Related

- [Print an item's approved prices](print-item-prices.md), with no quote behind them
- [Send a quote](send-a-quote.md)
- [Quote editor](quote-editor.md)
- [Quotes list](quotes-list.md)
- [Quoting rates and settings](quoting-rates.md)
