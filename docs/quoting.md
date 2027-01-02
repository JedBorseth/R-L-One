# Quoting

RL One's quoting is built to do everything RL Packaging's quoting app, **rl-erp**
(`JedBorseth/rl-erp`), does: costing from the owner's own quote sheets and the board suppliers'
price books, a quote type per box style, quantity breaks, approvals, a requirements page, the
customer's copy, price increases, and turning a won quote into a spec and an order. It is
designed around RL One: quotes are Postgres records behind Effect RPCs, the screens are staff
routes, and a won quote becomes an RL One spec (the old system's "quotation") and sales order.

This page is the design. Read it before changing quoting code.

## Where rl-erp keeps it

rl-erp's quoting is plain browser JS under `legacy/js/`, written in rounds; each round's
contract in `docs/` records the owner's words and the decisions. Read the contract for your
area before porting, and port the **current** behaviour (the latest round), not the older
behaviour rl-erp keeps for quotes saved before a change: RL One has no such quotes.

| Area | rl-erp files | rl-erp contracts |
| --- | --- | --- |
| Board price books, picker | `legacy/js/board.js`, `legacy/js/modules/pricebook.js`, `legacy/data/pricebooks.json` | CONTRACT-2 (ERP.board), CONTRACT-9/10 (upgrades dropdown) |
| Template host, columns, sheets to order | `legacy/js/quotetpl.js` | CONTRACT-2, CONTRACT-3 |
| Stock sheets card | `legacy/js/quotetpl.js` (`stockSheets`, `stockSheetsHtml`), boxpad.js, partition.js | CONTRACT-10 round 21 |
| Slotted boxes, pads, trays, wraps, specialty, die cut | `legacy/js/templates/boxpad.js` | CONTRACT-2, -9, -10 rounds 9-16, 22 (route order), 24 (specialty small runs) |
| Partitions, sheeter | `legacy/js/templates/partition.js`, `sheeter.js` | CONTRACT-2, -10 rounds 17, 18, 20, 22 (chipboard rolls) |
| Laminated, kitted | `legacy/js/templates/laminate.js` | CONTRACT-10 round 19 |
| Custom (free-form) | `legacy/js/calc.js`, the custom editor in `legacy/js/modules/quotes.js` | CONTRACT.md |
| Quotes list and editor, approvals, notes | `legacy/js/modules/quotes.js`, `roles.js`, `sales.js` | CONTRACT-5, -8 |
| Customer's copy (PDF) | `legacy/js/quotepdf.js`, the "On the quote PDF" fields in `modules/quotes.js` | CONTRACT.md, -5 |
| Quoting rates | `legacy/js/modules/quoterates.js` | CONTRACT-2 |
| Price increases | `legacy/js/modules/increases.js` | CONTRACT-8 |

### Rounds ported

The engines follow rl-erp up to CONTRACT-10 **round 24**: round 22's box route order (cut and
print first, glue last), chipboard roll lines on a won partition and "Create roll PO" ("Chipboard
rolls" below), and round 24's specialty small-run fix with its randomized test
(`test/quoting/fuzz.test.ts`). Round 21 (stock sheets on quotes) is the stock sheets card
("Stock sheets" below); round 22's quote numbers are replaced by item numbers ("Quotes" below), and its
quote-to-order hand-off is separate work outside the engines; round 23 (rl-erp saving to a
server) has no RL One counterpart. Round 26's requotes are ported ("Sending and requoting"
below).

rl-erp's `ref/` and `legacy/data/` hold real supplier price lists and spreadsheets: read them,
never copy their numbers into this repo.

## Rules

- **No live business data in the repo** (AGENTS.md). Supplier prices, machine rates, wages,
  margins and customer names from rl-erp stay out of code, tests, docs and commits. Default
  rate tables use made-up round numbers and say in the UI that they are starting figures to be
  replaced; tests use made-up books and inputs (codes starting `ZZ`). Real price books and
  rates are loaded into the database by `pnpm import:rl-erp` (reads a local rl-erp clone).
  Formulas, allowance tables by flute, layouts and the shape of a rate table are not business
  data: port them faithfully.
- **Keep rl-erp's names.** Rate tables keep rl-erp's field names and nesting (machine rows keep
  their `key`s), and inputs keep rl-erp's field names where the concept is the same, so the
  importer can carry rl-erp's values across 1:1 and a reader can compare the two side by side.
- **Faithful maths.** Each engine gives the same numbers as rl-erp's current engine for the
  same inputs, rates and prices. Check it: run rl-erp's legacy JS in Node (a `vm` context with a
  stub `window`, `ERP.ui` and `ERP.store`) on a handful of inputs and compare with the TS port.
  Keep that harness in your scratchpad, not the repo. Committed tests use made-up rates and
  hand-checked expectations. Where rl-erp has a known slip (the contracts name some), do what
  the contract says the sheet means and note it in a comment.
- Engines are pure TypeScript: no Effect, no I/O, no DOM, no `Date.now()` (use `ctx.today`).
- Money is CAD unless a field says otherwise; sizes are inches (decimals) in the engine and
  sixteenths only in the spec tables; percentages are numbers (32.5 means 32.5%).

## Architecture

```
packages/domain/src/Quote.ts           schemas + QuoteRpcs (the contract)
packages/domain/src/quoting/           the engine, shared by the browser and the server
  types.ts                             QuoteEngine, CalcResult, QuotingContext, SpecDraft ...
  common.ts                            settings defaults, mergeRates, rounding, inches, sheets to order, price breaks
  board.ts                             BoardPricer: price a BoardSpec from the price books
  stock-sheets.ts                      stock sheets card: board → stock grade matching, number up, trim, Use
  types/<type>.ts                      one engine per quote type
  index.ts                             QUOTE_ENGINES registry, runQuote()
apps/server/migrations/20261216001*.sql
apps/server/src/quoting/               repos + handlers (quotes, price books, increases, stock sheets)
apps/web/src/components/quotes/        editor, price table, board picker, fields, workflow pieces
apps/web/src/components/quotes/types/  one input form (and rates editor) per quote type
apps/web/src/routes/_staff/quotes/     list, new, editor, print ($quoteNo_.print.tsx, print.tsx)
apps/server/src/import-rl-erp*         loads rl-erp's real books, rates and settings into a database
```

The browser runs the engine on every edit for the live price table (no round trip). Saving
sends the inputs; the server runs the same engine against the database's price books and rates
and stores the inputs, the results and one `quote_breaks` row per price column. The stored
results are therefore always the server's.

### Web: the quote page

