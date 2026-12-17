---
title: Quote editor
summary: The quote screen: its details, the quote type's inputs, price columns, the live price table, board prices, notes, the customer's copy and every action.
screens: ["/quotes/new", "/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Quote editor

One quote, priced live as you type. The engine for its quote type works out board, labour and
price at each quantity; saving stores the server's own run of the same sums.

## Where

Sales → Quotes → click a quote, or **New quote**. Needs `estimating.view` to open; changing it
needs `estimating.edit` (Sales / CSR, Quoting, Manager, Admin).

## New quote

**New quote** asks for **Customer**, **Title: what is it?** and **Customer's name for it** (all
optional, you can fill them in later), then a card per quote type, grouped: Boxes (Slotted boxes, Pads, Trays, 5-panel
wraps, Specialty boxes), Die cut, Partitions & sheets (Partitions, Sheeter & laminating),
Laminated & kitted (Laminated, Kitted) and Other (Custom (free-form)). Picking a card creates the
draft from a worked example and opens it.

## The header

The quote number, its status (Draft, Sent, Won, Lost) and approval badges, "Expired" with the
date once past its validity, the **Win chance** picker (draft and sent quotes), and "Unsaved
changes" while there are some. Under it, a strip of the prices at each quantity stays pinned as
you scroll (needs `prices.view`).

Buttons, each only when it applies and your role allows it:

