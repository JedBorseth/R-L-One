---
title: Check an AI-converted quote or item
summary: Find an old quote an AI read from the Excel files, compare it with its original, correct it and mark it checked so it can be made into an item.
screens: ["/specs/$specNo", "/quotes/$quoteNo", "/specs", "/quotes"]
roles: [sales, estimating, manager, admin]
---

# Check an AI-converted quote or item

RL's old won quotes, kept as Excel and PDF files, were read into RL One by an AI. Each is a
**quote** under its old item number, so you can look up what was made for a customer and at what
price, and make an item from it when it is wanted again. What the AI read is not trusted until a
person has compared it with the file. Until then:

- an **item** can't be approved, so it can't be ordered;
- a **quote** can't be submitted, approved, sent, printed for the customer or converted.

## Where

- Quotes list: the **AI, not checked** tab (shown while there are some), or search **All** by the
  old item number, the customer or the size. They are left out of **Drafts**. Items list: tick
  **AI, not checked**. Unchecked rows carry an "AI, not checked" badge, shortened to "AI" where the list is tight.
- On the record, the **Converted by AI, not checked yet** banner. An item's quick look on the
  Items list has it too.

Marking checked needs `estimating.edit` (Sales / CSR, Order desk, Quoting, Manager, Admin).

## Steps

1. Open the item or quote. The banner names the file it was read from, the date, how confident
   the AI was (high, medium or low) and the AI's notes on what it guessed.
2. Open the file and compare: customer, sizes, style, board, print, quantities and prices. On
   one from the old quotes, click **Open original quote** in the banner: a PDF opens in
   a new tab, a spreadsheet downloads to open in Excel. If the banner says the original quote
   isn't attached yet, find the file on the shared drive and upload it under **Original quote**
   on the Documents tab.
   One from the old quotes was usually read from **two** files in the same folder: its size,
   board and description from the **docket**, its prices from the **quote letter**. The banner
   names only the docket, so open both from the Documents tab. A note starting "Check: the docket
   and the quote letter disagree" says where they differ; find out which one is right.
3. Correct anything wrong and save (on an item, **Edit**; on a quote, the fields, then **Save**).
4. Click **Mark checked** in the banner, then **Mark checked** in the confirmation.

5. To make the item, submit the quote for approval if your settings require it, then
   [convert it](convert-a-quote.md). The item keeps the old number and gets the price history and
   the original files.

The banner turns into one quiet line: "Converted by AI from … on …; checked by … on …". The
record's history records who checked it. An old quote nobody had worked on is yours from then on:
it is on your **Mine** tab and its follow-ups come to you.

## Good to know

- An old quote whose style, size or board wasn't all in the files is a **Custom** quote, and the
  banner says what could not be read. To quote it properly, start a new quote of the right type.
- When no price could be read from the letter, the quotes list says **Not read** for the price and
  the quote says so under the banner: the prices on it are RL One's own calculation (often only the
  minimum order charge), not what the customer was quoted. Type the right ones before marking it
  checked.
- Its prices are the ones on the old letter, set as manual prices. **Price history** on the
  quote's **History** tab has every dated price, and what the latest is worth with the customer's
  increases since.
- A **Custom** one has no sheet size or board price until you type them. If converting says the
  board has no price, fill those in first.
- An item's **Before approval** checklist shows "Checked after AI conversion" until this is done.
- A copy of an unchecked item or quote is unchecked too.
- The AI's notes can quote prices from the file, so they show only to staff with `prices.view`.
- **Original quote** files (the old docket, letter and CAD, copied from its folder in the old
  quotes) are on the Documents tab, apart from the artwork. They can show costs and margins, so only
  staff who see prices and contact details (`prices.view` and `contacts.view`: Sales / CSR, Order
  desk, Quoting, Accounts, Manager, Admin) see or open them. Shop floor, Production and Purchasing
  users don't see them at all, and the shop floor screens never show them.
- The copies were taken from the shared drive on 12/17/26, so they still open if a folder there
  has since been moved or renamed.

## Related

- [Turn a won quote into an item and order](convert-a-quote.md)
- [Approve an item](approve-an-item.md)
- [Submit a quote for approval](approve-a-quote.md)