Office feedback (December 2026): the quote page was one long scroll, with the quantities and
prices far below the inputs. `components/quotes/editor.tsx` now lays it out like the rest of an
ERP. The header, the approval bar and the banners stay on top; under them are the record's tabs
(`RecordTabs`, [ui.md](ui.md#record-pages)): **Quote**, **Board and costing**, **Documents**,
**Customer requirements**, **Comments** and **History**. The draft lives in the editor, above the
tabs, so moving between them keeps unsaved changes and the leave guard lets it through.

- **Quote** is two columns. On the left the inputs, in labelled rows (`QuoteForm` and
  `QuoteSection` in `fields.tsx`): Job, then the quote type's own sections, then **More**, whose
  parts (pallets and freight, terms and the customer's copy, notes) open when they are wanted. On
  the right **Quantities and prices** (`editor/price-panel.tsx`), which stays in view. A slotted
  box quote fits 1440 × 900 in compact view without scrolling (`quote-layout.spec.ts` holds it to
  that), so anything new on it earns its height. A quote like the real ones (four quantities at
  board prices of their own, warnings, freight, a price list's long note) fits too, with the page's
  scrollbar showing. Under the board a price
  list's note is a line that opens. The panel says a board price
  once for the quantities that share it, a line for each price list, and a warning once however many
  quantities it is for, the worst first, each cut to a line that opens (`editor/panel-lines.ts`).
  Board and costing has all of it, a quantity at a time. A banner over the tabs pushes the panel
  down by its height; that is not promised. Help text goes behind a section's "?". On a
  narrow page the prices go under the inputs and a strip of them is pinned under the header.
- **A row per price break**: whether it is sent, the quantity (or sq ft bracket), cost, margin,
  price each and total. Margin and price are two ways to set the same thing. A typed margin is the
  break's gross profit (`gpByCol`) and takes back a typed price; a typed price is a manual price
  over the calculated one, which shows under it with a reset. The margin shown is always the real
  one. Where the engine adds something after the gross profit (the printing add-on, banding, a
  discount, a minimum) or rounding moves it, the gross profit it was set at shows under it. A
  quantity that is typed over keeps its own margin, Send tick and typed price (`editor/breaks.ts`);
  the price then says which quantity it was typed for ("Typed prices that went stale").
- **Send ticks.** A quote goes out at the quantities ticked: they are `copy.hiddenQuantities`, the
  ones *not* sent, keyed by quantity like manual prices and empty (all sent) on a new quote. The
  customer's copy, the send dialog, "Copy quote text", the sent log (`quote_sends.prices`) and each
  version's prices carry only the ticked ones; `sendQuote` refuses a quote with none. Approval,
  converting and requoting still see every break. A sq ft bracket's quantity moves with the size of
  the box, so the editor keeps the ticks by column key and works the quantities out from them.
- **Board and costing** has every cost row of the engine (`PriceTable`), what is ordered from the
  board supplier, the stock sheets on hand and every supplier's prices. It only shows the prices:
  they are set on the Quote tab.
- **History** has what happened to the quote, its sent log and versions above the changes.

Each quote type gives the page its `Form`, its `Pricing` (the margin for all breaks, under the
rows), and where it has them `Shipping` and `StockSheets` (`QuoteTypeUi`).

### The engine contract

`packages/domain/src/quoting/types.ts` is the reference. In short, a quote type is a
`QuoteEngine<I>`:

| Member | Does |
| --- | --- |
| `id`, `title`, `sub`, `group`, `order`, `unit` | the new-quote picker and labels |
| `ratesKey` | its rate table (`boxes` is shared by every box type) |
| `columnModes` | `["qty"]`, or `["sqft", "qty"]` for the sheet-style sq ft brackets |
| `defaults(ctx)` | a believable starting quote (rl-erp's example inputs) |
| `normalize(raw, ctx)` | tolerant read of stored inputs: anything missing takes its default |
| `calc(inputs, ctx)` | `CalcResult`: columns, bottom-table rows, summary, warnings, near breaks, one-time charges, alternatives |
| `describe(inputs, ctx)` | title, dimensions, customer-facing lines, board label |
| `toSpec(inputs, column, ctx)` | the spec and job a won quote becomes: route, sheets to order, job notes |
| `atTodaysRates(inputs, ctx)` | only on types that copy rates onto the quote: those copies at Setup's figures now (below) |
| `defaultRates()`, `rates(ctx)` | the rate table's defaults, and the saved table merged over them (`mergeRates`) |

Every engine's inputs have `columns: { mode, values, small? }` (the editor draws the quantity
editor from it) and, if they use corrugated board, a `BoardSpec` priced with
`ctx.board.resolve(spec, msf)`. When the board cannot be priced (`ok: false`), the engine adds a
warning and uses the manual $/MSF override field the form offers, as rl-erp does. A margin is a
gross-profit % on the inputs (`gpPct`); selling price = cost ÷ (1 − gp).

**Gross profit per break** (RL One, not rl-erp, which has one margin a quote). `gpByCol` on any
quote's inputs holds a gross profit for single price breaks by column key (`q1000`, `s20000`,
`small`); a break not listed takes the quote's own (`breakGp` in `common.ts`): `gpPct` on box
quotes and partitions, `marginPct` on laminated, kitted and custom ones, and the sheeter's
`markupPct`, a markup that a break's own gross profit replaces. Every column says the one it was
priced at (`CalcColumn.gpPct`). A quote with none leaves `gpByCol` out of its inputs
(`gpByColIfAny`), so one saved before its type took them reads back as it was saved. Changing the
margin for all breaks clears each break's own.

**Ink colours** (RL One, not rl-erp, which has only how many). Wherever a quote prints (the
box types, die cut printed on its cutter, a laminated box's outer), `print.inks` lists the
colours in order: `name` (free text, "" while unnamed), `kind` (`stock`, kept in bulk, or
`custom`) and, if someone picked one, the `swatch` shown on screen (`boxes/print.ts`).

- *The number of colours is the length of the list* and drives the price as before: set-up
  minutes and ink per colour. Names never change a price.
- *A quote with only a count stays one.* `inks` is optional and is left out while nothing is said
  about any colour, so a quote saved before it existed loads with the same inputs (nothing to save,
  no approval lost), prices the same, and shows that many unnamed rows to fill in.
- *Custom ink set-up.* The boxes rate table's `customInkSetup` ($ for each custom colour) is a cost
  of the run, spread over its quantity before margin like the other set-up, not billed once like
  plates: the customer keeps plates, not ink. It is flat for the run (the small-run set-up
  multiplier is for machine time) and has its own line in the price table. It is 0, no charge,
  until staff set it.
- *Suggestions* are the **Stock inks** code table (`reference_codes` kind `ink`), which starts
  empty; picking one marks the colour Stock.
- *Swatches are a guide.* The colour comes from a plain colour word in the name, or from a person
  picking one; the screen says which. RL One holds no Pantone values (they are Pantone's, and a
  screen does not match an ink), so "PMS 300" has no swatch until someone picks one, and a new name
  drops the colour picked for the old one.
- *Where the names go*: the description and the customer's copy (never whether an ink is custom),
  the cost breakdown, the route step, and on converting the item's print colours and so
  the job sheet. The item's internal notes say which are custom. The item itself does not, so costing an item
  starts with every ink as stock: mark the custom ones on its costing.

**Unit prices** are always to 3 decimals (`roundUnitPrice` in `common.ts`), so $2.70146 is
$2.701 and $12.3456 is $12.346. rl-erp rounds to the cent from $10; staff asked for one number of
decimals (2026-12-29). `priceBreaks` rounds every break's price
that way and totals it as unit × quantity to the cent (a half cent rounds up, as the order's line
does in Postgres), and the customer's copy and "Copy quote
text" print a price each the same way; a price per M prints to the cent. The
same rounding applies to:

- a price typed over the engine's (RL One rounds it; rl-erp keeps what was typed, which can
  print a unit price that does not multiply out to its total). A requote at the prices sent keeps
  the 4 decimals and the exact total of a break that was sent at a minimum (`sentPriceOverrides`);
- a break raised to a minimum (the custom engine's minimum order charge, the minimum order
  value): the total is the exact minimum and the unit price minimum ÷ quantity to 4 decimals,
  as rl-erp's `calc.js` does;
- price increases on spec breaks and price bands (`PriceIncreaseRepo`) and a requote with the
  increase;
- the US$ price on the customer's copy: CAD unit ÷ the quote's own US$ selling divisor, printed
  at 3 decimals. For a customer on US
  dollars this is the price their order is entered at ([sales.md](sales.md#orders-in-us-dollars)),
  so a US$ total is always that price × the quantity (`foreignTotal`), never the Canadian
  total ÷ the divisor. A quantity billed at a minimum is the exception (`atMinimum`): the amount is
  what was agreed, so its US$ total is the minimum ÷ the divisor and its US$ price each follows
  from that (`foreignUnitPrice`). C$150.00 at 1.32 is US$113.64 for 500 pieces or 1,600,000. The
  order line takes that price to 4 decimals. Where 4 decimals would leave the line more than 5
  cents from the amount, in either currency, the line is one lot at the amount.

A converted spec's break price and the order line price take the quote's already-rounded unit
price (`ConvertQuote.ts` stores it to 4 decimals, which keeps it unchanged). Staff screens show
every price and cost each to 3 decimals too (`unitPriceText`). A price kept to 4 (a minimum, an old
letter's) reads to 3 there; its total is exact, and clicking into the price shows all of it.

`runQuote(id, raw, ctx)` normalizes, prices and describes a quote and never throws: an engine
error comes back as a warning on an empty result.

### Board

A price book is a supplier's list as printed: tiers (the supplier's own MSF brackets and
labels), base grades by tier, adders ($/MSF or per medium), % surcharges, small-sheet adders and
set-up charges, in the supplier's currency (`PriceBookBody` in `Quote.ts`, documented in rl-erp's
`board.js` header). Nothing is stored as a pre-multiplied grade combination: the estimator picks
base grade + liner + upgrades and the pricer composes the price. `supplier: "auto"` picks the
cheapest book that can make it, in CAD (USD books × `settings.fxUSDCAD`). Every change to a book
keeps the previous version in `board_price_book_history`.

A grade row can carry the supplier's sheet limits (`PriceGrade.limits`, the old system's Adjust
Material Prices `PCKm011`): smallest and largest deckle and chop, maximum number of scores and
minimum gap between scores, in inches, edited on the book's **Sheet limits** tab. The pricer warns
when a quote's sheet is outside the grade's deckle (sheet width) or chop (sheet length), has more
mill scores than it takes, or has two closer than its gap; it never refuses. A book can also say how
many scores its price includes (`extraScore`): a sheet with more gets a warning to check the charge,
since the books give no price for them. An upgrade priced per 1,000 lineal ft goes in the price once
the sheet's width is known (12,000 ÷ width in inches is the lineal ft in an MSF). The insert charge
(`insertCharge`, a % with a minimum) is added only when a quote asks for it: see "The supplier's insert
charge" under Board prices by supplier.

**Flutes (departs from rl-erp).** A book prices a grade by wall: the supplier's single-wall
price holds for B, C, E or any single-wall flute, and the double-wall price for any double-wall
flute. A row's `flutes` only choose between rows: when some row lists the picked flute, that
flute prices from it; otherwise rows that name no flutes, then every row of the wall. rl-erp
refused a flute the grade didn't list ("lists 32 ECT in B/C flute only") and warned "confirm E
flute is available"; staff found both wrong, so neither is said. A supplier that charges more
for a flute has it as data: an adder with `on: "flute"` and `flutes` is added to every board in
those flutes (not on a quoted row), any adder with `flutes` applies only to them, and a %
surcharge can name flutes too. The picker has no "Any" flute and no wall toggle: every flute the books name
is one button in a row, single wall's then double wall's (each in `FLUTE_ORDER`), and picking a
flute sets `BoardSpec.wall` to the wall it was listed under (Trello card 55); a flute named in
both walls shows as "C SW" / "C DW". A board starts in `DEFAULT_BOARD_FLUTE` (C single wall, BC
double wall), or the first flute the books name for the wall; a spec stored with `flute: null` still prices, and the picker shows the default until the
board is next changed.

**Unpriced board (departs from rl-erp).** rl-erp costed a board no book could price at $0 with a
warning, so the quote went out with the board left out of its cost and a normal-looking
margin. In RL One a price of $0 is no price: the pricer never takes a $0 grade cell, white top
or upgrade (an upgrade listed only at $0 is price on request, and a $/MSF option beats a
per-1000-lineal-ft one), and the importer reads a $0 grade cell as
blank. A column whose board still has no price (no book, no typed $/MSF or $/sheet, a custom
line with no sheet size) carries `CalcColumn.unpriced`; the editor heads it **No board price**,
and the server refuses to send it, mark it won, convert it, cost an item at it, or recost an item
to it (`unpricedBoardMessage`). A typed price must be more than $0. One exception: a break whose
price somebody typed (an old quote read from its letter) converts when whoever converts ticks
**Convert at the typed prices** (`acceptNoCost`), or buys it in; its item's cost leaves the board out.

**Common upgrades** (Trello card 43: "the most common upgrades are WRA, 33# medium, 35# white
and 56# white"). The picker's "Add an upgrade" list starts with them, in bold, under **Common
upgrades**, each only when a book offers it for the board; the other groups no longer list them.
The list is `COMMON_BOARD_UPGRADES` in `quoting/board.ts`: upgrade keys, and white tops by weight.
A white top of a weight sets the liner to white and `BoardSpec.whiteTo` to `"35W"`; the pricer
then takes the book's white adder for that weight, one whose `to` reads it or whose label gives
it ("#35", "56#"), and falls back to any white adder for the grade as before. A chip shows the
weight, with a warning when the shown book has none for the grade. The list is a shadcn Select
rather than a native one, because a native option can't be bold in every browser.

**Liner upgrades** (Trello card: "ECT32 upgraded from 35# liner to a 42# liner for BOTH sides, not
just 1"). Some extras are priced for each liner they go on: the adder's `per` is `"liner"`, or its
label says "per liner" (`isPerLiner`). Their chip asks which: **One liner**, **Outside liner**,
**Inside liner** or **Both liners** (double wall has a centre one). `BoardSpec.linerUpgrades` keeps
the answer by adder id; the price is the book's figure times the liners, shown once ("+ 5.00 ZZ
kraft 35K → 42K, both liners (2 × 2.50)"). The rules are in `quoting/liner-upgrades.ts`:

- **One liner** says nothing about the side. It is what the upgrade meant before it was asked, so a
  saved quote keeps its price and its words. The books don't say which liner that is.
- **What fits** comes from the book: the liners in the grade's combination that are the adder's
  `from` (35K-23M-35K has two; 35K-23M-26K one), else the ones its label names, else every liner of
  the wall. A white or coated outside liner is not one of them, and a liner takes one upgrade, so
  the two sides can have different ones when the book lists both.
- **When the board changes** (`fitLinerUpgrades`), an upgrade that no longer fits is lowered to the
  liners left or taken off, and the picker says so. The pricer checks too, and warns, for a book
  that changed under a saved quote.
- **What is bought.** The price line shows the upgraded combination (42K-23M-42K), also when only the
  outside liner or the medium changed, and the board's
  label names the liners, on the copy and in the job notes. Converting gives the item that combination as
  its own (`combinationOfMake`; the grade's fills in what the book leaves out), so the board PO,
  the job sheet and the item page all say it. Not when another board, or a stock sheet, was
  picked. With the side not said, its note is "one 35K liner upgraded to 42K". A laminated
  item keeps one combination, its outer board's: its sleeve's goes in the job notes.

### A board that isn't listed

Office feedback: an unusual board (say 93 ECT) meant leaving the quote in the old system to
create the material and flute first. In RL One the board picker has **+ Add a board that isn't
listed**: ECT, wall, flute, liner, supplier, price per MSF (CA$ or US$) and an optional good-until
date, typed over the open quote, whose unsaved edits stay.

- **On this quote only** (the default). The board goes in the quote's own inputs as
  `BoardSpec.custom` (`CustomBoard`), so saves, requotes and copies carry it. `resolve` gives
  that price and reads no book: no tiers, adders, surcharges or set-up, because what was typed
  is the whole price. The quote reads "custom board, price typed" where a book's tier would be,
  has a board price (it is never `unpriced`), and the customer's copy names the board without its
  supplier or price. It replaces an older **Your $/MSF** (and a custom quote's $/sheet): the
  form hides those fields while the board is custom and the engines ignore them. Quotes without
  `custom` read and price exactly as they did.
- **For everyone** (`addBoard`, `rates.edit`; staff without it don't see the choice). One board is
  three records: the grade (`materials`), the supplier's price for it (`supplier_materials`)
  and a row in the supplier's price book, made in one transaction by `BoardList` through the
  repos those screens use. It uses the records that exist: a grade is the same board when its
  text reads as the same ECT, flute and liner (`isBoardMaterial`), a price purchasing already
  keeps is left as it is, and a board the supplier's book already prices is refused
  (`AlreadyExists`). A supplier with no active book gets one, with one tier for any quantity. The
  quote then picks the listed board, with no `custom`.
- **A quoted row** in a price book (`PriceGrade.quoted`) is the supplier's price for that one
  board in its own liner, the same at every tier. The pricer adds no liner adder, surcharge,
  small-sheet adder or set-up to it, so the quote that added it keeps its price; picked upgrades
  still add up. Setup › Board prices marks the row and edits its price and good-until date.
- **Already listed.** When a book prices what is being typed, the dialog says which and offers to
  pick it. The typed price can still be used on this quote.
- **Good until.** From the day after, the quote carries a warning (the quote's typed board and a
  quoted row alike). It blocks nothing.
- **The Board prices panel** compares with what the books charge for the same board and says
  the quote is priced at the typed price; **Use** on a supplier drops the typed board.
- **Converting.** See "Board" under Convert: the job needs a grade to buy.

`quoting/board.ts` (`normalizeCustomBoard`, `resolve`), `quoting/board-list.ts`,
`components/quotes/add-board-dialog.tsx`.

### Board prices by supplier

Owner (December 2026, as relayed): he wants every big board supplier's price breakdown on
screen at once, and to see a supplier's price break when ordering a bit more board would reach
it: order 1,000 sheets with a price break at 1,010, and he should probably just order the 10
extra. This is about the board RL buys from the supplier, not the boxes it sells.

The quote's **Board and costing** tab has it as the **Board prices** panel, one for each corrugated
board the quote prices from the books (`quoteBoards`, `quoting/quote-boards.ts`): one on the box
types and corrugated partitions, one a piece on laminated quotes, a layer on custom laminated ones
and a board line on custom ones, each named ("Board prices: Outer piece") and read on that board's
own sheets. Chipboard partitions, sheeter quotes and pads off a roll buy rolls and kitted ones no board, so they
have none; nor does hex. Supplier prices are costs: the panel needs `prices.view` and `costs.view`.

- **Every supplier's prices.** Each active book that can make the board, cheapest first (the
  ranking Auto uses), with every one of its tiers: label, $/MSF in CAD (and US$ for USD books)
  and set-up charge. The tier each quantity column lands in is marked, and so is the cheapest
  book at each quantity. **Use** sets the board's supplier to that book. Books that cannot make
  the board are listed with the reason. A sent quote shows the prices without Use.
- **Price breaks for each quantity.** For each column, the sheets it orders and their MSF, and
  for each book every higher tier: the sheets that reach it, the extra sheets, and the board bill
  now and at the break. A break is reached at ⌈tier minimum MSF × 1000 ÷ sq ft per sheet⌉
  sheets. With several sheet lines (partitions' long and short pieces) every line is scaled in
  proportion and rounded up, so the pieces still pair up, and the panel gives each line's count.
- **The supplier's insert charge.** When a supplier that makes the board lists one, the panel has a
  tick, **Add the supplier's insert charge**, off by default (`BoardSpec.insertCharge`): the lists
  don't say when it applies. Ticked, each quantity pays the book's % of that board's cost as the
  quote prices it, or the book's minimum if that is more (US$ at the quote's rate), once an order,
  spread over the pieces. Set-up charges are not part of what the % is taken on. It has its own
  costing row on every type, so it earns the margin and is in the board bills above, and Auto counts
  it when it picks a supplier. Each board of a quote has its own tick. It is not added to a typed
  $/MSF, a typed board or a board the customer supplies, and it does not make a price a small-order
  price. `insertChargeOf`.
- **Upgrades by supplier** (the owner's follow-up: every supplier "with upgrade options for all
  of them"). A table with a column per supplier that makes the plain board and a row per option
  any book lists for it: white and coated tops, the upgrades (33# medium, WRA, wax, non-skid by
  coverage, oil/water coating) and each book's own extras. A cell is what the option adds per MSF
  at that supplier, in CAD (and US$ for USD books), with any set-up it adds and the pricer's note
  (an adder it requires, a price per 1000 lineal ft); a dash where the supplier does not list it.
  Each option is priced on its own over the plain board (the quote's wall, flute and grade, kraft
  liner, nothing else) at the first column's order, as the pricer's price with it less the price
  without, so a per-medium adder counts each medium and a book's % surcharge is included, and
  the figures do not depend on what else the quote has ticked. The first row is the plain board
  itself. **Add** puts the option on the quote's board (a book's own extra also picks that book
  when the supplier is Auto, as the picker does); options already on the quote are marked
  (`boardUpgradeTable`).
- **The board bill** is what the supplier charges: MSF ordered × $/MSF in CAD + the book's
  set-up charges at that tier. The MSF is the column's ordered sheets, priced at their size. It
  is not the quote's material cost, which adds waste and spreads set-ups over the run.
- **Worth ordering.** A break is worth ordering when the bill at the break is less than that
  book's bill now, and less than the quote's board bill now. The panel shows these in green,
  with what the extra sheets save; another book's break also says to use that book. A break
  within `settings.nearBreakPct` of the order (the near-break rule) that costs more shows
  quietly, with what the extra board costs. Breaks further away are not listed as advice; the
  tiers show them.
- The advice is for whoever buys the board. The quote's prices and sheets to order stay as they
  are, and the near-break suggestions (add a quantity) work as before.

**Near a price break** (rl-erp round 9). Beside the prices, a quantity a little above one quoted that
takes the board to its supplier's next price is offered as another quantity, when the order is
within `settings.nearBreakPct` of it. Box types and partitions work it out in their engines;
`withBoardNearBreaks` does it for the types with several boards (laminated, custom laminated,
custom), a tip for each piece, layer or line that is near, at the price the whole quote would then
have. A board with a typed price has no break to reach.

rl-erp has only "Compare suppliers", a link in the board picker that opens a table of one
$/MSF per supplier at the order's size. In the quote editor the panel replaces it
(**Compare**, beside the board's price, opens it); the picker keeps it elsewhere (the price check
under Setup › Board prices). The picker's "Add an upgrade" list names prices only for the chosen supplier or as
text; the table sets them side by side. The maths is `boardLadder`, `boardOrderBreaks` and
`boardUpgradeTable` in `quoting/board-breaks.ts`.

### Rates and settings

`quoting_settings` (one JSON row) holds what every type shares: benefits on wages, FX, US$
selling divisor, overhead, overs %, near-break %, validity, lead time, the closing and terms
printed on the customer's copy, and approval settings (`QuotingSettingsValue`, defaults in `common.ts`). `quoting_rates` holds one JSON rate
table per rates key; the engine merges it over `defaultRates()`, so a table only stores what
someone changed. A machine row can name an RL One machine (`machineCode`) so a won quote's route
lands on real machines. Every rate table picks it from Setup's active machines
(`MachineCodeField`); a code saved before that is not one of them stays, marked, until changed.

**Machine rates** (`quoting/machine-rates.ts`). Setup › Machines is the one table of what a machine
costs. A row that names a machine with an hourly rate there takes these from it, and the rates
editor shows them greyed:

- $ an hour, or crew, wages and machine rate where the row keeps them apart; work priced by the
  person (kitting, laminating, partition assembly) takes the hourly rate ÷ crew;
- set-up and run speed, where the machine has them. A speed is read as sheets an hour on a row
  counted in sheets, and a double-wall speed is never faster than it.

A machine whose rates are all 0 changes nothing, so a rate entered there is what reprices quotes. A
row with no machine, or an outside one, keeps its own figures. Glue, ink, dies, small-run factors
and prices per piece are always the row's. A sent quote keeps its price; a draft reprices when it is
saved. Rates with a date to come (below) are the row's own, so they apply where no machine does.

**Rates copied onto a quote** (`quoting/copied-rates.ts`). Most rates are read from Setup each time
a quote is priced. Some are copied onto a new quote so an estimator can change them for the job: a
partition's chipboard prices, a sheeter quote's roll price, weight, convert, transport and
laminating charges, the price and weight of a pad's roll stock, the laminator's crew, rates, speed, set-up and spoilage, and the kitting labour
rate. Opening and saving a quote keep its copies. Quoting the job again takes today's: a requote
(whichever prices it starts from), **Duplicate**, **Recost items** and an item's own costing call
the engine's `atTodaysRates`.

- *A figure typed for the job stays.* The quote keeps what Setup said when each figure was copied
  (`setupFigures`; `setupRate` on a kitting labour line). A figure that differs from it was typed.
- *Quotes saved before that record* take today's prices ($/MSF, $/ton, $/hr), as nothing says
  otherwise, and keep how the job runs (crew, speed, set-up, spoilage), which may have been typed.
  Chipboard and roll stock that is not on Setup's list keeps its price.
- *Margin, markup and waste %* are the quote's own on every type and stay.

**A flute the allowance table doesn't have** takes C's allowances (BC's on double wall) and warns on
the quote, on every type sized from inside. A flute is added to the Boxes table on Quoting rates;
double wall reads either way round (CB is BC). The Custom type's suggested blank has its own
approximate list (`CUSTOM_FLUTE_ALLOW`) and says so when a flute is not on it.

**The buying FX follows the Bank of Canada.** `fxUSDCAD` (CA$ per US$, used to cost US$ price
books) follows the bank's daily average rate (Valet series FXUSDCAD) plus a buffer while
`fxAuto` is on, the default. The backend worker fetches the latest rate every day at 22:15 UTC (a Cron Trigger,
`FX_REFRESH_CRON` in `apps/server/src/worker.ts`), after the bank publishes it by 16:30
Eastern; staff with `rates.edit` can fetch it at once with `refreshFxRate`. Each business day's
rate is saved in `fx_rates` as the bank published it, and the latest one plus the buffer is
written to `fxUSDCAD` (`FxRateRepo`, `BankOfCanada`). The buffer (`fxBufferPct`, 0 to 20%,
default 0) is the owner's cushion (2026-12-18): RL never buys US dollars at the bank's own
rate, so 2% turns the bank's 1.4449 into a buying rate of 1.4738 (`bufferedFxRate`, rounded to
four decimals; 0 keeps the bank's rate exactly). Setup › Quoting rates shows the bank's rate,
its date, the buffer and the buying rate they make. While `fxAuto` is on, a `fxUSDCAD` sent
with a settings save is ignored, and turning `fxAuto` on or changing the buffer sets `fxUSDCAD`
to the latest saved rate plus the buffer at once; off, staff type it as before (the buffer does
nothing) and the daily fetch still saves the bank's rate without touching it. A rate more than
10% from the last saved one (saved within two weeks) is refused as a bad read (logged; the refresh fails with a
message), and a bank that can't be reached changes nothing. The US$ selling divisor
(`usdSell`) is always set by hand; it prices orders for customers on US dollars, and a change
applies to orders entered after it. `latestFxRate` is open to all staff (purchasing can read
the rate); the setup's `fx` is blanked, like the other costing settings, for staff who see
neither costs nor the workings.

**A quote's own exchange rates** (owner's decision, 2026-12-18). Setup's `fxUSDCAD` and
`usdSell` are what a new quote starts with, not what every quote uses for ever. Each quote saves
the two rates it is priced with (`quotes.fx_usdcad`, `quotes.usd_sell`; `Quote.fxUSDCAD`,
`Quote.usdSell`): its US$ price books are costed at its buying rate and its customer's copy
divides by its selling divisor, so re-opening, printing or sending it later gives the same
numbers whatever Setup's rates or the bank's do since. The engine takes them through
`withQuoteRates(ctx, rates)`, which reprices the board at the quote's buying rate
(`QuotingContext.withRates`); the editor, the customer's copy, `saveQuote` and Convert all price
a quote that way (`ratesOfQuote`).

- *The editor* shows both under the prices ("US$ buying rate", "US$ selling divisor"), and the
  person quoting may change either for that quote; prices work out again as it is typed, and
  saving sends them with `saveQuote` (`fxUSDCAD`, `usdSell`). A rate that is not Setup's now
  says "Changed from Setup's …", with **Use Setup's** to take Setup's again. Changing either
  clears an approval as a price change does (the divisor moves the US$ price without moving a
  CA$ one). A sent quote keeps them as sent, like the rest of it.
- *A requote or a copy* starts from Setup's current rates (the default: a new version is a new
  price), unless the quoter keeps the old ones: "Keep this quote's exchange rates" in the
  requote dialog, or "Duplicate at this quote's exchange rates" (`keepRates` on `requoteQuote`
  and `duplicateQuote`), offered when the quote's rates are not Setup's.
- *Quotes saved before quotes kept their rates* (both columns null) follow Setup's, as they
  did, until someone types a rate on one.
- *Spec costing* without a quote (item costing, recosts, price increases) keeps using Setup's
  rates.
- *Who sees them:* the buying rate goes with the workings (`seesQuoteWorkings`), the divisor
  with `prices.view`; each is null for anyone else.

Order and invoice currency are not part of this: billing a USD customer in US dollars (a
separate change) takes the US$ price the quote showed, which is why the quote keeps its own
divisor.

**Overs default to 0, at RL's request.** RL orders board for quantity ÷ number up, with no extra
on top. rl-erp's 3% was its own code default (`SO_DEFAULT_OVERS`), not RL's, so RL One's
default `oversPct` is 0 and migration `20261229010500_quoting_overs_zero` set a stored 3 to 0
(any other stored value was set by hand and stays). A per-line overs typed on a quote still
works for the quote's own sheet count (Convert never carries overs to the job; see "No overs"
under Convert). With no overs, the notes and sheet-to-order lines print the sheets with no "+ 0% overs".
Overs change only the sheets to order, never a quote price, except on a partition saved before
card 121 with "Cost from ordered sheets" ticked (a partition quoted slotted or die cut prices
the sheets it uses, not the sheets ordered; see "Partition cutting"): there material is the ordered sheets (overs included) × $/MSF, so
dropping overs lowers that cost about in proportion, unless the smaller ordered MSF falls into
a dearer $/MSF bracket, which can raise it.

### Every machine on a Custom quote

A Custom quote's operations pick from every machine RL has (`types/custom-centres.ts`). Nobody
keeps a second list: `customRatesInUse(ctx)` is the custom rate table's own work centres, unchanged
and first, then

- the Boxes rate table's machines (AOpack, guillotine, Jumbo, sheeter, laminator…), keyed
  `box:<row>`, at the row's own $ an hour, set-up and speed. The flatbed, rotary and slitter are left
  out, as the custom table has a work centre for each; one of those that names no RL One machine
  takes the Boxes row's;
- each active machine in Setup that neither table names, keyed `machine:<code>`, at Setup's rate:
  labour for its operators plus the variable and fixed rates (`QuotingSetup.machines`).

They are added when a quote is priced and never saved with the custom table, so a rate has one
home, a table saved years ago gains a new machine, and saved quotes price as they did. The Quoting
rates screen and new quotes' defaults read `customRates(ctx)`, the table alone.

A machine with no rate is still offered, as "no rate yet". A step on one costs $0 and the form and
the warnings say so, naming where its rate is entered (`noCentreRate`); one with no speed says that
only its set-up is counted. No figure is ever made up for it. A won quote's step lands on the
machine its work centre names.

The box types list the machines each can run on (`BOX_STYLES[…].machineKeys`), trays and wraps the
guillotine, slitter, stapler and gluer included. The ones most jobs don't run on
(`lessUsedMachineKeys`) are behind **More** until ticked, so a box quote still fits a
1440 × 900 screen. A ticked machine with no rate or speed is
warned about the same way. The list only decides which chips the form offers and which of an item's
route steps its costing ticks: a machine ticked on a saved quote is priced whether it is listed or not.

### Quotes

A quote has a number (see "Quote numbers" below), a type, a customer (optional while
drafting), a title, inputs, results, manual price overrides keyed by quantity, notes for the
customer and for staff, a requirements page (blocks), a status (`draft`, `sent`, `won`, `lost`)
and an approval status (`none`, `submitted`, `approved`, `changes`, `rejected`). `quote_events`
records each step with who and when.

**Size.** Every save stores the size the quote's engine describes (`describe().dims`, inside
dimensions) in `quotes.length_16ths`, `width_16ths` and `depth_16ths`, beside `description`;
null when the type has no size (kitting, a laminated sheet) or no length and width are typed.
`searchQuotesBySize` reads them, so Items by size lists the quotes not yet made into items
under the items (the old system's `PCKe027`, where a quote is a spec).

**Quote numbers.** A quote takes the number its item will have: the customer's letters + that
customer's own count from 1000, shared with items entered without a quote (CPP1000, CPP1001). The
rules are in [the departures](departures.md#item-numbers); rl-erp's one sequence for
every customer (CONTRACT-10 round 22) is gone.

- `quotes.item_no` and `item_version` hold the number, and the generated column
  `quotes.reference` the whole of it (`reference` on `QuoteSummary`). Every screen, toast, event
  note and customer copy shows `reference`; `listQuotes` search matches it, the exact quote first.
- `quotes.quote_no` (`number_sequences` row `quote`) is the key in URLs and RPCs and is shown
  nowhere else.
- With no customer yet a quote has no item number: `quote_code` is XXX and `reference` is XXX and
  the key, padded to four digits. Picking a customer gives the draft that customer's next number,
  and so does changing it. A copy is a new item, so it takes a new number.
- A requote is the next version of the same item (CPP1001.1), counting the item's own versions
  too, so a decimal names one design whether it was quoted, made or both.
- Converting makes the item with the quote's number. A requote won on an item already made
  becomes that item's next version.
- New letters for a customer (`ItemPrefixTaken` when another has them) carry over to its drafts;
  sent, won and lost quotes keep theirs, even when reopened.
- Quotes made before item numbers keep what they were sent as (CPP0001, 10001), in `quote_code`
  and `quote_no`.

**Approval.** With `approval.required = "all"` and at least one approver named, a quote needs
approval unless whoever priced it is an approver, or its largest break total is under
`autoApproveUnder` and every priced break's margin is at least `minMarginPct`: a quote under the
minimum margin needs approval at any size (docs/departures.md, "A quote under the minimum margin
needs approval"; a minimum of 0 asks for none). Whoever priced it is its author, until someone who isn't an approver
changes its customer, inputs or prices (`quotes.priced_by`; blank for the author, as on every
quote made before the column). A change by someone named as an approver at the time leaves it
as it was: an approver who edits a rep's quote still approves it. Until it is approved it
cannot be marked sent or won, printed for the customer, or converted. The author submits it
(with a note); an approver approves, sends it back with comments, or rejects it. Whoever wrote,
priced or submitted it can withdraw it. While submitted, only an approver can edit it. Editing an approved quote's inputs, prices or pallet price as a
non-approver puts it back to `none` (event `edited_after_approval`). Approvers see each break's
margin and a warning under `minMarginPct`. With no approvers named, nothing needs approval. An
approver is someone named in the settings **who also holds `quotes.approve`** (docs/auth.md): a
named user whose roles lack it can neither decide, edit or withdraw a submitted quote nor see
the "awaiting my approval" queue. (They still need no approval for their own quotes.) The
settings warn beside each named approver who can't approve (`StaffDirectoryEntry.approvesQuotes`).

- **A cost that is missing is never a margin.** A material with no price, a kit part with no
  cost and so on make `costMissingWhy`. With approval on, such a quote needs it at
  any size, the approver sees why in place of "at or above the minimum", and `decideQuote`
  refuses to approve it without `acceptNoCost`. The quote then says it was approved without knowing
  the margin, until its prices or inputs change, and can be sent and converted at those prices.
- **Nobody is left waiting for someone who can't answer.** When none of the named approvers can
  approve (their roles, a disabled account, never signed in), anyone holding `quotes.approve`
  may, and they are the ones told (`ApprovalRules.anyoneMayApprove`). As soon as one named
  approver can, it is the named ones only again.
- **A submitted quote that stops needing approval leaves it.** Saving the approval settings
  takes such quotes back to `none` (event `withdrawn`, "It no longer needs approval") and tells
  their people (`releaseUnneeded`); so does an approver's edit that brings one under the
  auto-approve limit, or its margins up to the minimum. A quote waiting for an approver who is
  replaced waits for the new one.
- **A quote that needs no approval can be submitted all the same** (`quotes.approval_asked`): an
  approver's own, or one under the auto-approve limit, from **⋯ → Submit for approval** or by
  their Claude with `submitQuote`. It then waits, blocks and is answered like any other, and any
  approver may approve it, its author included. It is held until it is approved or withdrawn, or
  approval is turned off; sent back or rejected, it is still held. This is for quotes an AI
  writes under an approver's own sign-in, which nobody has looked at yet.
- **Who is told, and when** (bell and push): the approvers as it is submitted and each working
  morning while it waits, the author at each answer
  ([notifications.md](notifications.md#quote-approvals)). The submit dialog names who it goes to.
- **An imported quote belongs to whoever first works on it.** The old quotes the import made
  ([quote-import.md](quote-import.md)) start as the import account's. The first person to save
  one, mark it checked or submit it becomes its author (`QuoteRepo.claim`): approval goes by
  them, it is in their Mine list, and its follow-ups are theirs when the account has no rep of
  its own. Its `created` event keeps the
  import. Migration `20270210033243_quote_approval_notices.sql` did the same for those already
  priced, submitted or checked.

The rules are in `apps/server/src/quoting/approval.ts`.

**Sending and requoting** (rl-erp round 26). The send dialog offers two ways. **Email from
orders@** emails the quote text (editable), with the customer's copy PDF attached, from
orders@rlpackaging.ca and, once
Microsoft has taken it, records the send in the same call (`emailQuote`, [email.md](email.md)):
it is the only address RL One sends from, staging emails only @rlpackaging.ca addresses, and an
email that did not go out records nothing on the quote. **I sent it myself**: staff email the
quote from their own mailbox (the downloaded PDF, or "Copy quote text"), hand it over or read it
out, and record the send: how it went (`QuoteSendMethod`), who to and a note. The text of both is
built from the same rows as the PDF (`quoteText` over `itemRows`, `components/quotes/quote-text.ts`),
so it carries whatever the customer's copy does: the one-time charges, "to be confirmed" ones too,
the pallets, each or per M as the quote is priced, and US$ for an account that buys in it. Only email needs an
address; the others take a name, or nobody. "Log another send" records a resend of a sent quote.

Printing or downloading the customer's copy of a draft that may be sent then asks, once a visit,
whether it went to the customer; the page's **Mark sent** opens the same dialog, and marks every
draft on a copy with several. Every way of marking a quote sent, `setQuoteStatus` to `sent`
included, goes through one write (`recordSend`), which in one transaction:

- marks a draft sent, after every check a send makes, and raises its follow-ups;
- stores how it went, the recipients, the note, who sent it and the prices as they went
  (`quote_sends`);
- adds the send to the customer's contact log (`customer_activities`), so it counts as the last
  contact. Email addresses stay in the sent log, which hides them without `contacts.view`;
- moves an account at Lead or Qualified, or a prospect with no stage, to Quoted when a draft goes
  out. A stage further on, or one that ended, stays.

Once sent, a quote stays as the customer got it: `saveQuote` refuses a change to its customer,
contact, title, dates, customer notes, inputs or prices (`InvalidState`), and only the internal
notes and the requirements page still change. To change the offer, **Requote** it
(`requoteQuote`, with a reason and optional detail): a new draft under the next number, linked to
the original (`quotes.requote_of_id`, one `family_id` for every version), priced either at the
prices sent (as manual prices, to adjust from) or at today's costs (which picks up price
increases). It takes the original's files with it, as a duplicate for the same customer does
([attachments.md](attachments.md#a-quotes-files-on-its-next-version)). The original records "Requoted as …" and shows "Replaced by …"; every version lists
the family with each version's reason and prices, and the quotes list shows "Version n of m".
Starting a requote closes nothing: until the new version is **sent**, the customer holds the original,
which can still be won, lost or converted (`replaced.ts`). It says which version is being made from
it, and a second requote is not offered meanwhile.
A won or lost quote is requoted the same way instead of being reopened (`setQuoteStatus` still
accepts `draft` for the API).

**Changing the status.** The status itself is the button that changes it (`QuoteStatusMenu`), in
the quote's header and on every row of the quotes list: convert, approve or submit, sent, won,
lost, and **Not lost** or **Not won yet**, which put a quote marked by mistake back to sent (draft
if it was never sent) and clear the lost reason. What has to wait is greyed and says what for. A
converted quote stays won. One badge says where a quote stands (`quoteStanding`): the approval
only while it is a draft, "Won, to convert" until it has an item.

- *The increase since a quote* (`Quote.priceIncreaseSince`, rl-erp's `incForQuote`): for a
  sent, won or lost quote with a customer, and for an old quote read in from its letter
  (`aiConversion`) even as a draft, since it holds the letter's prices, every approved customer increase for that customer
  whose effective date is after the quote date and on or before today, each at that customer's
  %, compounded in date order. An increase still waiting for its date does not count yet, and an
  undone one is a draft again and never counts (docs/departures.md, "Price increases apply by ship date"). `with_increase` raises each price sent by the
  compound factor and rounds it once as a unit price (2.74 × 1.155 → 3.165), as rl-erp's
  `raise` does; with no increase since it is refused (`InvalidState`) and the dialog does not
  offer it.
- *The banner.* A sent or won quote that such an increase post-dates, and that no requote has
  replaced, shows "Price increase since this quote: +x% (from date)", what a reorder would cost
  now at the quantity won (else the largest break), and **Requote with the increase**, which
  opens the requote dialog with reason "Price increase" and the increase picked. The quote
  itself is unchanged. An old quote read in as a draft shows it without the button.
- *Converting.* The convert dialog names the increases and offers **Convert with the increase**,
  unticked: `withIncrease` raises the item's breaks and the order's price by the same factor,
  each rounded once, and the item's internal notes say so. The quote keeps its own prices.
- *Expired quotes.* Sending, printing or converting a draft or sent quote past its valid-until
  date warns that the old date prints and offers today's (`ExpiredNotice`): a draft is dated today
  in place, which reprices it like any save; a sent quote gets a new version at the prices sent.
  Either can take the increase since. Nothing is refused.
- *The history* (Records → Versions; rl-erp's "Quote history", owner's request in round 26).
  Each version shows the date it was quoted and the date it was sent, its reason ("First
  quote" for the first), its prices and its status. The version the customer approved (won) is
  tinted green and tagged "Approved by customer" with the date it was won
  (`QuoteVersion.wonAt`, `quotes.decided_at`) and, when it was won with a sales order, the
  quantity ordered (`wonQuantity`, the order's first line); the version being viewed is
  outlined. Version and send prices reach only staff with `prices.view`.

**The customer's copy** (rl-erp's quote PDF, `legacy/js/quotepdf.js`, which copies the plant's
paper quote form; its fields are set in `modules/quotes.js` "On the quote PDF"). The print page
(`/quotes/<no>/print`, or several quotes at `/quotes/print`) shows a PDF that the browser
makes with react-pdf (`components/quotes/pdf/`, on the kit in `components/pdf/kit/`). The page
offers **Print** (the PDF itself, through the browser's PDF viewer) and **Download PDF**, and the
quote email attaches that same file. The layout is RL One's own, on letter paper, and carries
the same information as rl-erp's form. It fits its pages by the customer-document page rule
(docs/departures.md, "Customer documents are PDFs that fit their pages"):

- **Letterhead**: the logo, with our name, address, phone and email from Setup > Company
  (`getCompanySettings`) under it.
- **Bill to** (the account address, with "Attn:"), **Ship to** (the delivery address picked on
  the quote, else the customer's default delivery address, else the account address) and an
  **account block**: date, quote number, account number (the customer code), phone, email,
  and valid until. Under it, **Your contact at RL Packaging**: the customer's rep by name, with the
  phone and email on their code (`RepAttributes`, Setup › Codes), apart from the customer's own.
  Then **Prepared by**: the quote's author (`Quote.author`) with their email, and the phone on
  their rep code if they have one. An author who is the customer's rep is named once, as the
  contact, and an imported quote nobody has taken on names nobody. What is blank prints nothing.
- **Per item**: Our ref (our item number) and Your ref (the customer's part number), or the
  quote number when neither is set; the product (title, `describe()` lines, the notes for the
  customer; the lines never name the sheet we order or its number up, which are ours; the first `describe()` line is the title in full, so it is the heading when no
  title is typed and the short title is not printed again); Join; Printed (blank prints the
  description's `colours`: "1 colour", "2 colours: Black, PMS 186 red" once they are named, or
  PLAIN when 0); one row per break with quantity, unit price,
  the delivered price when chosen, the US$ price when ticked (CAD ÷ the quote's own selling
  divisor, "A quote's own exchange rates"), the unit (each, per M or per set) and the
  total; one-time charges as "lot" rows, each with its status ("Plates, dies and tooling"). Per M
  prints the unit price × 1,000; per set is the unit price under another name, and converts as a
  price each. A partition quoted both ways prints a second block of prices.
- **Choices made for the copy**: which quantities go to the customer (the Send ticks beside the
  prices; "The quote page" below), "Show delivered price" (offered when the quote prices freight), a note to the
  customer (top of the copy), attention (blank prints the quote's contact) and special
  instructions. Customers send a PO rather than sign, so the **Approved by** line prints only when
  the settings' `printApprovalLine` is on (off by default); the quote then has a field for the name
  on it (blank leaves a line to sign). Join is Glued, Stitched or Unglued; a quote holding another
  value keeps it.
- **Closing and terms**, last: the quoting settings' `closing` (a line
  inviting questions and the sign-off; blank prints none) and `terms`, with "Prices are valid
  until …" after them (`printValidUntil`, on by default: turn it off when the terms say it). A
  closing line of thanks in a paragraph of its own stays last, the added line is a bullet when the
  terms are, and terms that start with a heading of their own print under that one. Both print as typed (`components/quotes/quote-copy.ts`): each line its own line,
  in one column, never split across a page; a blank line starts a paragraph; a line starting
  with its own number or dash keeps it with the text hung after it. They are edited under Setup
  › Quoting rates › Quote terms, which the copy links to (`#quote-terms`) for staff with
  `setup.edit`.

They are stored on the quote (`Quote.copy`, `QuoteCopy`; `quotes.our_ref`, `your_ref`,
`join_type`, `printed`, `price_unit`, `ship_to_address_id`, `copy_*`), edited in the Quote
tab's "Customer's copy" and Job sections and saved with `saveQuote` (`copy`, a patch). Once sent they are kept as
sent like the rest of the quote; a requote carries them. A copy for another customer
keeps how the box is made and shown (join, printed, price unit, the quantities left off) and drops
the rest (`NOBODYS` in `QuoteRepo.ts`), the notes and the customer requirements, and takes the
default pallet price. A draft given to another customer loses the old one's `yourRef`, attention,
ship-to and own terms, unless the same save says what they are now. When several quotes print together, the note, attention, special
instructions, signer and ship-to come from the first quote that sets each. Several quotes reach
one copy from the quotes list (tick them, **Print together**), the customer record's Quotes tab
(its open quotes start ticked) or a quote's copy (**Add more quotes from this customer**). The
same rules gate all three (`printBlockers`): one customer, none needing approval or an AI check,
at most 20.

The **delivered price** is rl-erp's `unitPriceFreight`: the quoted unit price plus freight per
piece (`values.freightPc`, the box engine's truck freight), rounded as a unit price, computed
by `priceBreaks` and stored per break (`quote_breaks.delivered_unit_price`,
`QuoteBreak.deliveredUnitPrice`). Like every price, it reaches only staff with `prices.view`.
The ship-to address, attention, and the customer's addresses, phone and email are contact
details: the server blanks the quote's ship-to and attention (and phone numbers and emails in
the note and special instructions) for staff without `contacts.view`, and the copy and the
editor leave them out for them (docs/auth.md).

Where RL One differs from rl-erp's form, on purpose: these choices live on the quote rather
than in a separate saved PDF record (so a reprint matches what was sent); the US$ column is a
tick on the print page, as before; each break also prints its total,
in US dollars for an account billed in them (`usdPricesOf`), whose copy says "Prices are in US
dollars" where Setup's terms say Canadian (`termsForUsd`); the signer is per quote
rather than one letterhead setting; and the terms come from the quoting settings.

### Printing an item's prices

Most items brought over from the old system have approved prices and no quote. **Print prices** on the
item page (`/specs/print?items=…`, `components/specs/print-prices.tsx`) prints those prices on the same
paper as a quote: `itemPricesDoc` (`components/specs/pdf/item-prices.ts`) puts the item in the shape
`quote-pdf-data.ts` reads, so there is no second layout. Nothing is saved and there is no RPC of its
own.

- **Which prices.** Those of the version orders use (`orderedVersion`: the latest approved or live),
  whatever version is on screen. A break an approved increase raises later prints today's price, and
  the new one in a block under it, "Prices from" its date. A $0 break is no price and is left out.
- **Currency.** The customer's own, with nothing to choose. A US$ customer's copy has the US$ price an
  order charges (`SpecDetail.usdPrices`: their price list first, then the CAD price ÷ the selling
  divisor) beside the CAD one, which is a dash where the price list sets it.
- **Reference** is the item number with its version; "Item #" stands where "Quote #" does. Valid until
  is today plus Setup's days; the closing and terms are Setup's.
- **Left off**: the item's additional charges (the one-time ones were for its first order), the minimum
  order value, "Prepared by", and every cost and margin, which `itemPricesDoc` never reads.
- **Refused, with the reason** (`itemPricesRefusal`): no approved version or price, archived, an AI
  conversion nobody checked, a house account's stock item, a US$ customer with no selling divisor in
  Setup. On the item page the button is greyed out with the reason under it.
- **Several items** of one customer go in one PDF, a page each, at most 20: ticked on the customer's
  Items tab. The Items list has no ticks for it, as its rows are of many customers.
- **Who**: staff with `prices.view` who may read the quoting settings, as for a quote's copy.

**CRM** (go-live questionnaire S4; docs/departures.md, "Quote follow-ups, win
chance and potential value").

- *Follow-up.* Sending a quote (`sendQuote`, or `setQuoteStatus` to `sent`) raises a CRM task
  linked to it (`crm_tasks.quote_id`): assigned to the member of staff who is the account's rep
  (`accountRepEmail`, Setup › Users and roles), else the quote's author, else the sender, due
  `followUpDays` working days (Mon-Fri) later, of type `followUpTaskType` (quoting settings,
  "Follow-up"; defaults 5 and T1; 0 days raises none), and a second one `secondFollowUpDays`
  working days on (default 10; 0 raises none; must come after the first).
  `crm_tasks.quote_follow_up` says which (1 or 2). Open follow-ups stay with the family: a
  resend or a sent requote moves them to that version and raises no more. Won (on any version,
  including by Convert) completes the family's follow-ups; lost completes the quote's and those of the versions it
  replaced, noting the reason (a newer version's stay). The quote shows its next open follow-up (`Quote.followUp`); the CRM screen links
  the tasks to it. Changing an account's rep offers to give the new rep the account's open quote
  follow-ups and the other open tasks on it the old rep holds (`updateCustomer` with
  `moveFollowUps`). `listMyQuoteFollowUps` lists the signed-in user's that have fallen due, for
  the dashboard's Quote follow-ups panel.
- *What came of it.* Completing a quote's follow-up asks: still open (only the task is done), lost
  with a reason (`completeCrmTask` with `quoteStatus: "lost"`, one transaction), requoted, or won
  (left to be converted, or converted now). The last three complete the task and open the quote at
  its Requote, Won or Convert dialog, because each needs more than the task has.
- *Won, waiting to be converted.* Marking a quote won (`setQuoteStatus`) without converting it
  leaves it waiting: `awaitsConversion` is a won quote with no item that no requote replaced. The
  quotes list's To convert tab and the dashboard's Waiting on you count them
  (`QuoteFilter.awaitingConversion`); converting takes it off, and until then it can go back to
  sent, or draft if it never went out.
- *Samples before an item.* `createSpecSample` takes a `quoteNo` in place of an item
  (`spec_samples.quote_id`). A requote's samples show on every version of the quote. Converting
  gives them the new item and its version; a job for one can be raised from then on.
- *The quotes list.* `pageQuotes` searches, filters, sorts and pages in SQL. The search reads the
  number, customer, title and references, the die a quote names, its notes, and, for staff with
  `contacts.view`, who it is for. A row reads as one
  price, the one at the quote's smallest quantity (`breaksByQuantity`); the rest open under it,
  and a margin under `minMarginPct` at any quantity is flagged on the closed row. The index
  `quote_breaks_quantity_idx` keeps the sorts by that price fast over every quote. The tab counts
  and figures come from `summarizeQuotes`, so they cover quotes not loaded yet; its values stay at
  each quote's largest break total. **Mine** and **Expired** are switches beside the tabs, so they
  combine with any of them (`?mine=true&tab=sent`; an old `?tab=mine` link still works). Mine holds the
  quotes someone wrote and those priced for a quote request they logged. Expired is
  a draft or sent quote past its valid-until day. The customer's rep is a filter (`repCodes`). The
  quotes ticked in the list can be marked lost together, one `setQuoteStatus` each, and the ones
  refused are named.
- *Ready to send.* `listQuotes` with `readyToSend` returns the drafts that can go out now:
  priced, checked if converted by AI, and approved or not needing approval under today's rules
  (the dashboard's Ready to send panel).
- *Win chance.* `rateQuote` sets `winRatingPct` (0, 10, 20, 25, 33, 50, 66, 75, 80, 90, 100 or
  none) on a draft or sent quote without touching its locked prices, and copies it to the open
  follow-up's rating. A requote keeps it. The editor header has the "Win chance" picker; the
  list a Win column.
- *Pipeline and lost reasons.* `summarizeQuotes` (any `QuoteFilter`, no list limit) returns the
  open pipeline (sent quotes not replaced by a requote: count, value at each one's largest
  break total, value × win chance, how many are unrated) and lost quotes counted by reason. The
  quotes page shows the weighted pipeline tile; the Lost tab counts lost quotes by reason and
  filters to one (`QuoteFilter.lostReasonCode`, `?tab=lost&reason=PRICE`).
- *Lost reasons.* Marking a quote lost needs a `lost_reason` code while any is active
  (`InvalidState` otherwise), plus an optional note. Every database starts with Price, Lead
  time, Quality, Lost to competitor, No longer needed and Other; Setup → Codes edits them.
- *Potential value.* A spec's estimated value a year, CAD (`specs.potential_value`,
  `setSpecPotentialValue`), shown on the spec screen, the spec list, the customer's specs and
  summed on the customer record (`Customer.sales.potentialValue`), and on spec CRM tasks.

**Multi-part quotes.** Items quoted together (`quote_sets`, `quote_set_parts`, domain
`QuoteSet.ts`). Each part is an ordinary quote with its own type, prices, approval and item; the
set holds the order (part A first), how many of each go in one set, and which part's price
includes another's.

- The customer is quoted a price for each part or one for the set. A set of *n* is priced where
  every part has a price at *n* times its number in a set; an included part's price is shared over
  the pieces it goes with. A price that is missing is named, never guessed (`setPriceProblem`), and
  the set can't be sent until it is there.
- `sendQuote` and `emailQuote` on any part send every open part, all or none, with one copy and
  one email text. Printing one part prints them all.
- Parts change only while they are all drafts; after that only the set's name does. A lost part
  drops out of the prices and the copy, and what was included in it has its own price again. A
  requote takes its original's place. A part's customer can't change.
- Converting makes an item of each part; a kit's components start from the items the other parts
  became.

**Terms.** Setup's terms are kept by number (`quoting_terms_versions`): saving a new wording adds
a version, saving anything else does not. A draft prints Setup's terms unless it has its own
(`quotes.own_terms`). Sending freezes what it went with (`quotes.sent_terms`: the wording, whether
the valid-until line prints, the closing, the version, and whether it was changed for this quote),
and every reprint uses that. Quotes sent before this kept no terms, so they print Setup's. Only the
terms can be changed on a quote: the closing is Setup's.

**Approval by price.** An approver can answer each quantity (`quote_price_approvals`): approved or
not, with the lowest price it may be sold at. **Needs my approval** lists the oldest first, and
answering one in its quick look opens the next. The panel gives the freight and one-time charges
beside the margins. A quantity not approved comes off
the customer's quote and can't be sent. A typed price
can then change without asking again while it stays at or above its minimum; anything else a
non-approver changes sends the quote back for approval, as before. `takeBackQuoteApproval` puts an
approved quote back to waiting.

**Preferred board suppliers.** Board on Auto starts at the supplier Setup › Board grades prefers
(`board_supplier_rules`, the list board orders use): the customer's rule first, then one for the
sheet's size, then one for the order's MSF, then the grade's. When that supplier's price book can't
make the board, or there is no rule, Auto takes the cheapest as before. The board card says when
another supplier is cheaper, and staff can pick any.

**Starting margins.** `startingMargins` in the quoting settings: a margin for a customer
classification, for one quote type or every type. A new quote for such a customer starts at it in
place of the rate table's; none are set to begin with, and quotes already made keep theirs.

**How the item is ordered.** A quote and an item each keep a minimum quantity, a lead time and how
often the customer orders (domain `ItemOrdering`). The first two print on the customer's copy.
Converting copies them to the item, and order entry shows them and warns under the minimum; it does
not refuse, since staff agree short runs.

**Quote request intake.** A request can hold what the call gave (`quote_requests.intake`, domain
`QuoteIntake`), every field optional. A quote started from it takes the size (the depth is a
partition's height) and the quantities where its type's form has them. Die cut work with a depth
opens as a roll-over tray, or as a mailer when the request's words name one, never as a flat sheet.
All of it goes in the internal notes, and the quote and its approval show what was **asked for**, the
board and print included, beside what is priced (`Quote.asked`); none of it prints for the customer.

**Minimum order value.** `minBreakValue` in the quoting settings ("Minimum order value", 0 for
none) is the least any quantity break is billed: a break whose total, at its rounded unit price,
is under it is priced at the minimum (`applyMinimumPerBreak`, applied after every engine; an item
costed on the engine gets the same price), with a "Minimum order value"
row and a warning naming the breaks it raised. A typed price still wins.

**Minimum order charge.** A Custom quote's own minimum (`minOrderCharge` on its rate card) is a floor
on the finished price: `withOrderMinimum` (`quoting/order-minimum.ts`) runs after the extras, so a
bought-in part counts towards it and is never added on top of it. rl-erp raised the job before its
extras went on. A price from a target $ an hour is left as asked.

**The quote's style on its item** (`conversionStyle.ts`). A style is kept per flute, and an item
takes its flute from its style. The words a quote uses (RSC, HSC, FOL, mailer, Tray, Pad, Partition,
Laminated, a custom quote's own, ...) each mean a style number, with or without its leading zero
(`WORDS`). The row in the quote's flute is used. When RL One has the style only in other flutes,
converting adds it in the quote's own, copied with its components and route from the nearest: the
flute whose letters are the same (OrderlineBOX's D is BC), else one of the same wall, else any. A
style RL One has in no flute is added with typed sizes. A flute with no record is added too. The
dialog shows the style and says when it will be added; staff can change it. It is blank only when
someone picks "None". A one-piece **Tray** is its own style (`TRAY`), never the telescope box (300),
which is a base and a lid. Solid board and hex take a style that names their thickness or none at
all, never "Pad 10pt" for a 40pt pad; the job sheet leaves another thickness off an older item's
style (`styleNameFor`).

**Machines for quoted steps** (`route-machines.ts`, `conversionRoute.ts`). A route step takes the
RL One machine its rate names (`machineCode`). Migration `quoting_machines` filled the blank ones
RL's machines answer for: gluing (GL1), AOPACK (AOL), Jumbo (JSP), guillotine, slitter, laminator,
sheeter, rotary, flatbed and hand fed die cutting, and the partition slotter. A machine picked in
the convert dialog for any other step goes on this item, and on the rate when the rate names none,
so the next quote does not ask (a change to the rates waiting for its day gets it too). A machine
somebody set is never replaced. A Custom quote's step on a box quotes' machine keeps it on that
machine's Boxes rate. "To be decided", hand stripping and hand assembly run on a
different machine from job to job, so those are asked each time (`machineSlotOf` answers null).

**Steps left off the route** (`MissingSteps`, `getMissingRouteSteps`, `addMissingRouteSteps`). An
item whose job notes carry "Not on the route" says so on its page, and so do its jobs, with **Add to
the route**: the steps are worked out again from the item's costing (`spec_costings`, else its
quote), so they go on in quoted order with quoted times, on the item's route in place and on each of
its jobs nobody has started. A job with a booking, receipt, issue, completed step or running timer,
or one closed or cancelled, is left alone. The note loses the steps that went on, and goes when none
is left; a printed job sheet is voided and Production is told. **Already there or not needed**
removes only the note. Doing either twice changes nothing more.

**Convert.** A quote that is not lost (and needs no approval) becomes a spec, and converting it
marks it won: as in rl-erp, the editor has no separate "Won" button (`setQuoteStatus` still
accepts `won` for the API). The spec is called what the quote is titled, with its size when the
title leaves it out (`convertedDescription`), else the engine's words; it takes its style from
`toSpec()`, box and blank sizes, die cut and print flags, the chosen breaks as the
spec's quantity breaks (cost per 1000 and price each, price pinned), one-time charges as spec
charges, the route from `toSpec().route` where a rate row names a machine, and the sheets to
order, layout and scores as internal notes (for the office, never printed). Optionally it raises a sales order for one break with
the existing order service, with the customer's PO from the dialog (editable later on the
order). It is priced and dated by order entry's rules ([sales.md](sales.md)): a quantity the
quote priced takes that break's price (`quotedPriceFor`); one between breaks has no price, and is
refused unless whoever converts chose the break below it (`order.priceBreakSeq`, the dialog's
**Use quoted break of 2,500**), never the larger break's; one under the smallest break is
refused. Whatever stops the conversion is said beside the dialog's button, which stays off until it
is put right, and so is an answer from the server that refuses it. What the quote itself is missing
(a size, a material's price) is said as the dialog opens, with a link to put it right
(`QuoteConversionPreview.missingSize`, `unpriced`). With no required date it is due today plus the
quote's own lead time in working days (`proposedDueDate`'s `workingDays`), else the sales lead time; the dialog warns when there is neither.
The quote keeps the spec and order numbers.

So that the job can be bought for and made (docs/quote-to-invoice-gaps.md 1.1 to 1.6,
2.5), the convert dialog first reads `previewQuoteConversion` and the spec also gets:

- **The board.** A supplier's grade (`supplier_materials`) whose grade text reads as the quote's
  board (`parseStockGrade` / `stockBoardMatches`, as the Stock sheets card), from the price
  book's supplier when it sells it (the book Auto priced from, for a board on Auto; when it doesn't
  sell it, the dialog names the supplier the quote was priced on, `quotedSupplier`); or a stock board part of that grade when the quote cuts the
  job from a stock sheet of that size (pads, partitions). The dialog lists the matches first and
  every other active board after; a quote that priced a board with no match on file cannot be
  converted until one is picked. Where nothing matches (a board typed on the quote, or a book's
  board nobody has entered), the preview carries the quoted `board` and the dialog offers **Add
  it to the board list**, filled in from the quote, to staff with `rates.edit`: `addBoard` with
  `onlyMissing`, which makes the grade and the supplier's price and leaves a price already
  listed alone. The new grade is then picked; the quote's price does not change. Kits need none.
- **The roll grade.** A chipboard partition or a sheeter quote is cut from a roll
  (`SpecDraft.rollGrade`, as the quote names it). It is matched to an active roll grade by code
  (`rollGradeNamed`, `stock/rollGrades.ts`: the same name, else the only one that differs just in
  case, spacing and chip or chipboard), and the item takes a supplier's board grade of that name,
  the roll grade's own supplier first. That is how its jobs count in roll demand, take a roll on
  the job and reach Board to order and board decisions. Where no board grade has the name yet,
  converting adds one from the roll grade's code, weight and supplier. The dialog says so. With no
  such roll grade the item takes the board list's own entry of that name, a supplier's first
  (`isRollStock`). With neither, the dialog warns, the quote still converts, and the job notes name
  the quoted stock ("Board: 40pt chipboard (not on the board list)"). Such an item never takes a
  style of some flute, and its docket prints none.
- **Style, packing, die and print.** The quote's style ("The quote's style on its item" below);
  the joint and closure
  where the quote says (flat work has no joint; glued or stapled boxes are closed that way);
  pallet quantity from box freight; the die's number, new or existing; flexo print in the quote's ink
  colours, with a placeholder (`Colour 2`) for each one the quote leaves unnamed, to be named on
  the spec. The dialog lets the user change each but the colours, which it lists.
- **Steps with no machine.** The dialog asks for the machine of each route step whose rate row
  names none ("Machines for quoted steps" below). One left blank stays off the route: the job
  notes name it ("Not on the route (no RL One machine): …"), so the job sheet tells the floor,
  and the internal notes keep its rates. The sheet leaves out die cutting and stripping once a
  machine on the route does them, though the note is still on the item (`floorNotes`).
- **Notes.** The requirements page and the customer's copy's **Special instructions** become the
  spec's special requirements, which print on the job sheet; the instructions go on the order too,
  for its acknowledgement and BOL. **Count & band** is a job note.
  Money typed in the words of an extra, outside work or a bought-in part is left out of the job
  notes, and again wherever the floor reads them (`shopFloorNotes`): our rates never print there. Everything else the quote worked out goes in the spec's internal notes, never
  printed: where it came from, style, board, print and which inks are custom, the engine's job
  ticket lines, sheets to order, charges still to confirm, and the quote's internal notes. The
  spec holds style, board, print, sheet and scores itself, so the job sheet prints them without
  notes; before, every converted job's docket carried a block of notes repeating them (old
  system: job notes are 4 lines of 30 characters). The spec page links back to the quote
  (`listQuotes` by `specNo`).
- **Delivery.** The address picked in the dialog, else the quote's Ship to, else the customer's
  default address, else their only one; the order raised with it ships there. With several and no
  default the dialog asks, and the server refuses to guess. The dialog shows the customer's credit status and raises
  no order for an account on stop.
- **Bought in.** "Buy it in" makes a bought-in spec (receive to stock, or the supplier ships)
  with no board or route, so its order line raises no job.
- **What it was costed from.** The quote's engine inputs become the item's costing
  (`spec_costings`), at the quantities the item takes, whatever the quote's type. See "Costing a
  spec".
- **Files.** Every file on the quote is copied to the item
  ([attachments.md](attachments.md#a-quotes-files-on-its-item)).
- **Pallets.** The pallet type (Setup › Codes) whose description has the quote's pallet size
  (`palletTypeOfSize`), so Pallets to order counts the item's jobs; the dialog says when none
  has. The pallet quantity is on every quote type: boxes and partitions lay their pallet out, and
  the others have a **Pieces per pallet** field (`withPiecesPerPallet`), which changes no price.
- **Hand holes and the join.** Hand holes on the quote are hand holes on the item, cut right out.
  A Join typed on the quote (Glued, Stitched…) is the item's closure where it is one an item has
  (`closureOfJoin`); anything else is a line in the job notes.
- **The minimum order.** Each break carries the smaller of its own quoted value and the quoting
  settings' minimum for a break (or a custom quote's minimum order charge, when that is more), so
  later order entry warns under it and the quoted quantities themselves never do.
- **Price unit.** A quote that shows its prices per 1,000 makes an item sold by the thousand
  (`THO`), and an order at the price per 1,000.
- **Outside work.** A custom quote's step on a work centre of kind Outside goes on the route as
  outwork, with the outside process and machine named on its Quoting rates row. So does outside work
  under **Extras** ("Outside work and bought-in parts"), wherever `withOutsideSteps` puts it.
- **The item's board.** The preview says whose price each quantity was worked out on and the board
  that goes with it (`pricedBy`), so the board follows the quantity ordered. The dialog always names the supplier
  it will buy from and the one priced. When they differ, or the board is not the one quoted, it says
  so with the board list beside it (`convert-board.ts`). Applying a rebuild to its item goes by the same
  rule, on the quote's first quantity, as converting without an order does. A price book with no supplier on file is named
  as one: it may be the same company under another name.
- **Print and die on a custom quote.** Its **Ink colours** section (`CustomInputs.print`) says how many
  colours and which: they print on the customer's copy and go on the item. The cost stays where
  it was, in operations, extras and tooling. A custom or partition quote can also name the
  die it runs on (`dieRef`), new or existing.
- **Tooling to order.** A die or plates the quote charges for, or leaves to be confirmed, ticks
  **New die needed** or **New print plate needed** on the quote (`chargedTooling`), and the
  dialog's **New die** and **New print plates** for a quote saved before. A die that has its number
  already is ordered all the same when the quote charges for it: the number goes on the item, and
  Tooling to order shows it beside the die (`ToolingNeed.dieNumber`).
- **Board decisions.** With an order, **Send for a board decision** sends its jobs that need
  board, a kit's component jobs too. It starts as the system setting says (Setup › Document
  numbers › Order entry, `getOrderEntrySettings`), as the tick on an order line does.

**What the dialog asks.** The quote has been checked and approved, so the dialog asks for the order's
own details only: quantity, customer PO, required by, and which order. What the quote fills in is one
line, "From the quote", behind **Change**. A question the quote leaves open (a board nothing on file
matches, a pallet type, a kit's components, charges to be confirmed, a step with no machine) is asked
on the form itself.

"Also raise a sales order" (under **Change**) starts ticked for staff who may enter orders. Its **Order** is a new one
or, for several quotes won on one PO, an open order of the same customer (`order.addToOrderNo`): the
item goes on as another line, in that order's currency (at the quote's own US$ divisor), to its
address and on its PO unless another is typed, and the one-time charges are added to the charges the
order has. Converting without
one leaves a pending spec: the quote says it waits for approval and links to it.

**Kits and pieces** (docs/quote-to-invoice-gaps.md 1.4 and 1.5). A spec holds one board and
one blank that Board to order and the job sheet count (a second component's blank is counted too,
on the same board and a sheet of its own size, and a laminated box's inner sleeve has a board of
its own). So:

- **A kitted quote** prices what goes in one kit (`KittingInputs.parts`: items at their own costing,
  bought-in parts at what they cost in stock, parts priced on another quote of the customer's at that
  quote's cost, or a cost typed; `getKitPartCosts`) plus the kitting
  labour. Each quantity takes the part's cost at the number that many kits need. A cost can be typed
  for each quantity; one typed for all of them is warned about, and so is a run smaller than any the
  part is costed at. With nothing in it yet it warns that the price is the labour alone. The convert dialog
  starts from those parts as the kit's components (`components`): existing items, or bought-in parts (parts of kind `other`), each
  with how many go in one kit. The spec becomes a kit of them (`setSpecComponents`), so the order
  raises the kit job and a job (or a buyer's proposal) for each component, and `assembleKits`
  puts the kits into stock ([Kits](departures.md#kits)). An order needs at least one
  component; without an order the kit can be converted bare and its components listed on the
  item page, then approved as usual. A component must already be an item (convert its own quote
  first) or a bought-in part; a part's supplier and buying terms are set on the item afterwards.
  Components are refused on other quote types and on a bought-in conversion.
- **Pieces.** A product of pieces that each need their own blank and sheet becomes a kit of an
  item per piece (`toSpec().kit`): a custom quote with two or more board lines (one item per line
  with a sheet). A partition is never a kit (Trello card 121): it is one item, its pieces
  underneath (see "Partition cutting"). Several of one piece a unit (a custom line at 2 pieces a
  unit) are a kit of that one piece, so its job orders and times them all. Each piece
  item is for the same customer and carries its blank, number out,
  ordered sheet, board, die cut and the steps that cut it, with no depth, so its job prints a
  flat docket and Board to order proposes its board. Its quantity breaks are the kit's times the
  pieces a unit, with no price: it is sold only in the kit. The kit keeps the quote's prices,
  charges, sizes and style, the unit's own steps (a partition's manual assembly; a custom quote's
  unit-basis steps) and no board or blank; its components are the pieces, as many a kit as the
  quote has pieces a unit. A partition's sheeting, guillotine and die-cutting steps go on both
  pieces, its slotter step per piece size on that piece; a custom quote's sheet-basis step that
  names a board line goes on that line's piece, one that counts every line on each. The dialog
  shows each piece with a board picker (`pieceBoards`); a piece whose quoted board matches
  nothing on file is refused until one is picked. Raising the order approves the pieces with
  the kit; converting without one leaves them pending, to approve with the kit (an order takes
  only approved components). A custom line's blank, other than the first line's typed blank, is
  its sheet shared by its number out, and the internal notes say to check it; so is the blank of
  a custom quote made as one item.
- **A laminated box** stays one item with an inner sleeve, and the sleeve gets the board the
  quote priced it on (`innerBoard`, matched like the outer's; the dialog asks when nothing
  matches). The job sheet prints it and Board to order proposes its sheets, one a box. An inner
  of its own size gives the sleeve its own blank and panels (`innerSize`); otherwise the sleeve
  is cut to the outer's, which is a little bigger than the blank it is priced on, and the quote
  form says so. Quoted by its blank size, the item takes the outer's blank and no
  scores, and the sleeve keeps the inner's blank.
- **A custom laminated quote** becomes a kit of an item per kind of layer, each with the blank,
  its board and any machine step; the laminator passes are the kit's own steps. Layers bought and
  cut the same way are one item, several to a unit ("Layers 2 and 3"), so they are one job. The
  finished item is as big as its blank. A layer with no machine arrives cut to size: its job note
  says so (`BOUGHT_TO_SIZE`), so it is not counted as a job with no route.
- **A piece's own notes** (`SpecPieceDraft.floorNotes`, plus what conversion adds) go on its job:
  a step left with no machine is said on the job of the piece it cuts, not on the kit's.

**Job notes a conversion writes** (`route-notes.ts`), all without money: count and band, a step with
no machine, outside work, the board in somebody's own words when none was picked, and what each run
is when a job goes over one machine more than once (`repeatedMachines`: a route line names only its
machine).

**Two piece and FOL top RSC bottom** are sized by formula (`FormulaParts`). Their scores and slots
are worked out from that blank: width panels and flaps carry the flute's allowance as a slotted
box's do, and the depth and closing length panel take what is left, so the parts always add up to
the blank quoted. A two piece box quoted on one sheet has both pieces on its blank, so the item says
one blank a box (`pieces_per_unit`) whatever its style's component count.

**What the customer said yes to.** Marking a quote won keeps their quantity, PO and date as the first
lines of the won event's note (`won-note.ts`); the convert dialog reads them back.

**Doubts** (`quote-doubts.ts`) are said on the quote and in the convert dialog, and stop nothing: the
title says chipboard while every board is corrugated, or a step has no name.

This follows the old system, where a spec has one board and Create Order offers component orders
for a multi-component product; the departure is that RL One makes each piece an item of its own
rather than a second blank on one spec, because a piece's board and sheet are then bought and
made like any job's.

The sheet the job is cut from goes across as data, as rl-erp's `toJob` materials do (CONTRACT-10
rounds 11 and 22):

- **Number out** is deckle × chop: the engine's sheet layout (`toSpec().layout`: rl-erp
  `padLayout`'s columns × rows, e.g. pads "28 up (4 × 7)"). An engine without one (a sheet set
  by hand, two-up slotted, partitions, custom) gets a full grid of blanks on the ordered sheet,
  else the fewest rows that hold them. Pads and die cut may sit turned on the sheet; the spec
  then keeps the blank as it sits (its width is the side across the deckle). A blank with
  corrugator scores never turns.
- **The ordered sheet** (`toSpec().orderedSheet`) is stored on the spec: its size
  (`sheetDeckle16ths` × `sheetChop16ths`) and whether it is a custom size (a custom sheet cut to fit,
  or set by hand) or a stock size. The job sheet, the works order and board to order take the sheet size
  from it before the stock board's size or the blank times the number out.
- **No overs.** The job sheet's sheets needed, and board to order, stay ⌈quantity ÷ number
  out⌉: RL does not normally order extra board, so the quote's overs % (rl-erp adds it to the
  sheets it orders) is not carried to the job.
- **Glue flap.** A slotted box or sleeve's glue tab becomes the spec's glue flap.

The hand-off to the order follows rl-erp's CONTRACT-10 round 22:

- **Plates and dies invoiced.** When Convert raises an order, the quote's one-time charges
  (`results.oneTime`: plates, cutting dies, tooling and freight billed separately) also become
  that order's charges, not recurring, so the despatch that raises the first invoice bills them
  and later invoices do not. A repeat order gets none.
  Converting without an order leaves them on the spec, and order entry fills them in on the spec's
  first order, where staff can change or remove them.
- **Order acknowledgement.** The sales order's "Order acknowledgement"
  (`/orders/<no>/acknowledgement`, `getOrderAcknowledgement`) prints bill-to and ship-to, the
  customer PO (or asks for it), our quote number (the quote that raised the order or priced its
  spec), the ship date (earliest line due date), the customer's terms F.O.B. our plant, each line
  with its price and amount, the charges, the total with taxes extra, and the quoting settings'
  over/under % (`overUnderPct`). Copy text pastes it into an email; Mark sent records when and by
  whom (`markOrderAcknowledgementSent`).

### Typed prices that went stale

A typed price, or one a requote carried over, never changes by itself. So the quote keeps what each
was typed against and says when that has moved (`quoting/typed-prices.ts`). The marks sit in
`price_overrides` beside the price, by the same quantity:

| Key | What it is |
| --- | --- |
| `1000` | the typed price each |
| `worked:1000` | the price the quote worked out when it was typed |
| `for:1000` | the quantity it was typed for, once its row's quantity was typed over |
| `sent:1000` | 1 when a requote carried it over from the prices sent |
| `held:s20000:…` | a sq ft bracket's marks while a size being typed leaves it no quantity |

A price is stale when the worked-out price has moved from `worked:`, whatever moved it (a size, the
board, a rate, a price book), or when it has a `for:`. The editor marks the row and offers
**Recalculate** (the calculated price) and **Keep the price** (good for the quote as it is now).
Nothing recalculates without being asked. The server fills in a missing `worked:` when a quote is
saved, from the last save for a price it already had, so an older quote is covered from its next
save. The marks are not prices: they never clear an approval (`priceSignature`). **Duplicate**
drops typed prices, as rl-erp did, and History names the ones that stayed on the original.

`priceCautions` is the one list of what is odd about the prices: stale ones, a price lower than the
version the customer has, a bigger quantity that costs more each than a smaller one, and a price with no cost behind it, whose margin reads "no
cost" and never 100%. The editor, the send, approval, won and convert dialogs all show it. It warns
and never refuses; what a quote can't be sent without is still the server's to say.

A number box never changes what was typed. Half a box, a margin over 95% or coverage over 100% is
refused beside the box, stays as typed, stops the save, and the quote goes back to what it had when
the box was entered, so the "2" on the way to "2.5" is not left as the quantity. Such text is never in
the draft, so the editor asks the boxes as well (`useUnreadBoxes`): one counts as an unsaved change,
stops everything that saves first (Save, Ctrl+S, Send, Print, Convert) and keeps its tab drawn, out of
sight, while another is open. Only Discard, or leaving the quote after being asked, drops it.

**The old price beside the new one.** A requote knows the prices of the version it was made from
(`EarlierPrices`): the editor's price table and the approver's margins show each quantity's old price
and the change ("was $3.000, 12% less"), at the same quantity or the break that priced it. A lower
price is always a caution, so a requote at today's costs can't drop one unnoticed.

### Prices as saved, and at today's costs

A price book, a rate or a margin can move after a quote is saved, and a customer may already have
its prices. So opening a quote shows the prices **as saved** (`resultAsSaved`), and when today's
costs would give others (`movedPrices`, `quoting/saved-prices.ts`) the editor says so and offers
**Price at today's costs**. Changing anything that prices the quote recalculates it as always; a
save that changes only its notes or header leaves the prices alone.

### Changing a quote's type

A quote made or imported as Custom that is really a tray, a slotted box, a pad or die cut can be
moved to that type while it is a draft (`changeQuoteType`; the editor's **⋯** menu, or several from
the quotes list). It stays the same record, so its number, customer, title, notes, tooling ticks,
files, comments and history stay with it. No migration moves any: a person does, seeing first what
each one loses.

- *Where it goes.* `suggestedMove` reads the quote's own style: Tray, RSC / HSC / FOL, Pad or
  Die-cut. One with a die, or a step on a die cutter, goes to Die cut. A telescopic box or tray (a
  lid and a base, two pieces) and every other style need a person to pick.
- *What goes across* (`moveCustomQuote`). Sizes, quantities, margins, print colours, the first
  board line with its sheet (below) and typed price ($ a sheet becomes the $/MSF it is), a flat die's number
  out, finished size and trim when it goes to Die cut, steps on a machine the type offers, tooling and freight billed apart, and tooling, extras and freight in the price.
- *The sheet.* One that was only the Custom blank's size becomes the new type's own, which works out a
  slightly bigger blank. A stock sheet, or one typed bigger, stays: a stock sheet at the number up it
  gives, a typed one at its own number or fewer when it gives fewer. The dialog says what changed, and
  when the new blank doesn't fit on the sheet.
- *What does not* is named, never dropped silently: a second board line, a step the type has no
  machine for, set-up and speeds typed on the quote, overhead, a waste % of its own, tooling RL
  absorbs. The dialog lists them (`previewQuoteTypeChange`), History keeps them, and staff who don't
  see the workings see only that the type changed.
- *What to check.* Where the quote is silent (no board picked, no machines, no blank) the type's
  usual start stands in and the dialog says so.
- *Prices.* A typed price stays to the cent, and so does its total. If any would move, the quote is
  refused and left as it was. Worked-out prices are worked out again by the new type, shown before
  and after. An approval is cleared as by any other change to what is priced.

`saveQuote` takes the `quoteType` its inputs are for and refuses them when the quote has since been
moved, so an editor left open can't save Custom inputs over a tray's.

Until it is moved, a Custom quote is also found under the type its style names: the type filter of
`listQuotes` and `pageQuotes` matches both (`customStylesOf`).

### Costing a spec

The old system costs every spec from its style formula, board price bands and route
(PCKt001). RL One costs a spec made without a quote the way it costs a quote
(`SpecCostingRpcs`, `SpecCostingRepo`, `quoting/spec-costing.ts`, the spec page's Costing panel):

- **Starting inputs** (`seedSpecCosting`). The style's FEFCO layout picks the box quote type
  (`rsc`/`hsc`/`fol`/`sleeve` slotted with those flaps, `tray`, `wrap`, `pad`, `die_cut`); a
  style with no layout or manual dimensions is costed as Specialty › Manual blank from the keyed
  blank. Inside L × W × D, the glue flap, the number out and ordered sheet, the print colours and
  the die come from the spec; the board from its grade text (`parseStockGrade`: grade, liner,
  flute and wall), priced from its supplier's price book when it has one, else the cheapest; the
  machines from the route steps whose machine a boxes rate row names (one row per machine,
  only rows the quote type runs, and the Jumbo's printing row for a printed item, its plain row
  otherwise; a route-less item gets a note); the columns from the
  spec's quantity breaks. What it cannot read comes back as notes for staff to set.
- **Margin.** The costing starts from the gross profit a new quote of its type starts from,
  by the same code (`boxDefaults`, which both a new box quote and the engine's `normalize`
  use): the boxes rate table's `gpPct` ("Starting gross profit" on Quoting rates).
  `pnpm import:rl-erp` sets it to rl-erp's (see below). The committed default is a made-up
  30%, and the Gross profit field says it is a placeholder while it is still that.
- **The form.** The dialog shows the quote type's own pieces (`QUOTE_TYPE_UI`): the board picker
  with every grade, liner, upgrade and extra the active books offer, print, gluing difficulty,
  extras, die, pallets and stock sheets, with "Quantities and prices" (margins can be typed,
  prices can't) and the cost breakdown, all running the engine in the browser.
- **Applying** (`costSpec`: an editable version, or with `prices.edit` one changed in place since it
  was costed, whose blank and scores stay). The server runs the engine again and
  writes the first column's blank, scores and glue flap (a style with manual dimensions keeps
  its blank and scores; manual scores keeps its scores), and turns each column into a quantity
  break: cost per 1000 = the engine's unit cost × 1000, price each = the engine's rounded unit
  price, except a pinned price, which stays (its markup follows the new cost); a break's minimum
  order value stays. The inputs are kept (`spec_costings`), reopen next time, and travel with a
  new version or a copy.
- **Items from a quote.** A converted item is costed already, as its quote's own type, so **Recost**
  opens what it was quoted from. A partition, laminated, sheeter, kitted or custom item is costed
  only as that type, and it changes the item's costs and prices alone: its blank, board and route
  stay, as one engine sheet does not describe them. A box type's blank and scores are written only
  when the costing changes them. Items converted before this got their costing from their quote
  where the quantities still matched.
- **Recosting many** (`previewSpecRecost`, `applySpecRecost`, Sales › Recost items). After a
  price book, quoting rate or the FX changes, the latest version of every costed spec in scope
  (all, a customer's, those whose route runs on a machine, those made from a stock board) is
  costed again with its saved inputs, as `costSpec` does; the preview shows each break's cost
  and price before and after, and the recost keeps them with who, when and why. Approved,
  live, dead and ordered versions are left alone (docs/departures.md, "Bulk price
  changes and recosts").
- **New specs.** `createSpec` with a style and no blank gets the blank and scores from the same
  engine (`fillNew`), its glue flap from the flute when the style has a glue tab, and the style's
  route rows whose conditions its design meets: join, print colours, component, stock board, die
  cut and hand holes (any kind). Specs record nothing a case-maker condition can test, so a row
  that needs a case maker is left out.

### Rebuild an item from a quote

Items brought over from the old system often have no sheet, a short route or no piece list, so
their dockets come out thin. **Rebuild from quote** on the item page quotes such an item again and
applies the quote to the same item (`ItemRebuildRpcs`, `ItemRebuilds`, general manager's request,
2026-12-30). One item at a time.

- **Starting.** A draft quote is filled in from the version orders use, or the one open on the page
  (`seedItemRebuild`, `quoting/item-rebuild.ts`): customer, contact, title, references, sizes,
  board, print, die, pallet and quantities. The type is what the item was quoted as, else read from
  its style and description. A style is known by its number when Setup gives it no blank layout, as
  the old system's keyed-by-hand ones have none (`layoutOfStyle`: 201 is a slotted box, 901 a pad);
  a "die cut" tick with no die number does not make a pad a die cut. Box types take the item's own machines and a new quote's for the work
  its route leaves out. An old partition usually holds one cell's size: the whole partition is worked
  out from it and the cell count in its description. A Custom quote takes the item's route, a step a machine
  (`customStepsOfItem`), and its style. What the item does not say is not made up:
  it is listed on the quote (`quotes.rebuild_notes`), and a partition with no cells can't be applied.
- **What somebody changed after the item was costed** (sheet, trim, die size, number out, blank, an
  added step) is taken from the item, not the older costing, and listed on the quote
  (`costingAsItemIs`).
- **Its board** (`boardOfItem`, which **Cost it** uses too) has the flute of the item's own board; the
  style's flute stands in only when the board names none, and a style that disagrees is said. A sheet
  size after the grade ("ECT 32 C-48 x 80") is left out of it. A grade that still can't be read is
  named on the quote, which says the board filled in is not the item's.
- **A later version nobody approved** (`ItemRebuildStart.newer`) is shown before starting: the person
  picks which one to rebuild from, or discards it (`discardNewer` marks it dead). Left alone, it is
  named on the quote. Rebuilt from a pending version, the stock asked about is that of the version
  orders use.
- **The quote** knows its item (`quotes.rebuild_spec_version_id`). It keeps the item's customer, can't
  be converted into another item, and is not counted as won business. A requote carries it on.
- **Applying** runs the conversion (`ConvertQuote.convertOnto`) onto the item's next version, so it
  gets the blank, scores, sheet, board, timed steps, packing and pieces a converted quote gives. The
  old version is never changed. The quote's figures replace the item's even where they are blank;
  what a quote never says (references, notes, packing, plate, classification, deliver to) stays
  the item's (`rebuiltDesign`). Files, orders and history are the item's already.
- **Old against new.** `previewItemRebuild` applies it in a transaction that is always rolled back and
  compares the two versions, so the table is what applying gives. What would be lost, each
  dropped machine step included, is named above it. The quote's own screen lists the same changes to
  the box, board, sheet, tools, steps and packing, old → new, before anybody goes to apply it. The
  item can keep its own sheet (with trim, die size and number out), its blank and scores, or a step
  the quote has no place for (`keep`, `keepSteps`); a kept step is on the route but not in the
  quote's cost.
- **Style.** An item quoted as what it is keeps its style, in the flute it is quoted in
  (`keptStyle`). It changes when the quote is of something else or somebody picks another.
- **Prices.** The item keeps its prices, charges and pallet price unless the quote's are picked, and
  then the quote needs its approval like any other. The dialog lists each quantity's price beside what
  the rebuilt item costs (`ItemRebuildPreview.breaks`), and one that sells below cost has to be agreed
  to before **Apply** works. Until somebody submits it for that, or to send
  it, the quote does not say it needs approval (`QuoteSummary.rebuildsItem`). The increases applied since the item was
  priced go with kept prices.
- **The approved prices on the quote.** The quote starts at its calculated prices. Under each one the
  price panel says what the item sells at today at exactly that quantity, and the difference in percent
  (`useApprovedPrices`); **Use the approved prices** types them all in as one change. Both are in
  Canadian dollars, as the quote's prices are, and stop showing once the quote is applied. An increase
  still to start is named with its date, and the button takes today's prices.
- **Stock** is asked about when the version is approved at once (`quotes.approve`) by somebody who may
  move it (`stock.edit`). Left alone, it stays on the old version.
- **Jobs** nobody has started stay on the old version until somebody uses **Switch** on the item page.

### Partition sheet layout

Staff (Trello card 54, December 2026): "The program is choosing to make each piece its own sheet
size. I want everything for the sheet size to work with the correct multiple on each 1 sheet
size for the order. IE - 12 x 10 x 10 - 12 cell partition. 4 rows of 2 large pieces 3 small
pieces = 48 x 54 sheet size for a complete 4 up sheet." A partition quote's **Lay out** is
**Whole partitions on one sheet** (new quotes) or **Each piece on its own sheet** (rl-erp's
layout, which quotes saved before card 54 keep, and their prices, until someone switches them).
Pads are one piece and lay out as before. `types/partition/sets.ts`:

- **Strips.** Every piece is as high as the partition, so the sheet is cut in strips H wide, and
  each strip carries long pieces (L) and short pieces (W) end to end on common cut lines. Strips
  run along the sheet's Length (⌊Width ÷ H⌋ of them) or across its Width; both are tried. A sheet
  carries n partitions when its strips hold n × the long pieces and n × the short pieces a
  partition has. The fewest strips for n come from a small dynamic program over the strip
  patterns; a layout that uses one pattern on every strip (staff's "4 rows of 2 large and 3
  small") wins over a mixed one that needs no fewer strips.
- **Which sheet.** A stock sheet is fixed: the most partitions on it. A custom sheet is cut down
  from the stock sheet size (the largest allowed) to the strips used and the longest strip.
  Chipboard comes off the roll: a roll width wide, up to the longest sheet long, cut down along
  its length. A sheet that is cut down picks the least trim; layouts within 1 percentage point of
  the least trim count as equal, and the one with the most partitions wins, then the least trim,
  then the fewest kinds of strip. The card's example (12 × 10 × 10, 2 long + 3 short pieces 10
  high) is 4 rows of 2 long + 3 short on a 40 × 54 custom sheet, 4 up, no trim; with pieces 12
  high it is the card's 48 × 54.
- **By hand.** **Partitions a sheet** fixes the number up; the layout is then the least trim
  for that many, and a warning says when they don't fit. A number the sheet can't hold is asked about
  before it is kept, and the sheets to order then follow it
  ([surprising-numbers.md](surprising-numbers.md#a-number-a-sheet-the-layout-cant-hold)). **Use the worked-out number** clears it. **Type in
  sheets to order** keeps one sheet line for the whole partitions, with its size and partitions
  a sheet typed.
- **What follows.** One sheet line, "Whole partitions": sheets = ⌈partitions ÷ partitions a
  sheet⌉, with no overs by default. Sq ft per partition = the sheet's area ÷ partitions a sheet ×
  (1 + waste). Corrugated is priced for the sheet laid out, short side as its width, so a small
  sheet pays the book's small-sheet adder (pieces on their own sheets each pay their sheet's
  price). Machines counted by the sheet run 1 ÷ partitions a sheet per partition; the
  stock-or-custom suggestion prices the other sheet the same way. The form draws the sheet.
- **Convert.** A partition laid out this way becomes one item cut from that sheet (number out =
  partitions a sheet), not a kit of pieces (docs/departures.md, "Partition sheet layout"): a
  step counted in pieces runs at pieces an hour ÷ the pieces it makes a partition. The stock
  sheets card still ranks sheets by each piece's number up.

### Partition cutting

Trello card 121 (December 2026): every partition is one item with one price, and its long and
short pieces are tracked underneath. This replaces OrderlineBOX's partition kits. A partition
quote's **Cutting** section picks one of four layouts (`PartitionInputs.cutting`,
`types/partition/dies.ts`):

| Cut | Pieces | What it means |
| --- | --- | --- |
| Slotted | together | Every piece of a partition in strips on one sheet ("Partition sheet layout"), no trim. |
| Slotted | separately | A sheet for each piece (often a stock sheet), no trim. |
| Die cut | together | One die making one or more whole partitions; the sheet is the die plus trim. |
| Die cut | separately | A die for each piece, each with its own number out; the two need not match. |

- **New quotes.** A new partition starts on chipboard, die cut, pieces together, as rl-erp's
  does (chipboard always die cut, round 18). Switching to corrugated makes it slotted, as
  rl-erp's slotter tick does; switching back makes it die cut. Either can be changed after.
- **Trim.** Slotted has none. Die cut has **Trim (both sides together)**, 1" by default
  (Quoting rates, "Die trim, both sides together"; stored as each side, `dieTrim` 0.5), so a 20 × 25 die runs on a 21 × 26 sheet. On a custom
  sheet the die fits within the largest sheet less the trim; on a stock sheet the die fits inside
  the trim; off a chipboard roll the sheet is a roll width wide and the die's length plus trim
  long. **Number out on the die** fixes each piece's die (die cut separately); blank = worked out,
  the most compact grid.
- **Board.** Corrugated takes a stock sheet that fits or a custom sheet up to the stock sheet
  size; chipboard takes the stocked roll width and cut length with the least waste (chipboard is
  never custom board). Chipboard may be slotted: the card's chipboard example has no trim.
- **Spoilage.** Stock sheets add **Stock sheet spoilage** (5%, Quoting rates) to the sheets to
  order; ordered (custom) sheets and roll footage add none. Spoilage is not priced: the price
  carries rl-erp's waste on the layout (10%) as its allowance, as rl-erp does.
- **Price.** Board is the whole sheets the job uses, ⌈partitions × pieces ÷ number up⌉ ×
  sheet area × (1 + waste) × $/MSF (chipboard: the roll footage used, by the pound). "Cost from
  ordered sheets" is not offered. Die cut separately with different pieces needs two dies: the
  second has its own one-time charge (**New die, short pieces**) and the die cutter's set-up
  counts twice. The cutting decides the machines: slotted runs on the slotter, die cut on the
  die cutter.
- **The card's example** (domain test `partition-cutting.test.ts`): 1,000 of a 12 × 10 × 10,
  12 cell (2 long + 3 short pieces) is 250 sheets of 40 × 54 slotted together; 334 sheets of
  25 × 31 and 375 of 21 × 41 die cut separately at 6 and 8 out; chipboard on a 42" roll, 4 up at
  54" long, 250 cuts = 1,125 ft.
- **Convert.** One item, never a kit. Together: the item's blank is the first piece and its
  number out the partitions a sheet. Separately: the long pieces are the item's blank, number out
  and sheet, the short pieces its second component (`blank2_*`, `sheet2_*`), each with how many a
  partition takes (`pieces_per_unit`, `pieces2_per_unit`), so Board to order proposes each
  piece's sheets, and the job sheet and job board show each. The item keeps the pieces and
  sheets (`spec_versions.partition_pieces`), listed on the item page under **Partition pieces**
  and on the job sheet's Partition band with the job's sheets. Route steps run in partitions an
  hour; the slotter and die cutter get a step per piece when the pieces are cut separately.
- **Saved quotes** (no `cutting`) keep their prices and layout until someone requotes them with
  **Quote it slotted or die cut**, which picks the cutting from the machines ticked.

### Finished size and sheet size

Every die cut quote names its sizes the same way (owner, 2026-12-30; `quoting/types/boxes/die-sheet.ts`,
`DieSheet`):

| Size | What it is |
| --- | --- |
| One piece | One finished piece, flat. |
| Number out | Pieces across the sheet's width × along its length, all cut in one stroke. |
| **Finished size** | The size of the die: every piece it cuts, edge to edge, with the rates' gap between pieces. |
| Trim | What the sheet has over the die, **both sides together**. Starts at 1" (Quoting rates › Die cut, `dcTrim`). |
| **Sheet size** | Finished size + trim: what is bought, printed and run. |

- **One table** (`DieSheetFields`) on Die cut, Laminated and Custom laminated die cut after
  laminating, and Custom quotes in the Die-cut style, with the sheet drawn beside it and the trim
  shaded. The trim is filled in and can be typed over, more or less. Typing the sheet size sets the
  trim (`withSheetSize`; a sheet smaller than the die is refused). Typing the finished size is for a
  die whose pieces nest: changing the number out works it out again.
- **Price.** The board is the sheet size, ⌈quantity ÷ number out⌉ sheets; the cutter runs a sheet a
  stroke.
- **From stock**, the sheet is the stock size and its trim is what the die leaves. **Use** takes the
  most pieces that leave the trim asked for, turned if that gives more (`mostOutOnSheet`); less trim
  than was asked for is a warning.
- **Converting** gives the item the piece as its blank, the number out, the die's finished size, its
  trim and the sheet (`SpecDraft.dieSize`, "full" die cut). Board to order, the job sheet and costing
  the item then use that sheet ([sheet-sizes.md](sheet-sizes.md)).
- **Quotes saved before** this have no `dieSheet` and keep their layout, with no trim, and their
  price until someone changes the number out, a size or the trim. rl-erp laid out as many as fit
  with no trim ([departures.md](departures.md)).
- Partitions keep their own layout ("Partition cutting"); their trim is said the same way, both
  sides together.

### Stock sheets

Owner (rl-erp round 21): "Is there an option at quoting to see what our stock material list
is?" … "Just full sheet". The box quote types and corrugated partitions have a **Stock sheets**
card on Board and costing: the full stock sheets with free stock whose
board matches the quote's, each with its size, free stock (and how much more is allocated), the
locations of its free pallets, its part number, its number up per piece and its trim, least
trim first (sheets the pieces don't fit go last, without Use). Laminated has no card: each piece
has its own board, so its stock sheet is chosen in its own section. Chipboard partitions have none: chipboard comes off the roll.

- **Which sheets.** `listStockSheets` (QuoteRpcs, `StockSheetRepo`) returns active board parts
  flagged as stock board (`is_stock_board`) with free stock (open pallets not allocated to a
  job). Board bought for one job (the old system's bespoke job board, imported unflagged) is not
  a full stock sheet and is left out; RL One has no separate offcut record, so a board part
  that is not flagged stock board is how an offcut stays out. Deckle is the sheet width, chop
  its length.
- **Which board matches** (`quoting/stock-sheets.ts`). An RL One grade is free text, so
  `parseStockGrade` reads it: the grade first (`ECT 32`, `ECT32`, `32 ECT` → `ECT32`;
  `200#`, `200 LB` → `200#`), then the words after it, each a flute (`STOCK_FLUTES`; the
  material's flute code wins when it has one; two flutes = double wall) or a liner word
  (`STOCK_LINER_WORDS`: W, WHT, WHITE, KW → white; K, KRAFT → kraft; COATED, CTD → coated;
  none → kraft). Hex is read by its thickness ("Hex board" below). A grade with any other
  word (WRA, wax, a name) is special board and never matches. A sheet matches when grade and liner are equal, and flute (so wall) too
  when both sides name one, as in rl-erp. To accept a new spelling, add the word to those
  tables.
- **Upgrades aren't stocked.** A quote with upgrades or extras still lists the plain sheets,
  with the note "Stock sheets are plain board: this quote has upgrades."
- **Number up and trim** (`stockSheetFit`, `rankStockSheets`). Number up = ⌊W ÷ w⌋ × ⌊L ÷ l⌋;
  slotted boxes, trays, wraps and specialty keep their blank's direction (blank width across
  the sheet width); pads, die cut and partitions may turn, whichever gives more. Trim =
  1 − up × piece area ÷ sheet area, weighted by pieces per unit (partition long and short
  pieces). A die keeps its trim and the gap between pieces clear on the sheet.
- **Use** (`stockSheetOnBox`, `stockSheetOnPartition`). Pads and die cut cut from that sheet
  (`padSheet` = stock, that size), a die at the most out that leaves its trim. Other box styles order that sheet at its number up
  (`orderSheets[0]` = not auto, `stock`, that size, that number up). Partitions lay the pieces
  out on it (`sheet` = stock, that size).
- **Board used** is 100% − trim, shown beside the trim on each sheet.
- **Picking Stock sheet opens the list** (Trello, staff, December 2026: "if stock sheet is
  picked make a pop up showing our stock list with the %board used … the default for this
  section should be custom sheet"). On pads, die cut and corrugated partitions, clicking
  **Stock sheet** under **Cut from** opens the same list as the card, every sheet, in a popup
  (`StockSheetDialog`); **Use** there does what the card's Use does and closes it, and **Type a
  size instead** closes it leaving the typed stock size. **Choose from stock…** beside the stock
  size opens it again. New pad and die cut quotes start on **Custom sheet** (`boxDefaults`), and
  a partition switched to corrugated does too (chipboard's stock mode is the roll); saved quotes
  keep the sheet they were saved with.
- **Slotted boxes, trays, wraps and specialty** pick it under **Sheets**: **Order as** → **A stock
  sheet** opens the same popup (owner, December 2026: only die cut and pads offered stock sheets
  on the quote). While `orderSheets[0].stock` is set the number up is worked out from the blank
  (`applyStyle`), so it follows the sizes, and a blank that doesn't fit is a warning. Without the
  flag (**Another size / number up**, and quotes saved before it) the typed number up stays.
- **Custom quotes** have **Choose from stock…** on each board line priced from the price books
  (`stockSheetOnLine`): the sheet's size, and the outs when the quote has a blank for that line. An
  RSC, HSC, FOL or Tray blank keeps its direction, as on the box type it can move to; a die cut and
  the other styles may turn (`customBlankTurns`).
  Typing a sheet size clears the line's `stock`.
- **The price** of corrugated cut from stock is still the price books', for the sheet's area ÷
  number up. Only hex takes the sheet's cost.
- **Converting** picks the stock board part of that size and grade as the item's board
  (`SpecDraft.stockSheet`), for every type above, else the supplier's grade.
- **Laminated** pieces and **Custom laminated** layers usually order their blank, and can be cut
  from stock (owner, 2026-12-29): **Cut from a stock sheet…** on each one keeps the sheet as its
  `stockSheet` (null = the blank). The piece keeps its direction on the sheet, its board is
  costed on the sheet ÷ number up, and glue still covers the blank only. Converting gives the
  outer, the inner sleeve (`SpecDraft.innerBoard.stockSheet`) or the layer's item that stock
  board, and the job sheet counts the sleeves that fit a stock sheet.

### Hex board

Hex (honeycomb) is quoted from stock sheets: no supplier's price book lists it, so before this a
quote could neither pick it nor see its stock (owner, 2026-12-29). Pads, die cut and each
board line of a custom quote offer **Hex** beside the flutes (`BoardPicker`'s `hex`,
`components/quotes/hex-board.tsx`), when the board list has a hex grade.

- **The board.** A hex grade is read by its thickness in inches: `HEX 0.625 KRAFT` is the key
  `HEX0.625`, flute `HC` (whatever flute the material names), single wall, with the liner words
  of any grade (`hexThickness`, `parseStockGrade`). Screens and the customer's copy say
  `0.625" hex`. The thicknesses to pick are those of the active hex grades (`hexGradesOf`). A
  sheet matches its own thickness and liner only.
- **The price is the sheet's cost.** `listStockSheets` gives each sheet's `unitCost`: the average
  of its free pallets, else the part's sheet cost, as the board decision's stock sheets have it
  (null without a cost on file, and for staff who see neither costs nor the workings). **Use**
  turns it into $/MSF of that sheet and keeps it on the quote as `BoardSpec.custom` with
  `stockPartNo` (`boardFromStockSheet`), so the engines price it as a typed board and a later
  change in the stock's cost does not move the quote. The price reads "stock sheet cost".
  Waste, handling and margin apply as to any board.
- **No cost, or hex not in stock.** The column is unpriced ("hex has no price list: choose the
  stock sheet it is cut from") until a sheet with a cost is chosen or **Your $/MSF** is typed.
  **Type a price instead** drops the sheet's cost. Another thickness drops it too.
- **On the sheet.** Pads and die cut take the sheet as their stock sheet; a custom line takes its
  size, and its number out when the quote has a blank for that line. Hex stacks on the pallet at
  its thickness (`allowanceOf`).
- **Converting** picks the stock board part of that size, as for a corrugated stock sheet, else
  the hex grade on the board list.
- The Board prices panel is not shown: there are no supplier prices to compare.

### Sizes a quote needs

A quote is not sent, won or converted without its size or its material's price, on any type:

- *Its size* (`missingQuoteSize`, `quoting/quote-size.ts`): the box's length, width and depth as its
  style needs them, a partition's three sizes (a pad's two), a sheeter quote's sheet, a laminated
  quote's box, or its blank when quoted by the blank, a custom laminated quote's blank. A custom
  quote needs its inside size only as an RSC, HSC, FOL or tray: anything else can be quoted
  free-form. A kitted quote has none.
- *Its material's price* (`CalcColumn.unpriced`): a board no book sells, chipboard at $0/MSF, roll
  stock with no cost per ton or weight.

### Printing on a partition or sheet

Partitions, sheeter quotes and pads off a roll price no printing, but the job can be printed. **Ink colours** records how
many colours and which (`jobPrint` on the inputs, `withJobPrint`), as a Custom quote's does: they go
on the customer's copy, the item's colours and the job notes, and add nothing to the price. The
printing is priced as an extra and the plates as a one-time charge. On a Custom laminated quote the
printing is the outside layer's, so its item has the colours and the other layers' items are plain.

### Extras

Every quote type has the same **Extras** section in the same place, under its own rows (owner,
2026-12-30: "each type should have all the extras"), and so does costing an item. The editor draws
it (`ExtrasFields`), not the type's form, so a new type has it without doing anything:

- **Handholes** and **Count & band**, ticks priced from the Boxes rates (`extraTicks`,
  `withExtraTick`, `quoting/rate-extras.ts`). Handholes are the rate a piece plus the set-up at the
  Jumbo's wage, at the break's gross profit, and go on the item as cut right out; count & band goes
  on the price as it is.
- **Add an extra**, lines whose cost is typed: outside work, a bought-in part, hot-melt glue, tape, ink, a printed
  label ("Outside work and bought-in parts", below).

Where a tick is kept depends on the type, so that older quotes keep their prices. Slotted boxes,
trays, wraps and specialty boxes price handholes in their own calculation, on the Jumbo's run, so one
of its machines has to be ticked first; pads price their own count & band; a Laminated quote sized by
its inside cuts them in both pieces. Everywhere else the tick is in `rateExtras`, priced by
`withPriceExtras`: a laminated product by the blank is cut once a piece, or a layer. A run on the
Jumbo is not in that price. On a die-cut job the die usually cuts handholes: tick them only when they
are cut after.

A Custom quote saved with hand holes only noted for the item (`handHoles`) shows them ticked, "noted,
not priced"; unticking and ticking again prices them. Its own list of extras, and a Kitted quote's
other costs, show only on a quote that has some, priced as they were.

### Pallets and trucks

Owner (December 2026, as relayed): he wants a total per pallet of items. A 22 × 44 box takes up
less space folded, so the app should work out that about 4 fit per layer on a 40 × 48 pallet,
a bit of overhang being fine; with the pallet total, the total for a truck follows. The box
quote types work out the quantity per pallet and per truck
(`quoting/pallet.ts`, general so other engines can use it; `types/boxes/shipping.ts` for boxes).

- **What ships folded** (`shippedPiece`). A box with a manufacturer's joint ships knocked down:
  slotted boxes (RSC, HSC, FOL, sleeves) and the specialty FOL top RSC bottom, the same rule as
  the spec's glue flap (`hasJoint`). Glued into a tube and folded flat, it is the blank width by
  one length panel plus one width panel, two boards thick. The FOL top RSC bottom has no panels,
  so it folds at (blank length − glue tab) ÷ 2. Pads, trays, wraps, die cut (glued or not) and
  the two-piece and manual specialty blanks ship flat at the blank size, one board thick. The
  board's thickness is the caliper in the flute allowance table (double wall uses its own row).
- **The layer** (`layerPattern`). The most pieces that fit within the pallet plus the overhang
  allowed on each side: a plain grid either way round, and two blocks, one straight and one
  turned in the strip the first leaves, split across or along. Among equal counts the pattern
  with the least overhang wins, then the plain grid. The load is centred on the pallet. A piece
  bigger than the pallet plus the overhang ships one a layer, with a warning. The owner's 22 × 44
  glued box folds to about 22 × 22 and lays 2 × 2: 44 × 44 on the 40 × 48 pallet, 2 in over each
  side of the 40.
- **The pallet** (`palletLoad`). Layers = ⌊max stack ÷ thickness per piece⌋, at least one;
  quantity per pallet = per layer × layers.
- **Bundles** (`wholeBundles`; Trello card 44). Sales: boxes are generally bundled in 15s or
  25s and the pallet quantity is based on the bundle; flat work rounds down to 25s. The pallet
  area has **Bundle qty** with quick picks 15, 25 and None (0, not bundled). Blank takes the
  rates' default for how the piece ships (`bundleQtyFolded`, none to start, so the estimator
  picks 15 or 25 per box; `bundleQtyFlat`, 25). The worked-out quantity per pallet rounds down to
  whole bundles: 487 in 25s is 475 (19 bundles). When not even one bundle fits, it stays as
  worked out. The pallet card shows only the conclusion, "600 per pallet (24 bundles of 25)"
  (Trello card 59: staff want the answer, not the sums); **How** beside it opens the sums
  ("4 per layer (2 × 2 turned) × 153 layers = 612, rounded down to 600 per pallet"). Pallets per quantity, per truck and the
  freight follow from the rounded figure. A quote saved before bundles reads as blank, so a flat
  quote's worked-out quantity rounds to 25s on its next calculation (docs/departures.md, "A
  quote's pallet quantity is whole bundles").
- **The truck** (`truckLoad`). Pallets per truck = the loaded pallets (pallet plus the overhang
  used) on the trailer floor, whichever way round fits more, × pallets stacked high. Pieces per
  truck = pallets per truck × quantity per pallet.
- **The rates** (boxes table, "Small runs, waste and freight"; RL One only, so the importer
  keeps their stored values): pallet 40 × 48 in, 2 in overhang per side, 48 in max stack (pieces
  only, not the pallet), trailer 98 in wide inside (and rl-erp's 636 in long), 1 pallet high.
  These defaults are placeholders for the plant to confirm. A quote can set its own pallet size
  and max stack for one job (Pallet W, Pallet L, Max stack; blank = the rates).
- **A typed quantity wins.** "Qty per pallet" blank (0) means work it out; a number typed there
  is used instead, so a quote that typed one keeps it, bundles or not. The form shows the
  worked-out number while it is blank and offers to go back to it after typing, and warns when a
  typed quantity is not whole bundles.
- **Where it shows.** The result carries the pallet facts (`CalcResult.pallet`: the pattern's
  count and text, not each piece's position, which the card works out again to draw). Each column
  gets its pallets (⌈quantity ÷ per pallet⌉) and truck loads (a fraction under one) in the
  cost breakdown's Shipping rows, with "Per pallet" and "Truck" summary lines, the quantity per
  pallet beside the prices, and the pallet card under the pallet fields (a top view of one layer). None of it is a price, so it shows with no
  truck rate. The customer's copy prints only how many pallets each quantity takes, beside what
  they cost ("The pallet charge" below).
- **Freight.** rl-erp's freight per piece is unchanged (truck ÷ order qty when set, else
  ⌈quantity ÷ pieces per truck⌉ × truck ÷ quantity), with the pieces per truck above.
- **Convert.** The spec's pallet quantity and the internal notes' pallet and freight lines take the
  quantity in use, typed or worked out. A bundle quantity makes the spec bundled in that many
  (`SpecDraft.bundleQty`). A laminated box's pieces work out none: only a typed
  quantity reaches its spec.

Pallets per truck depart from rl-erp on purpose: rl-erp's is ⌊636 ÷ blank width⌋ × 2 (its
jumbo.xlsm D7), which reads the blank as if it were the pallet, so a narrow blank gave more
pallets than a trailer holds. RL One lays real pallets on the trailer floor. A quote with a
typed quantity per pallet keeps its prices, but its freight per piece (and delivered price) can
change on the next save.

### Partitions on a pallet

Staff (Trello card 56): "just like the boxes, however much more complicated. We will almost
always ship as an assembled partition … they will always be bundled in 5, 10, 15, 20, 25 etc., so
that will also determine the collapsed thickness of an assembled partition."
`types/partition/pallet.ts`; the form's **Pallets and freight** has the partition pallet.

- **Collapsed.** An assembled partition folds flat: the short pieces turn on their slots until
  they lie along the long pieces, which slide past each other. It is H wide and max(L + nL·W ÷
  (nL + 1), W + nS·L ÷ (nS + 1)) − min(W ÷ (nL + 1), L ÷ (nS + 1)) long, with nL long and nS
  short pieces: 10 × 16 for the 12 × 10 × 10, 12 cell. It is (nL + nS) × boards per piece ×
  caliper thick (the cell-size caliper: 1/16" chipboard, the flute's for corrugated); boards per
  piece is 1 on Quoting rates, a setting because nobody has measured one. A pad ships flat, W ×
  L, one board thick. Shipped knocked down, a partition gets no worked-out pallet; a typed
  quantity per pallet still counts.
- **Bundles.** Bundle qty is picked from a list: 5, 10, 15, 20 or 25 (December 2026: it is
  nearly always one of those, and typing into the old box snapped each keystroke to a multiple
  of 5). It starts at Quoting rates' **Partitions in a bundle** (15). A quote saved with another
  multiple of 5 keeps it as a choice. A bundle is bundle qty × the collapsed thickness high.
- **The pallet.** Bundles a layer = the box quotes' layer pattern of the bundle's footprint,
  either way round, with the boxes' overhang; layers = ⌊max stack ÷ bundle height⌋, at least one;
  per pallet = bundles a layer × layers × bundle qty. The pallet, overhang, stack height and truck
  are the box quotes' rates; a quote can set its own pallet and max stack. A typed quantity per
  pallet wins.
- **Where it shows.** The conclusion only, as on a box quote (Trello card 59): "1,950 per
  pallet (78 bundles of 25)". **How** beside it, closed, gives the working ("13 bundles of 25 a
  layer × 6 layers on a 40 × 48 pallet = 1,950 per pallet") and the collapsed size. The top view
  of a layer and the pallets each quantity takes show as well. The cost breakdown has a Pallets row, the result carries the pallet facts, so the
  pallet charge and the quote's facts work as on a box quote, and Convert gives the item its
  pallet and bundle quantities.

### Freight from the rate card

Every quote type can take its delivery freight from the zone rate card
([transport.md](transport.md), "The zone rate card"), under **Pallets and freight**
(`zoneFreight`, `quoting/zone-freight.ts`). For each break of Q pieces:

    pallets = Q ÷ pieces per pallet, rounded up
    freight = the zone's rate for that many pallets (at least its minimum) + fuel
    delivered price = unit price + freight ÷ Q

The unit price never changes; the copy prints the delivered price when **Show delivered price** is
ticked. The quote offers the zone its ship-to is in. It keeps the rates it was given, and offers
today's when they differ. Freight typed on the quote (a box quote's truck, a custom quote's freight)
is used instead, with a warning. A repeat order's is worked out on the order.

**Freight beside the prices is part of the quote** (`quoteFreight`, `freight-text.ts`). Whether it is
the zone's or a box quote's truck, the price panel, the approver's panel and quick look, the
customer's copy and the email text all give its total at each quantity ("Freight, not in the prices:
$400.00 at 1,000"). A copy that prints the delivered price has it in there instead. Converting bills
it on the order for the quantity ordered unless `order.chargeFreight` is false; the dialog's box
starts ticked.

### The pallet charge

Sales feedback (December 2026): each pallet is normally charged to the customer on its own, and
the price belongs to the item (a large item always goes on a dearer pallet than the same
customer's small ones). The order confirmation shows an estimate; the invoice bills the final
count. `packages/domain/src/PalletCharge.ts` has the arithmetic.

A price per pallet is CAD, **null for no pallet charge** and 0 for free. Every quote, item and
order line from before it is null, so it says and bills nothing. It is a selling price: seeing it
needs `prices.view`.

- **The standard** (Trello card 57, December 2026). Staff: "the standard pallet charge would be a
  40 x 48 pallet for $12. this should be the standard and always show up on the quote. if there
  is no pallet charge or a bigger pallet charge for a custom pallet we will add this". It is a
  setting, not code: the default of the list.
- **The list.** `settings.palletPrices` names the prices RL uses, each with the pallet it is for
  (`size`, free text such as "40 × 48"), with one marked as the default. It ships as Standard,
  40 × 48 at $12 (the default; `STANDARD_PALLET`), and Oversize with no amount. Migration
  `20270203000000_standard_pallet` gave a stored default with no amount the standard's $12 and
  size; an amount someone typed stays. While the default has no amount, new quotes have no pallet
  charge. No price is kept on the customer.
- **US dollars.** `settings.usdPalletPrice` (blank as shipped) is what a pallet costs on a US$ order
  entered in RL One, instead of the item's price converted ([sales.md](sales.md#orders-in-us-dollars)).
  Quotes don't use it: a US$ quote converts its own pallet price, and its order keeps that.
- **The quote.** `copy.palletPrice` (`quotes.pallet_price`) and `copy.palletSize`
  (`quotes.pallet_size`, blank says nothing), picked beside the margin under the prices: one of
  the list, Free, a custom pallet (its own size and price), or no pallet charge (which clears the
  size). It is per pallet, as before. A new quote of any type starts at the default and its size,
  a copy at the quote's own, and a requote at its item's price now when it became one (else its
  own), with the quote's size. A quote from before the standard keeps the charge it had (most
  have none) until staff change it: nothing reprices it. One read from an old file by AI starts
  with none, as the file never offered it.
  It sits on the quote, not in the engine's inputs: it is never in the unit price, cost, margin or
  total, and changing it sends no approved quote back for approval. **Pallet charge** in the facts
  is whole pallets × price for each quantity, by the pieces per pallet the type works out (boxes,
  partitions) or the ones typed on the quote (laminated, custom laminated, sheeter, kitted, custom;
  `withPiecesPerPallet`). With none it is the price alone.
- **The customer's copy** prints "Pallets (extra)" ("40 × 48 pallets (extra)" with a size), the
  price per pallet, and the pallets and amount for each quantity sent when pieces per pallet is
  known. Free prints "Pallets included".
  No pallet charge prints nothing.
- **The item.** Convert saves it on the version (`spec_versions.pallet_price`) beside the packing.
  `setSpecPalletPrice` (`prices.edit`) changes it in place at any status, as the minimum order
  values are; new versions and copies take it. A requote that says nothing about pallets leaves
  the item's price as it is. A kit has one for the kit; its pieces have none.
- **Applying the default to items** (Trello card 123, December 2026). Staff: "make the standard
  pallet charge for all items $12 each". Items imported from the old system and from old quotes
  have none. **Apply to items**, beside the pallet prices on Setup › Quoting rates, gives existing
  items the saved default's price in one go: **only items with no pallet charge** (the default
  choice) or **all items**, which also replaces free and other prices. The dialog counts the items
  each choice changes first (`countItemPalletCharges`). `applyItemPalletCharge` needs
  `setup.edit` and `prices.edit` (managers and admins) and refuses a price that is no longer the
  default's. It changes every version that is not dead of each item that is not archived, in
  place as `setSpecPalletPrice` does; order lines keep the copy they took and invoices stay as
  billed. The change-history trigger records each version in its item's History under whoever
  applied it. `apps/server/src/quoting/ItemPalletCharges.ts`.
- **The order.** `SalesOrderRepo.insertLine`, which every way of entering a line goes through,
  copies the item's price onto the line (`sales_order_lines.pallet_price`), so a later change to
  the item leaves it alone. Staff with `prices.edit` type
  another while entering the line, or change it on the saved order, in the order's currency
  ([sales.md](sales.md), "Order entry"). Putting the line on
  another item or version at the new item's price takes its price per pallet too. The order's Charges
  panel and the acknowledgement (under each item) show `palletEstimate`: whole pallets of the line's quantity × the
  price, labelled an estimate and left out of the total. It is worked out when shown, so it follows
  an amended quantity. With no quantity per pallet it is the price alone.
- **The invoice** (`DespatchService.palletCharges`). A despatch's invoice gets a "Pallets" charge
  line per order and price, with the pallets as its quantity. A line's pallets are its typed count,
  else the stock pallets it came from, and the BOL counts the same; the consignment's own count,
  typed for the whole BOL or by its pallet breakdown, has the last word, so a pallet two lines share is billed once, at the dearer price (`palletsToBill`). Each part
  shipment or call-off bills its own. Make-only lines and free pallets bill none, and so does a
  drop-ship with no count typed: add it by hand. The line is a charge like any other (tax, the
  charges total, credit notes, the accounting export). Its count can be corrected while the
  invoice is pending (`PendingInvoiceLineChange.quantity`, charges only). Cancelling the despatch
  voids it with the invoice and leaves nothing to undo on the order.

It is never also an order charge: that would bill it twice. An order's own recurring "Pallets"
charge, typed by hand, still bills as typed, so take it off a line that now has a price per pallet.
Customer price increases do not move it.

### Small runs

A box or flat piece priced under `smallSqft` (5,000 sq ft, Boxes rates) takes its board at the first
of these that applies (`smallBoardPrice`), and the row **Small-run board price** on the quote says
which one did:

1. the $/MSF typed on the quote, or a board not listed: its own price, as it is
2. the supplier's own small-order price and per-order set-up charge, at the run's own MSF, when the
   price book has either (a tier that starts at or below the run, or a set-up charge)
3. otherwise the book's price at 5 MSF × `smallPriceX` (1.2)

### When more costs less

The small-run rules and a board price step can make a quantity cost more in total than a larger one.
The sums are right, and nobody should sell the dearer one unknowingly: under such a break the price
panel gives both totals, says which step it is, and offers the smallest larger quantity that
costs less (**Add 1,100**). `cheaperQuantities` (`quoting/cheaper-more.ts`) prices the quote at up to
twice the break, at the break's own gross profit.

### Changing the flute

A flute in another wall keeps the grade when that wall sells it, and takes the wall's usual one
otherwise. The form then says so, with the board's price before and after. Going back to the first wall
gives back the board as it was, upgrades included; if something else was changed in between, only
the grade comes back (`flute-change.ts`).

### Breaks by MSF

Every type that prices corrugated or a kit can be priced by the MSF of board instead of by quantity
(`columns.mode: "sqft"`). The box types, partitions and roll stock sheets do it in their engines;
`withMsfBands` (`quoting/msf-bands.ts`) does it for laminated, custom laminated, custom and kitted,
by the board the job takes most of. A kit buys no board itself, so it asks how many sq ft are in one
kit (`boardSqft`).

A band's quantity is the fewest units whose board reaches it, so the order gets the price the band
is for. A new quote starts at the company's bands, `settings.msfBands` (Setup › Quoting rates, 5, 10,
25, 50 and 100 MSF), after a small-run column. A saved quote keeps the bands it has.

### Plates, dies and tooling

A one-time charge (`CalcResult.oneTime`) is billed once, as its own line, and never in the unit
price. Where a type needs one it has a field: plates where it prints, the die on die cut and die-cut
partitions, the tooling list on a custom quote. Any other job can need one too, so every type takes
a list of more (`BaseInputs.oneTimeCharges`, More › **Tooling**): `QUOTE_ENGINES`
wraps each engine in `withOneTimeCharges` (`quoting/one-time.ts`), which reads the list and adds it
to the engine's own. Left out when empty, so an older quote reads back as it was saved.

Each can be **to be confirmed** (`toConfirm`) when its cost isn't known: the copy prints that in
place of an amount. Converting asks for the amounts (`confirmedCharges`, by the charge's key). One
left blank is not charged, and the item's internal notes say it is still to come.

Each can also say what it is (`status`, `TOOLING_STATUSES`), printed after its name:

| Status | Prints | Charged |
| --- | --- | --- |
| Estimated | estimated | the amount |
| On file | on file | never |
| Already paid | already paid on order 1234 | never |
| Customer supplies it | supplied by you | never |
| Shared cost | your share | the amount, which is the customer's share |
| One-time | nothing more: every one of them prints as one-time | the amount |

**A die nothing was said about** is a warning on every type that cuts on one (`dieNotSaid` in
`one-time.ts`): no cost, no number, not to be confirmed, and no status. The convert dialog repeats it,
because converting would otherwise make the item with no die charge and nobody told.

**A die's number and its cost** are two answers (`CuttingDie`; the staff's request, December 2026: "there
will be times that we need to order a new die but we already have the die number for it"). The
number names the die: it goes on the job and the item. The cost, or to be confirmed, or on file or
the customer's own, says what is billed, whether or not there is a number (`isExistingDie`):

| Number | Cost | Means |
| --- | --- | --- |
| yes | none | a die there already is: no charge, "Uses your existing cutting die" on the copy |
| yes | an amount, or to be confirmed | a new die whose number is known: billed, and ordered at conversion |
| none | an amount, or to be confirmed | a new die, numbered when it is bought |

It is the same on die cut boxes, each break's own process, laminated boxes, partitions and custom
quotes. A quote saved before kept the number as `existingId` and hid any cost under it: it reads as
an existing die with no cost, so it doesn't reprice.

**Billed once.** Requoting or duplicating a quote whose item has been ordered marks its die, plates
and tooling **Already paid** and keeps the order they were paid on (`BaseInputs.toolingPaidOn`,
`settleTooling` in `quoting/paid-tooling.ts`, `paidToolingOf` on the server). A requote may be
started before the version the customer holds is ordered, so it is decided again each time the quote
is opened, saved, submitted, sent or converted, until it has an item (`toolingSettledNow`,
`QuoteRepo.lock`): its charges go, its prices stay, and its History says which order paid. The quotes
counted are kept (`toolingPaidFrom`), so tooling somebody set back to New stays New. A copy is
only checked when it is made: it may be another item with a die of its own. It is the rule Repeat
order goes by: one-time charges come with the first order only. An order pays while it carries the charge and is
not cancelled, or once the charge is invoiced. When it stops, a quote with no item yet bills the
tooling again at the same check, and says so on the quote and in its History ("order 1234 was
cancelled, so billed here", `toolingBilledAgain`). A quote already converted is left alone: the
cancelled order's page names the item whose tooling nobody is billed for and the orders it can be
added to (`SalesOrder.unbilledTooling`, `unbilledToolingOf`). Another customer's copy is charged afresh, and tooling added since is new. Setting the status back to
New charges for one that has to be made again.

A charge can belong to some breaks only (`quantities`), as a die does when each break has its own
process. `oneTimeForQty` is what an order at one break pays: converting bills those and lists the
others in the internal notes.

### Outside work and bought-in parts

A coating another company puts on, or a handle bought in, is a cost in the unit price. Every type
takes a list (`BaseInputs.priceExtras`, under **Extras**): `QUOTE_ENGINES` wraps each engine
in `withPriceExtras` (`quoting/price-extras.ts`). An older Custom quote can have extras in a list of
its own and a Kitted one other costs as well. On a Custom quote the minimum order
charge is on the price with these lines in it ("Minimum order charge"). Each is a cost per piece or per order, with a supplier, a currency, its
shipping (S, per order) and a gross profit of its own when they are typed. For a break of Q pieces,
with g the line's gross profit, or the break's:

    adds to the cost   c = cost (per piece), or cost ÷ Q (per order), + S ÷ Q
    adds to the price  c ÷ (1 − g) with margin, or c at cost

A US$ line is converted at the quote's buying rate (`settings.fxUSDCAD`) first.

A supplier's prices by quantity stay by quantity (`PriceExtra.costs`, smallest first): a break takes
the price of the largest quantity it reaches. The quote warns when a break is under the smallest one
priced, or when a price for the lot is used at another quantity.

**On the job sheet.** What a quote says is done to the product has to be on the job sheet, not only
on the item: hand holes, colours and the die are fields the docket prints on every layout
(`doneFacts`, `spec-facts.ts`), and what the item has no field for is a job note
(`SpecDraft.floorNotes`): count & band and any other extra on the rates, scores typed in words, board
the customer supplies, a partition that ships flat or was quoted in millimetres, a laminated sheet's
two sheets, and a typed step ("ZZ fold and fill") whose machine doesn't say it. Two tests fail when
something is left out: one converts every quote type with every extra
(`quote-conversion.suite.ts`), one prints every docket with everything set
(`docket-says-everything.test.ts`). A new extra or field goes in both.

Outside work is a step of the job, too. `PriceExtra.process` is the outside process (Setup › Codes);
left out, it is read from the label (`outsideProcessOf`: "Litho print" is `PRINT`, freight and duty are
no step, anything unknown is `OTHER`). Converting puts printing and laminating before our own steps,
die cutting before gluing and assembly, and the rest before packing, and keeps what each was priced
at on the item (`spec_versions.outside_work`, `QuotedOutsideWork`), which its purchase order starts
from at the job's quantity (`listOutwork`'s `quoted`) and the job's step is called by: "Other outside
work" on one of our machines says nothing (`OUTSIDE_WORK`, `production/rows.ts`). A quote converted before this has job notes only.

The rows show in the cost breakdown. The customer's copy names a line only when it is ticked
(`printed`: "Includes: …"), never its cost; a Custom quote with no board, only a bought-in part, is
called by that part's name. Converting names them in the
item's job notes, with their costs in the internal notes; a Custom quote's extras and a Kitted
one's other costs are named there too ("Extras: …"). Nothing is bought for them. Left out when
empty, so an older quote reads back as it was saved.

**From a supplier's reply.** "Use these prices" on a supplier quote request puts everything the
supplier priced on a draft quote in one save (`lib/supplier-price.ts`): board on the quote's board,
outside work and bought-in parts here (or over the line of that name in an older quote's own list), and a
die, plates or tooling as a one-time charge. **Roll stock** priced by weight (per ton, tonne, pound
or kilogram) becomes $/MSF from the stock's weight, `$/ton × lb/MSF ÷ 2,000`, ÷ (1 − trim) when a
roll width is typed. It goes on a sheeter quote as $/ton and weight, on pads off a roll the
same way (never with a roll width: those price their own trim), and on a chipboard partition as
the chipboard price at every bracket. A board priced by weight goes on the quote's board the same way. A price for the lot goes on per order, a US$ one at the
quote's buying rate, and a row of the same name is replaced, so using a price twice does not count
it twice (docs/departures.md, "A supplier's whole reply goes on the quote").

### The customer supplies the board

A box type, a partition, or a piece or layer of a laminated quote can be made from the customer's own board
(`boardSupplied`). The board is left out of the cost and the price, no price book is asked, the copy says
"supplied by you" and the item names no board. A partition is priced at its **labour-only price**: the full price
less the material, so labour keeps the margin on the whole job. Its costing always shows that price
beside the full one.

### One product from two sheets

A box too big for one sheet is joined from two (`twoSheets`): slotted and specialty boxes, each
piece of a laminated box and each layer of a custom laminated sheet. The blank is half the product,
each product takes two of them, and there are two joints to glue. Where every layer is two sheets the
product goes through the laminator twice, once a half; where only one is, the two are laid on one
whole sheet in a pass. On the item, the outer's count is `pieces_per_unit` and the sleeve's is
`inner_pieces` (spec versions, 1 to 12): board to order, stock on order and the job sheet count both.

### A process for each break

A die cut quote can name up to three processes for its larger quantities (`dieProcesses`,
`withDieProcesses`): each has the quantity it starts at, its die cutter, stripping, number out, die and
(on die cut) sheet size; the quote's own trim carries over unless a sheet is typed. Smaller quantities run on the quote's own cutter. Every break is the whole
quote priced on its process, so its set-ups and number out are its own. Each die is charged only to
an order at that process's quantities, and the item takes the route of the break ordered. Die cut,
partitions and both laminated types have it.

### Price an hour

Every break shows what it earns an hour (`withHourlyRate`, `quoting/hourly.ts`):

    $ an hour = (price − board and what is bought in) × Q ÷ labour hours

It includes set-up hours. A **Target $ an hour** (`targetHourly`, beside the margin for all breaks)
prices the quote by it instead of by a margin, and the margin follows:

    price = board and what is bought in + target × hours ÷ Q

Extras, pallets charged in the price and a price typed on a break come after it, as they do with a
margin.

### A partition's options

- **Air cells** (`airCells`): narrow empty cells along the box wall, so the product doesn't touch
  it. At the ends they add two short pieces, at the sides two long ones, and the product's cells
  share what is left of the box. The width starts at the Partitions rates' `airCell` (0.5").
- **Both prices** (`bothWays`): the same partition priced assembled and unassembled
  (`CalcResult.otherPrice`). **Prices on the copy** (`copy.prices`) prints both, or only the
  quote's own or only the other, and the send record keeps what was given. Converting asks which
  one the customer took (`otherPrice`), starting on the copy's: the other way sells at its price and
  cost, with its own steps (`otherWayRun`, `soldTheOtherWay`).

### Die cutting a laminated quote

Both laminated types can be die cut after the laminator (`dieCut`,
`quoting/types/lamination-die-cut.ts`): rotary, Jumbo or flatbed, on the Boxes rates' machine at its
double-wall speed, as laminated board is at least two walls thick. The die cuts one laminated piece
to a stroke, or as many as it has out. For Q good pieces, f = pieces made ÷ Q:

    set-up ÷ Q + $/hr ÷ strokes/hr ÷ number out × f + stripping (flatbed) × f, ÷ (1 − margin)

Stripping is by the piece.

**Laminated a sheet at a time** (`dieCut.sheet`, `quoting/types/lamination-die-sheet.ts`). When the
pieces are one flat size (Laminated quoted by the blank size, the inner the outer's size; Custom
laminated), and none is joined from two sheets, every board is bought, printed and laminated at the
die's sheet size ("Finished size and sheet size"). The laminated engine prices the sheet at
⌈Q ÷ number out⌉ sheets and each figure is shared among its pieces. The item keeps the finished piece
as its blank and the sheet size as the inner's, so one inner sheet serves the number out
(`innerNumberOut`): 2,500 pieces 4 out are 625 sheets of each board.

A Laminated quote by its inside size has no flat piece to lay out, and a quote saved before has no
`sheet`: there the number out (`numberOut`) sets only the strokes, and each piece's blank and sheet
stay as typed.

The die is a one-time charge, to be confirmed if need be, and none for a number with no cost.
Converting adds the die-cutting step (and hand stripping) after laminating, and the die's number.

### Gluing a laminated quote

Both laminated types can be glued after the laminator (`gluing`, `quoting/types/lamination-gluing.ts`),
on the Boxes rates' gluing machine. A product joined from two sheets has two joints. For Q good
pieces, f = pieces made ÷ Q:

    set-up ÷ Q + $/hr ÷ pieces/hr × difficulty (1 to 4) × joints × f, ÷ (1 − margin)

Converting adds the gluing step last and gives the item a glued joint.

A new Laminated quote starts with its joint glued, as a slotted box does. One with a glue tab and no
gluing warns that gluing is not in the price; that covers quotes saved before, whose price does not
move. Quoted by the blank or die cut, the shape has no tab the box formulas know of, so nothing is
said.

### Die cut sheets and the machine

A die cut box, partition or laminated quote checks its sheets against the sheet limits on Setup ›
Machines of the machine its cutter's rate row names (`quoting/types/cutter-fit.ts`, the same
`sheetMisfits` the job page uses). A sheet outside them is a warning, never a refusal. A machine with
no limits typed is said to have none, under "Fits the machine".

Every other box checks its blank the same way, either way round, against each machine ticked
(`withBlankFit`). **Machine limits** under the prices says that it fits, which limit it breaks, or
which machines were not checked because Setup has no limits for them. So a box too big for every
machine is never priced in silence.

### One die cutter, one rate

Boxes, partitions and Custom quotes each have a rate row for the same die cutter, as rl-erp did, and
the three can differ. No figure is changed: the costing says which rate it used, where that is
entered, and what the other tables have (`quoting/types/cutter-rates.ts`), and Quoting rates lists the
cutters that differ. Naming the RL One machine on each row, with its rate on Setup › Machines, makes
them one.

### Chipboard rolls

Owner (go-live questionnaire Q11): "we order rolls for stock and can use that stock - we order
in tons but would like to be able to convert to the roll size but whatever is most efficient size
to die cut." Chipboard is bought, invoiced and received by weight and stocked for any job; RL One
converts the weight to the area and length it holds.

- **Roll parts.** A stock part of kind `roll` carries its grade, width (inches) and basis
  weight (lb per MSF, `lb_per_msf`); its stock is held in pounds (unit `LB`), one pallet per
  roll as weighed at goods in. The shared helpers in `packages/domain/src/Roll.ts` turn a
  weight into the other units, and every screen that shows a roll quantity shows them all:
  tons = lb ÷ 2,000; MSF = lb ÷ basis weight (what costing uses); linear feet = MSF × 12,000 ÷
  width in inches (what the floor uses).
- **Roll POs.** Rolls go on a board PO as `per_ton` lines: the quantity is pounds and
  the price is per ton of 2,000 lb, so the value is lb ÷ 2,000 × $/ton and a received roll is
  costed at $/ton ÷ 2,000 per lb. Roll lines take no job: received rolls go to free stock.
  Purchasing's **New roll PO** orders rolls for stock in tons, MSF or linear feet.
- **From a won sheeter quote.** The sheeter engine lists its roll the same way, across the same
  widths, at the quote's own lb/MSF and $/ton; a laminated piece takes two sheets.
- **From a won pad on roll stock.** The same, on the layout it was priced on ("Pads from a roll").
- **From a won partition.** The partition engine lays chipboard across the roll width that
  trims least (`rollWidths`, 36, 42 and 48 in by default) and `SpecDraft.rolls` lists the rolls
  for a column (width, sheets, linear feet, MSF at the roll's full width whatever the sheet is
  trimmed to, and the rates' lb/MSF and $/ton).
  `rollNeeds` (PurchasingRpcs, `RollPurchasing`) re-runs a won quote's engine for one break
  (the ordered break by default) and groups the lines by grade and width, matching each to the
  roll part of that grade and width with its free stock and stock on order. The grade is the
  item's roll grade, else the one the quote's roll stock matches, else as the quote names it.
  `raiseRollPurchaseOrder` turns them into one roll PO: each roll's MSF is converted to pounds
  at its part's basis weight (the rates' when RL One adds the part), at the rates' $/ton unless
  a price is given. The won quote's page and the spec made from it show the rolls with
  **Raise roll PO**. Buying for stock across every job is Roll stock to order
  ([roll-stock.md](roll-stock.md)): a full truck per supplier from each width's minimum, open job
  demand, stock and open roll POs.

### Pads from a roll

A Pads quote is made from board or from **Roll stock** (`rollStock` on its inputs, left out on a pad
cut from board; owner, 2026-12-30). The price is `calcRollPad` (`boxes/roll-pad.ts`), a pad's in
everything but where the material comes from:

- *Layout* (`padRollLayout`): the pad is tried both ways round on each roll width (the partition
  rates' `rollWidths`, up to `maxSheetL` a cut), and the layout that takes least roll a pad wins.
  **Sheeted**, a cut is one row of pads. **Die cut**, it is a sheet the roll's full width, the die
  inside the boxes rates' trim, the most out that fit. The roll width, number out and trim can be typed.
- *Material*: $/ton × lb/MSF ÷ 2,000 × roll width × cut ÷ pads a cut, so the trim is paid for, × the
  boxes rates' waste. No price book is asked and no custom sheet is charged.
- *Making it*: the boxes rates' sheeter (a pad a run, or a sheet when die cut), then the die cutter,
  hand stripping and the die's one-time charge. Small runs take the small-run waste, set-up and
  the lighter handling charge.
- *The stock* is picked from the sheeter rates' list, which fills its price and weight
  (`setupFigures`). It is as thick as the points in its name, else its weight ÷ 2.75 lb per MSF a
  point, for the pallet.
- *A pad that fits no roll* has no price, so it can't be sent until a width is typed.
- *Converted*, the item has the roll grade and no board, the rolls to buy, and the die's sheet.

The partition type's PAD cell and Sheeter & laminating still price pads their own ways; a saved
quote on either keeps its price.

### A sheet as a pad

One chipboard sheet can be quoted on **Sheeter & laminating** or as a pad off a roll, and the two do not
cost it alike. The sheeter type takes the roll stock and a flat charge a sheet, as rl-erp did. The pad
also pays for the roll's trim, the sheeter's set-up and run, and the small-run charges, so it is the
fuller costing, most of all on a short run. Which one the company sells at is the owner's choice. The
sheeter quote says what the pad would be at each quantity where they are more than 1% apart
(`quoting/types/sheeter-as-pad.ts`), at the sheeter quote's own margin, which it names: a new pad quote
starts at another.

### Laminated quotes

**Laminated** (`lamination.ts`) is an outer box and an inner sleeve laminated face to face.
The outer is made to its own typed inside size (estimators type it every time: it is never the
box inside, so there is no tick to follow it; until it is typed the box inside is used). The
inner sleeve has its own inside size and glue tab (`inner.ownSize`, set when staff change any of
its sizes); until then it is the outer's size, so quotes saved before it could have one price as
they did. Each piece is priced, its blank laid out and its sheets counted from its own size, and
the form shows each piece's blank, sheet, number up and sheets in its own section. A won quote
whose inner differs from the outer gives the item the sleeve's own blank and panels
(`SpecDraft.innerSize` → `inner_blank_width_16ths`, `inner_blank_length_16ths`,
`inner_cross_scores_16ths`); otherwise the item's sleeve follows the outer's blank and scores.
**Quote by the blank size** (`sizeBy: "blank"`) is for octagons and other shapes the box formulas
don't lay out: the outer is cut to the typed blank (`blankW` × `blankL`) and the inner to its own
(`inner.blankW` × `inner.blankL`) or the outer's, each priced as a flat piece (`priceFlatPiece`:
a pad one up from a sheet the blank's size) on its own board and machine; style, glue tab and
scores are not worked out, and the item's sleeve keeps the inner's blank.

**Custom laminated** (`custom-lamination.ts`, type `custom_lamination`) is flat sheets, two to
eight layers, all cut to one blank, each on its own board (and optionally a machine; the
outside layer can be printed on the Jumbo). Every join between two layers is a laminator pass
with its own set-up, running time and glue line:

    layers + joins × (set-up ÷ Q + crew $/hr ÷ pcs/hr + blank sq ft ÷ 1000 × glue $/MSF), ÷ (1 − margin)

Both read the laminator figures and margin from the `lamination` rate table.

### Prices with a date to come

`upsertPriceBook` with an `effectiveDate` after today leaves the book as it is and keeps the prices
in `board_price_book_scheduled` until their day, one list per book and date. A supplier increase
applied ahead (`price_increases.book_pending`) and a supplier price change with an
`effectiveDate` (`supplier_price_changes.applied_at` null) wait the same way. `DuePrices.apply`
puts in what is due, oldest date first: from a cron at 01:10 or 00:10 Vancouver time
(`DUE_PRICES_CRON` in `worker.ts`, twice so that either offset is covered) and before
`QuotingSetupRepo` reads the setup, so the first quote of the day never waits for the cron. Each is
put in inside one transaction under a lock, so a second run finds nothing to do.

A rate table (machines, labour, chipboard and rolls, laminator, margins) waits the same way:
`setQuotingRates` with an `effectiveDate` after today keeps only the figures that differ from
today's in `quoting_rates_scheduled` (`RatesSchedule`), so a change saved meanwhile to another
figure stands. `quoting_rates.previous` keeps the table as it was before its last change.

### What a price change does to margins

`priceBookImpact` compares two versions of a book: waiting prices, a supplier increase, or the last
change against the version before it. Every current item with a saved costing and every draft or
sent quote is costed with each, everything else the same (its own exchange rates included), and its
margin is worked out at the price it sells at now. Those that fall, and end under the target
(the approval margin in Quoting rates unless given), are listed worst first, each at its worst
quantity.

`quotingRatesImpact` does the same for a rate table: figures typed on Setup › Quoting rates and not
saved yet, waiting ones, or the last change against the table before it. Only the quote types that
use the table are costed. A few rates are copied onto a quote when it is started (a partition's
chipboard prices, a sheeter quote's roll, the laminator's figures, a kitted quote's labour rate):
those move with the table unless the quoter typed another figure (`atTodaysRates`). The quotes
themselves are not changed.

### Price increases

A **supplier increase** raises a price book by a % (grade prices, $/MSF adders and size adders;
set-up charges only when asked; % surcharges never) and keeps the old book for undo, or records
an increase already in the list. A **customer increase** has a default %, an effective date and
a % per customer (with a reason whenever it differs), is checked for impact (revenue increase vs
board cost increase), then approved: it sets those customers' selling prices (spec
quantity-break prices and customer price bands) to the new prices, keeping what it changed so it
can be undone, and takes effect on its effective date, by the day goods ship (open orders entered
before it are raised from a list: docs/sales.md, "Increases on open orders"). A raised price is rounded as staff and the customer read it: per the item's price unit
(each, per 100, per 1,000) by the unit price rule above, and a lot's total to the cent. A draft
saved over one somebody else has changed since it was opened is refused (`seen`). This is the
old system's "Selling Prices - Global Change" done rl-erp's way. A letter for
each customer, with their prices before and after, prints from the increase, and order lines can
be rolled back to the old price as an exception (docs/departures.md, "Price increases apply by ship date").

The limits the old system's global changes offer are kept. A supplier increase (`PCKs005`) can
raise only some of its book's grades (`gradeIds`; adders, size adders and set-ups then stay) and
round the new grade prices to whole currency units, nearest, up or down (`rounding`); the impact
lists each grade's prices before and after. A customer increase (`PCKm004`) can be limited to
one style, corrugated or non-corrugated products (the style's flag), live or pending specs
(`specStatus`), specs with stock on hand, and specs raised before a date; a customer price list
follows its part's spec, and with any limit a list for a part with no spec is left alone.
Prospects can be covered only when the increase includes them (`includeProspects`). The impact of
a limited increase counts only the sales of the items it raises.

A customer increase can also be **recorded only** (`recordOnly`), for one the prices already
include, such as an increase from before RL One: recording it changes no price and sends no
letter, takes no part in the date order approved increases keep, and undo just makes it a draft
again. It counts wherever increases since a date count: a quote's banner and requote with the
increase, and an item's last order (docs/sales.md, "The last order and the increases since").

## Working on quoting

- Engine tests: `cd packages/domain && npx vitest run test/quoting/`. `fuzz.test.ts` prices
  60 seeded random quotes of every type and checks each holds up (no engine errors, no NaN,
  price ≥ cost, total = unit × qty, unit price never rising with quantity, a valid spec);
  `QUOTE_FUZZ_N=1000` runs a large batch. A failure prints the inputs that broke it. Server tests:
  `apps/server/test/quoting-*.test.ts` (need the database). Browser tests:
  `apps/e2e/tests/{quotes,quotes-workflow,quote-history,quote-customer-copy,quote-layout,item-numbers,quote-stock-sheets,quote-board-prices,quote-custom-board,quote-ink-colours,quotes-list,quote-pallets,quote-pallet-charge,board-prices,quoting-rates,price-increases}.spec.ts`;
  the approval and rates specs change the shared quoting settings and put them back afterwards.
- Changing an engine's maths: compare with rl-erp first. Run its legacy JS in Node (a `vm`
  context with a stub `window`, `ERP.ui` and `ERP.store`) on a handful of inputs, outside the
  repo, and keep committed tests on made-up rates and hand-checked numbers.
- Adding a quote type: an engine in `quoting/types/`, registered in `QUOTE_ENGINES`, a form, its
  margin field and (if it has its own rate table) a rates editor in `components/quotes/types/`, registered in
  `QUOTE_TYPE_UI` and `RATES_EDITORS`, and a mapping in `apps/server/src/import-rl-erp/rates.ts`
  if rl-erp has the table.
- A submitted quote can be taken back by its author, whoever priced it or an approver (`withdrawQuote`).

## Importing from rl-erp

Real price books and rates live only in a database, never in git. `pnpm import:rl-erp` copies
them from a local rl-erp clone into the database (DATABASE_URL, or this checkout's dev
database; another host needs `--confirm-remote <host>`):

```sh
pnpm import:rl-erp -- --from ../rl-erp                    # books, rates and settings
pnpm import:rl-erp -- --from ../rl-erp --only rates --dry-run
pnpm import:rl-erp -- --from ../rl-erp --backup rl-erp-backup.json --supplier BOOK=SUPPCODE
```

| Part | From rl-erp | Into |
| --- | --- | --- |
| `books` | `legacy/data/pricebooks.json` | `board_price_books` (history reason "Imported from rl-erp") |
| `rates` | each quote template's rate table, read by running rl-erp's template JS in a Node `vm` (what `ERP.qt.rates(id)` returns), and the box quotes' starting gross profit (`gp` in boxpad.js `DEFAULTS`, through the template's `defaults()`) | `quoting_rates`: `boxes` (rl-erp `boxpad`, with `gpPct` from that `gp`), `partition`, `sheeter`, `lamination`, `kitting`, `custom` (app settings + work centres) |
| `settings` | benefits, USD buy and sell rates, overhead %, near-break % (not overs: rl-erp's default is its own and RL orders none; the output says so) | `quoting_settings`, merged key by key |

Without `--backup` rates and settings are rl-erp's built-in defaults (the owner's spreadsheet
numbers); with an rl-erp backup export (Settings → Back up) its saved tables, settings and
work centres win, as in rl-erp. Custom work centres come only from a backup. The mapping is in
`apps/server/src/import-rl-erp/rates.ts`: rl-erp fields RL One has no place for (work-centre
ids, partition bobst/assembler rows, rl-erp-only keys) are dropped and listed in the output;
fields only RL One has (machine codes, partition calipers) keep their stored value. The
partition table's `chipRoll` (round 22: lb per MSF, $ per ton, lb per ton) carries across
as is.

**Starting margins.** rl-erp has no single default margin; each quote type keeps its own,
and the import carries each one where that type's new quotes read it:

| Quote type | In rl-erp | In RL One |
| --- | --- | --- |
| Boxes (every style, and spec costing) | `gp` in boxpad.js's quote `DEFAULTS`: code, the same for every style, not changed by a backup | boxes rate table `gpPct` |
| Partitions | partition rates `gpPct` | partition rate table `gpPct` |
| Laminated, kits | lamination / kitting rates `marginPct` | those rate tables' `marginPct` |
| Custom | app settings `defaultMarginPct` | custom rate table `defaultMarginPct` |

rl-erp's role-based approval is not imported. Re-running changes nothing that is already the same;
`--dry-run` reports and rolls back.

`pnpm db:seed` loads only made-up quoting data (two `ZZSEED…` books, a dozen quotes for the ZZ
customers) and never changes rates or settings, so on a database with imported rates its
quotes price with the real rates.
