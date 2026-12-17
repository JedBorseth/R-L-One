---
title: Customer's copy of a quote
summary: Print or save as PDF the quote the customer gets, alone or with other quotes for the same customer, and choose what it shows.
screens: ["/quotes/$quoteNo/print", "/quotes/print"]
roles: [sales, estimating, manager, admin]
---

# Customer's copy of a quote

The printed quote on letter paper: bill-to and ship-to, an account block (date, quote number,
account, phone, email, rep, valid until), then each item with its prices by quantity and the
terms. Save it as a PDF to email from your own mailbox.

## Where

On a quote, **Print**. Needs `prices.view` (Sales / CSR, Estimating, Accounts, Manager, Admin)
and the quote workings, so in practice Sales / CSR, Estimating, Manager and Admin.

## What is on it

Per item: **Our ref** (our item number; the quote number when it is blank) and under it **Your
ref**, the customer's own name for the item (BOX32) from **Customer's name for it** in the
quote details, so it prints before any item exists; the product (title, the description lines and the notes for
the customer); Join; Printed (PLAIN when blank); one row per quantity with unit price and total;
one-time charges as "lot" rows. No costs or margins ever print.

Your ref is typed beside the title, as **Customer's name for it**. What else prints is set on
the quote's **Customer's copy** panel and saved with it:

| Field | Does |
| --- | --- |
| Our ref (item #) | Our reference above; blank prints the quote number. |
| Join, Printed | As printed for the product. |
| Price per | each, or per M (prints the unit price × 1,000). |
| Ship to | One of the customer's delivery addresses; blank uses their default delivery address. |
| Attention | Blank prints the quote's contact. |
| Approved by | The name on the signature line; blank leaves a line to sign. |
| Breaks on the copy | Untick a quantity to leave it off the copy. |
| Show delivered price | Offered when the quote prices freight: adds the price delivered. |
| Note to the customer (top of the copy) | A line at the top. |
| Special instructions | Printed with the terms. |

On the print screen, **Show US$ prices** adds a US$ column (ticked to start for a US$
customer): the CAD price ÷ the US$ selling divisor from the quoting settings.

## Steps

1. Open the quote and click **Print**.
2. Check the copy. To put several of the customer's quotes on one document, click **Add more
   quotes**, then pick from **Add another quote for this customer…** (approved, open quotes only).
3. Click **Print** and choose your printer or "Save as PDF".
4. If you are sending it now, click **Mark sent** on the print screen (drafts that need no more
   approval), or use **Mark sent** on the quote to record who it went to.

## Good to know

- The copy won't print while a quote needs approval, was converted by AI and not checked, has no
  customer, or (several quotes) is for different customers. The screen says which.
- Once sent, the copy stays as sent: a reprint matches what the customer got. Requote to change it.
- Staff without `contacts.view` get no addresses, phone, email or attention on it.
- Terms, validity and lead time come from the quoting settings.

## Related

- [Send a quote](send-a-quote.md)
- [Quote editor](quote-editor.md)
