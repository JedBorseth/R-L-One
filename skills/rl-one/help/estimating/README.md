---
title: Quoting and items
summary: Quotes, items (specs), samples and the board and quoting setup behind them; what each page covers and the words used.
screens: []
roles: [sales, estimating, manager, admin]
---

# Quoting and items

This is where a box is priced and its design kept. In RL One you **quote** a box on the
quote engine (board from the suppliers' price books, labour from the quoting rates), get the
quote approved, send it, and when the customer says yes, **convert** it into an **item**: the
design, board, route and price breaks the factory makes it to and the order is entered from.
Items made without a quote are created and costed on the same engine.

Who uses it: staff with the Quoting role build and approve quotes and items; Sales / CSR quote,
send, chase and convert. Quoting also keeps what quotes are priced from (board grades, price
books, supplier prices, the quoting rate tables); Managers and Admins look after the rest of the
setup (flutes, styles, the quoting settings). Read-only, Production and Purchasing staff can look
at items and see a read-only summary of a quote. Shop floor and Warehouse / Shipping see items but
no quotes.

The old system called this area Estimating.

## Screens

| Sidebar | Page |
| --- | --- |
| Sales → Quote requests | [Quote requests](../sales/quote-requests.md): what is waiting to be priced |
| Sales → Quotes | [Quotes list](quotes-list.md), [Quote editor](quote-editor.md), [Customer's copy](quote-customers-copy.md) |
| Sales → Items | [Items list](items-list.md), [Item page](item-page.md) |
| Sales → Items, **By size** tab | [Find an item by size](find-an-item-by-size.md) |
| Sales → Recost items | [Recost items](recost-items.md) |
| Sales → Samples | [Samples](samples.md) |
| Sales → Design requests | [Design requests](../sales/design-requests.md) |
| Setup → Flutes | [Flutes](flutes.md) |
| Setup → Styles | [Styles](styles.md) |
| Setup → Item flags | [Item flags](item-flags.md) |
| Setup → Supplier sheet limits | [Supplier sheet limits](supplier-sheet-limits.md) |
| Setup → Board grades | [Board grades and supplier prices](board-grades.md) |
| Setup → Board prices | [Board price books](board-price-books.md) |
| Setup → Supplier price changes | [Supplier price changes](supplier-price-changes.md) |
| Setup → Quoting rates | [Quoting rates and settings](quoting-rates.md) |

## Tasks

Quotes:

- [Quote a new box](quote-a-new-box.md)
- [Submit a quote for approval, and approve one](approve-a-quote.md)
- [Use a board that isn't listed](use-a-board-that-isnt-listed.md)
- [Quote hex from stock](quote-hex-board.md)
- [Quote a pad from a roll](quote-a-pad-from-a-roll.md)
- [Send a quote](send-a-quote.md)
- [Requote](requote.md)
- [Multi-part quotes](multi-part-quotes.md)
- [Mark a quote won, for somebody else to convert](mark-a-quote-won.md)
- [Mark a quote lost](mark-a-quote-lost.md)
- [Turn a won quote into an item and order](convert-a-quote.md)

Items:

- [Create an item](create-an-item.md)
- [Find an item by size](find-an-item-by-size.md)
- [Set an item's price breaks, minimums and charges](set-item-prices.md)
- [Cost an item on the quote engine](cost-an-item.md)
- [Set an item's route](set-an-item-route.md)
- [Approve an item](approve-an-item.md)
- [Change an approved item](change-an-approved-item.md)
- [Rebuild an old item from a quote](rebuild-an-item.md)
- [Make an item a kit](make-a-kit.md)
- [Add an inner sleeve (laminated box)](add-an-inner-sleeve.md)
- [Copy, move, archive or delete items](copy-move-archive-items.md)
- [Request a sample and record the reply](request-a-sample.md)
- [Check an AI-converted item or quote](check-an-ai-conversion.md)

Setup:

- [Add a style](add-a-style.md)
- [Add a board grade](add-a-board-grade.md)
- [Update board prices](update-board-prices.md)

Background: [Box sizes, blanks and scores](box-geometry.md), [Die-cut sheet sizes](die-cut-sheet-sizes.md).

## Words

- **Item** (also *spec*, *specification*): one product design for one customer: size, style,
  board, print, route, packing and price breaks. The old system called it a specification; RL One
  screens say item. Its number is the customer's letters plus a count from 1000 (`ZZ1001`).
- **Version**: an item's numbered revision. The first is the bare number, later ones add a
  decimal (`ZZ1001.1`). An approved one can be changed in place or by raising a
  **new version**.
- **Item status**: **Pending** (new), **Unapproved** (being reworked), **Approved** (prices
  agreed, can be ordered), **Live** (has been ordered), **Dead** (lost, can't be ordered).
- **Quote**: a priced worksheet for a box, kept apart from the item. It takes the number the
  item will have; with no customer yet it shows as `XXX` and a number.
- **Quote type**: which engine prices it: Slotted boxes, Pads, Trays, 5-panel wraps, Specialty
  boxes, Die cut, Partitions, Sheeter & laminating, Laminated, Custom laminated, Kitted, Custom
  (free-form).
- **Quote status**: Draft, Sent, Won, Lost. **Approval**: whether an approver has passed it.
- **Requote**: a new draft version of a sent, won or lost quote (`ZZ1001.1`), with a reason;
  the sent one stays as the customer got it.
- **Convert**: turn a quote into an item (and optionally a sales order). Converting is what marks
  a quote won.
- **Price break** (*quantity break*): a quantity and its price. An order for
  exactly that quantity takes its price.
- **Quantities and prices**: the quantities a quote is priced at, one row each; each becomes a
  possible price break.
- **Style**: the box design family, numbered as FEFCO (0201 RSC, 0200 HSC, 0203 FOL), one row per
  style and flute, with a standard route.
- **Flute**: the corrugation (B, C, E, BC double wall…), which sets the glue flap, the board's
  thickness and the allowances added to the box size.
- **Board grade**: the board's test and flute, such as `ECT 32 C` or `200# B`.
- **Price book**: a board supplier's price list as printed: grades by order-size tier, adders,
  surcharges and set-ups. Quotes and items cost board from these.
- **Supplier price** (on Board grades): what a supplier charges for a grade in area bands; used
  for board purchase orders, not for quoting.
- **MSF**: 1,000 square feet of board.
- **Blank**: the flat piece cut for one box, **blank width × blank length**.
- **Number up** (*number out*): how many blanks come from one sheet, across × along.
- **Glue tab** / **glue flap**: the strip on the end of a slotted box's blank that is glued to the
  other end to make the tube.
- **Scores**: fold lines. **Mill scores** run across the blank width; **cross scores** along the
  blank length.
- **Route**: the machine steps an item's jobs run through, in order.
- **Costing**: pricing an item on the quote engine. **Recost**: costing items again after board
  prices, rates or the exchange rate change.
- **Readiness**: the "Before approval" checklist on an item.
- **Win chance**: an estimate (0 to 100%) of winning a sent quote, used for the weighted pipeline.
- **AI, not checked**: an item or quote an AI read from an old file that nobody has checked yet.