| Button | Does |
| --- | --- |
| **Save** (⌘S / Ctrl+S) | Saves. Reads "Saved" when nothing has changed. **Discard** drops unsaved changes. |
| **Mark sent** | Records the send ([Send a quote](send-a-quote.md)). Drafts only. |
| **Convert to order** | Makes the item, and optionally the order ([Convert](convert-a-quote.md)). |
| **Lost** | Marks it lost with a reason ([Mark a quote lost](mark-a-quote-lost.md)). |
| **Requote** | New version of a sent, won or lost quote ([Requote](requote.md)). |
| **Print** | The [customer's copy](quote-customers-copy.md). Needs `prices.view`. |
| **⋯** More actions | **Duplicate** (a copy as a new quote and number), **Log another send** (sent quotes), **Delete draft** (a draft never sent or converted; can't be undone). |
| History | Every change to the quote, with who and when. |

Mark sent, Convert to order and Print are greyed with a tooltip while the quote needs approval
("Needs approval first") or was converted by AI and not checked.

## The body

- **At a glance** (top of the page): the quote as sales read it, following every edit:
  Customer (name and code), Buyer (the contact; needs `contacts.view`), What it is (the title),
  Customer ref, Style, Inside size (inches), Closure / join (the copy's Join, else glued or
  stitched as quoted), Print (the copy's Printed, else the colours quoted, by name once named, else Plain), Board,
  Quantities, Margin (lowest to highest; needs `costs.view`) and Pallet (pieces per pallet and
  the pallet size, on box quotes). "—" where the quote doesn't say. Long values such as the
  customer's name wrap onto a second line rather than being cut off.
- **Quote details**: Customer, Contact, Title, **Customer's name for it**, Quote date, Valid
  for (days). **Customer's name for it** is what the customer calls the item, their part number
  or name (BOX32). It prints as "Your ref" on their copy, shows as "Customer ref" in the quotes
  list, finds the quote in search, and becomes the item's customer ref when the quote is
  converted.
- **The quote type's cards**: sizes, board, print, die, extras. A box takes its inside Length,
  Width and Depth in inches (type `12.375` or `12 3/8`; it shows as 12.375), and a Glue tab;
  hints show the blank, inside and outside sizes, number up and trim as you type. See
  [Box sizes, blanks and scores](box-geometry.md).
- **Print colours** (when **Jumbo printing** is ticked, a die cut is **Printed on the** rotary or
  Jumbo, or a laminated box's outer is on Jumbo printing): a row per colour.
  - Type its name (`Black`, `PMS 186 red`). Your stock inks are suggested as you type; they are
    the **Stock inks** list on Setup → Code tables. A colour can stay unnamed.
  - **Ink** is **Stock** (kept in bulk) or **Custom** (mixed or bought for the job). Beside it is
    what that adds: "Nothing extra", or the custom ink set-up from Quoting rates (needs
    `costs.view`; just "Custom ink" while no charge is set).
  - The square is a guide to the colour, not a match to the ink. It follows a plain colour word
    in the name; "?" means it has none. Click it to pick a colour. Changing the name drops a picked
    colour.
  - **Add a colour** adds a row, up to 6 (4 on a laminated box); **×** removes one. The number of
    rows is the number of colours priced.
  - **Ink coverage** and **Plates (one-time)** are under the list. Plates are billed once; custom
    ink is spread over the run and shows as **Custom ink set-up** in the price table.
  - The names print on the customer's copy ("2 colours: Black, PMS 186 red") and go to the item
    and its job sheet. The customer never sees which inks are custom. An older quote shows as many
    unnamed colours as it was priced with; its prices don't change.
- **Board**: Wall, Flute, Grade, Liner, Supplier (**Auto — cheapest** picks the cheapest price
  book that makes it) and Upgrades. **+ Add a board that isn't listed** takes one the price
  books don't have ([how](use-a-board-that-isnt-listed.md)). Box quotes also have a **Stock sheets** card listing full
  stock sheets of matching board with free stock; **Use** cuts the job from one.
- **Price columns**: the quantities the customer asked for (or square-foot brackets on some
  types). When a quantity sits just under a cheaper board tier, it suggests adding a column.
- **Price by volume**: the price table, CAD per box or piece. Type in **Your price / pc** to
  override a column; clear it to go back to the calculated price. A typed price must be more
  than $0. Margins under the minimum are flagged. A column headed **No board price** has a
  board no price book prices: its cost leaves the board out, so the quote can't be sent, marked
  won or converted until you type a $/MSF in the Board card (or pick a board a book sells). On box quotes (with costs access) each break's **Gross profit** in the table is
  a list: pick a different gross profit for that quantity and its price follows. Warnings and **Alternatives** (cheaper ways to make it, with **Use**) show here.
- **Board prices** (box types and corrugated partitions; needs `prices.view` and `costs.view`):
  every supplier's price for this board by tier, which tier each column lands in, breaks worth
  ordering a few more sheets for, and an upgrades table by supplier. **Use** switches supplier;
  **Add** puts an upgrade on the board.
- **Sheets to order**: what the board order would be. Never on the customer's copy.
- **One-time charges**: plates, dies, tooling billed once.
- **Notes**: **Notes for the customer (on the quote)** and **Internal notes (not shown to the
  customer)**.
- **Customer's copy**: what the printed quote carries besides prices: Our ref, Join, Printed,
  Price per, Ship to, Attention, Approved by, which breaks print, notes (see
  [Customer's copy](quote-customers-copy.md)). Its "Your ref" is the Customer's name for it,
  set in Quote details.
- **Sent log**, **Versions** (when there are requotes), **History**.
- **Comments** and **Requirements**, the two tabs of the rail on the right on a wide screen
  (tabs at the top on a narrow one). **Comments** is the conversation about the quote: the
  customer's feedback, what it takes to win, questions for whoever prices it; type @ to mention
  someone ([Comments, @mentions and notifications](../general/comments-and-notifications.md)).
  **Requirements** is the customer requirements page: what the customer needs, for whoever
  approves and makes it. It becomes the item's special requirements on convert. The rail opens
  on Comments; fold it away with the button at its top, and that is remembered on the device.

## Banners

- **Approval** panel when the quote needs approval ([Approve a quote](approve-a-quote.md)).
- **Converted by AI, not checked yet** ([Check an AI conversion](check-an-ai-conversion.md)).
- "Sent … and kept as the customer got it": a sent quote is locked except internal notes and
  requirements. Requote to change it.
- "Price increase since this quote: +x%" with **Requote with the increase**.
- "Replaced by quote …" on an older version; "Converted to item … with order …" once converted.
- "Someone else saved this quote while you were editing": your changes stay; **Load their
  version** to take theirs instead.

## Good to know

- Prices need `prices.view`; costs, margins and Board prices also need `costs.view`.
- A price book's $0 is read as no price: Auto never picks a $0 grade, white top or upgrade, and
  an upgrade listed only at $0 (or with no price) can't be priced. An upgrade a book sells both
  per MSF and per 1000 lineal feet is costed per MSF.
- A custom quote's margin can't go below 0% or above 95%.
- Leaving with unsaved changes asks whether to save first.
- Files on the quote (drawings, the customer's email) go in the Files panel at the bottom.

## Related

- [Quote a new box](quote-a-new-box.md)
- [Use a board that isn't listed](use-a-board-that-isnt-listed.md)
- [Quotes list](quotes-list.md)
- [Quoting rates and settings](quoting-rates.md)
