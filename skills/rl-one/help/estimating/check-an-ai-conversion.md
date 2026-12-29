---
title: Check an AI-converted item or quote
summary: Compare an item or quote an AI read from an old file with that file, correct it, and mark it checked so it can be approved, sent or converted.
screens: ["/specs/$specNo", "/quotes/$quoteNo", "/specs", "/quotes"]
roles: [sales, estimating, manager, admin]
---

# Check an AI-converted item or quote

Older quotes and spec sheets kept as Excel and PDF files can be brought into RL One by an AI that
reads them. What the AI read is not trusted until a person has compared it with the file. Until
then:

- an **item** can't be approved, so it can't be ordered;
- a **quote** can't be submitted, approved, sent, printed for the customer or converted.

## Where

- Items list: tick **AI, not checked**. Quotes list: the **AI, not checked** tab (shown while
  there are some). Unchecked rows carry an "AI, not checked" badge.
- On the record, the **Converted by AI, not checked yet** banner.
- Items list: tick **No original quote** for the imported items that still have no copy of their
  old quote in RL One, to attach by hand.

Marking checked needs `estimating.edit` (Sales / CSR, Quoting, Manager, Admin).

## Steps

1. Open the item or quote. The banner names the file it was read from, the date, how confident
   the AI was (high, medium or low) and the AI's notes on what it guessed.
2. Open the file and compare: customer, sizes, style, board, print, quantities and prices. On an
   item imported from the old quotes, click **Open original quote** in the banner: a PDF opens in
   a new tab, a spreadsheet downloads to open in Excel. If the banner says the original quote
   isn't attached yet, find the file on the shared drive and upload it under **Original quote**
   on the item's Documents tab.
   An item from the old quotes was usually read from **two** files in the same folder: its size,
   board and description from the **docket**, its prices from the **quote letter**. The banner
   names only the docket, so open both from the Documents tab. A note starting "Check: the docket
   and the quote letter disagree" says where they differ; find out which one is right.
3. Correct anything wrong and save (on an item, **Edit**; on a quote, the fields, then **Save**).
4. Click **Mark checked** in the banner, then **Mark checked** in the confirmation.

The banner turns into one quiet line: "Converted by AI from … on …; checked by … on …". The
record's history records who checked it.

## Good to know

- An item's **Before approval** checklist shows "Checked after AI conversion" until this is done.
- A copy of an unchecked item or quote is unchecked too.
- The AI's notes can quote prices from the file, so they show only to staff with `prices.view`.
- **Original quote** files (the old docket, letter and CAD, copied from the item's folder in the
  old quotes) are on the item's Documents tab, apart from its artwork. They can show costs and
  margins, so only staff who see prices and contact details (`prices.view` and `contacts.view`:
  Sales / CSR, Quoting, Accounts, Manager, Admin) see or open them. Shop floor, Production and
  Purchasing users don't see them at all, and the shop floor screens never show them.
- The copies were taken from the shared drive on 12/17/26, so they still open if a folder there
  has since been moved or renamed.
- After checking, the quote still needs approval if your settings require it.

## Related

- [Approve an item](approve-an-item.md)
- [Submit a quote for approval](approve-a-quote.md)
