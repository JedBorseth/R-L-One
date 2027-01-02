# Where RL One departs from the old system

RL One copies what the old system does, not how it does it. The old system has run RL Packaging for
years, but some of its design comes from the limits of an old system: fixed-width fields,
magic values, free text where a link belongs, one record overwritten where a history belongs.
This page lists each place RL One does it differently on purpose, and why, so nobody
"fixes" it back to match the old system.

Each entry says what the old system does, what RL One does, why, and where the change lives.
The last two sections list what we looked at and chose to keep, and what is waiting on a
decision.

When you change RL One away from the old system on purpose, add an entry here in the same pull
request.

## Lot prices

**The old system** marks a lot price (one sum for the whole quantity) with the magic unit value
99999.

**RL One** stores it as the `LOT` unit with `perValue` 0. Phase 1 read that 0 two ways: a sales
order line valued a lot price as a fixed sum, but the invoice raised by its despatch valued it
as quantity x price, so the invoice could be a thousand times the order.

**Now** one SQL function, `priced_value(quantity, price, unit)`, values every priced line:
sales order lines and order totals, invoice lines, and purchase order lines. A lot price is the
line's value whatever the quantity.

An order line's lot price is **billed once, on its first despatch invoice**. When the line ships
in parts (or call-offs), each later invoice lists what shipped at 0, marked "(lot price already
invoiced)". Cancelling the despatch that billed it moves the sum to the line's earliest invoice
still pending; with none pending, the line's next despatch bills it. Once credit notes have taken
back all the goods it billed, the line's next despatch bills it again: those goods replace the
ones returned. A price credit takes no goods back, so on its own it leaves the lot billed.
So the value still to ship on a lot line (order book, dashboard, Outstanding orders report,
order page) is the whole sum until anything ships, then nothing (`OUTSTANDING_VALUE` in
`apps/server/src/shared/LineValue.ts`).

A purchase order line's lot price is **owed once, in full, when the line is complete**, however
many came: 900 or 1,050 of 1,000 ordered at $500 the lot are $500 of received goods, of stock,
and of outwork cost on the job. While the line is open each receipt carries its share of the
quantity ordered; the receipt that completes the line (or closing it short) carries the rest, so
the receipts add up to the lot to the cent and the supplier's bill matches without a variance.
Goods sent back for credit take their share off. Stock booked in before the line was closed
short keeps the cost it came in at (`purchaseValues.ts`, `PurchasingRepo.receiveGoods`,
`outworkSql.ts`).

Why: a value is a business rule, and a rule written twice drifts; and one sum for the lot is
owed once, however many deliveries it takes. Migration `20261213000000_priced_value.sql`;
`DespatchService.create`, `DespatchService.cancel`.

## Account codes

**The old system** accepts any character in an account code; one customer's code starts with
`#`.

**RL One** codes are upper-case letters and digits, so they work in URLs, file names and
document references without escaping.

**Now** the import drops a leading mark (`#ZZ100` becomes `ZZ100`) and reports it. If the
shortened code is another account's, the account is not imported and is reported.

Why: one code format everywhere beats escaping rules in every screen and export.

## Number ranges

**The old system** tells document types apart by number range (bought-in POs 40xxx, sundry
50xxx, board 70xxx; despatch notes and their invoices 500xxx, manual invoices 700xxx, credit
notes 900xxx). Nothing stops one range growing into the next; the first sign is a duplicate
number.

**RL One** numbers every purchase from one series, whatever it buys, carrying on from the
highest number in use (70xxx); the screen and the paperwork say what kind it is. BOLs, invoices,
manual invoices and credit notes each have a series with a ceiling
(`number_sequences.max_value`): `next_number` refuses to go past it with "number sequence X has
used its range", and `setNumberSequence` refuses a value past it.

| Document | First number | Last number |
| --- | --- | --- |
| Job | 10001 | 299999 |
| Sales order (internal) | 300000 | none |
| Purchase | 70000, or after the highest in use | none |
| Invoice | 500000 | 599999 |
| BOL | 600001 | 699999 |
| Manual invoice | 700000 | 899999 |
| Credit note | 900000 | none |

Why: the owner's word (2026-12-15): one purchase number, with its type beside it. A clear error
months ahead beats a collision on the day. Raising a ceiling is a deliberate migration.
Migrations `20261213000100_number_ranges.sql`, `20261228180000_document_number_series.sql`.

## BOLs and invoices are numbered apart

**The old system** gives a despatch note and the invoice it raises one number (500xxx). Its
"Separate Desp/Invoice Nos" parameter is off.

**RL One** numbers them apart: the invoice carries on the 500xxx series and the BOL takes the
next number of its own (600001 on). The ranges never meet, so a number says which document it
is. Each prints the other's number. A despatch brought over from the old system keeps the number
it shares with its invoice.

Why: the owner's word (2026-12-15); and a despatch can raise no invoice (make-only lines) or
have its invoice voided, so one number for both leaves holes in one series or the other.
Migration `20261228180000_document_number_series.sql`; `DespatchService.create`.

## Job numbers

**The old system** numbers the works order of an order's first line with the order number itself
(300052), and later lines order x 100 + line (30005202). Stock jobs take a number from the
sales order series.

**RL One** numbers every job from one running series, 10001 on: an order line's job, a kit
component's and a stock job alike. The job shows its order, PO and item beside it. Jobs brought
over from the old system, and those RL One numbered order x 100 + line before this, keep their
numbers; the series stops at 299999, below all of them.

Why: the owner's word (2026-12-15). A job number is read, said and typed on the floor all day,
and five digits beat eight. Migration `20261228180000_document_number_series.sql`;
`SalesOrderRepo.insertLine`, `WorksOrderRepo.createStock`, `KitJobs`.

## Account codes can change

**The old system** has no way to rename a customer or supplier code once records use it; a
mistyped code stays. Its only answer is `Delete` on Customer Details (`SLPm010`) and Prospect
Details (`PCKm006`), "Delete - Are You Sure?", and keying the account again.

**RL One** renames an account with `renameCustomer` and `renameSupplier`. Every foreign key to
an account code cascades on update, so specs, orders, invoices and everything else follow, and
the records that keep a code as plain text or inside JSON (a past recost and its lines, the
deleted items list, supplier material price history, a board price typed on a quote) take the
new code by trigger. For a customer it is **Change code**, the
pencil beside the code on the customer's record. It needs `setup.edit`, the stricter choice
until the owner says who may change a code. A supplier's code changes through
`renameSupplier` only: no screen makes that call yet. No account is ever deleted: one keyed by mistake
has its code changed, is set inactive, or is merged into the account it duplicates (below). A prospect can also take a new code when it is
converted to a customer.

A test (`customers.test.ts`, "has every foreign key to an account code follow a rename") fails
when a new table names an account without `ON UPDATE CASCADE`.

The old system goes on sending a renamed account under its old code while its records are
still imported. So a rename of an account that an import brought is remembered
(`account_former_codes`, kept by the same trigger: renamed again, the first code leads to the
newest; renamed back, the row goes), and the import reads an old code as the account's code
now (`currentCode` in `apps/server/src/orderline-import/Run.ts`). The account, its contacts and
every spec, order, despatch and invoice that names it land on the renamed account, no second
account is made, and the import's report lists each renamed account in the snapshot under
"Accounts renamed in RL One (imported under their new code)". An account made in RL One that
the old system also has under the same code is remembered from the first import that meets it
(the import leaves such an account as it is but puts the old system's records on it). A code
only RL One ever used is not remembered: the old system never knew the account by it. An
account renamed before this table existed (a prospect converted under a new code), or an
account in both systems renamed before any import met it, is not in it and comes back under
its old code. A prospect that RL One made a customer stays a customer when the old system
still sends it as a prospect.

Why: codes are keyed by people and people make mistakes; customers merge and rebrand.
Migrations `20261213000700_rename_account_codes.sql` and
`20270209090000_account_codes_follow_everywhere.sql`.

## Duplicate customers are merged

**The old system** can't join two accounts for one customer. Staff stop using one, and its orders,
prices and invoices stay split between the two.

**RL One** merges them: **Merge into…** on the duplicate's record picks the account that stays,
shows what would move, and moves it in one transaction. It needs `setup.edit` (Manager, Admin),
like a change of code, and can't be undone.

- Orders, quotes, quote requests, items, BOLs, invoices, complaints, prices, contacts, addresses, CRM records,
  files, comments, watchers and status links go to the survivor. The numbers on documents don't change, and a
  document already printed isn't redrawn.
- The survivor's own details stand: name, address, terms, credit limit and status, notes. The
  duplicate's address becomes one more delivery address when it is a different place, and an order,
  order line or BOL that went there still says so.
- Where both price the same item, the survivor's price stands and the duplicate's stays behind on
  it. A credit pass not yet used is cancelled: it was given to the other account.
- The duplicate is not deleted (no account is). It stays on file inactive, off the lists, naming
  the survivor (`customers.merged_into_code`), and keeps the history of its own details; its
  page links to the survivor. An import that still sends its code lands on the survivor.
- Refused, with the reason: different currencies (their prices and balances can't be added up), a
  customer into a prospect, an account on stop into one that isn't (its orders would be let go),
  the house account, and an account already merged.

Why: the same customer gets keyed twice, and half its orders are then missing wherever someone
looks. Migration `20270211014032_customer_merge_and_notices.sql`; `CustomerMerge.ts`. A test
(`customer-merge.test.ts`, "deals with every table that names a customer") fails when a new table
names a customer and the merge doesn't say what happens to it.

## An item is edited in place

(Until 2026-12-30 this section was "Spec versions are frozen": an approved or ordered version
could not be changed.)

**The old system** lets staff save over a spec version that a customer approved or that orders
were made to. The change reaches everything that reads the spec, so an old order can point at a
design it was never made to, and a finished job's sheet reprints with the new one.

**RL One** lets staff with `prices.edit` change every field of a version's design in place, at any
status except archived (`updateSpecVersion`), and keeps the past as it was. Decided 2026-12-30:
the order desk asked for it and the owner passed the request on to be built. Staff with only
`estimating.edit` still change the latest version while it is pending or unapproved and has never
been ordered (`SpecRepo.findEditable`), so nobody changes an approval they could not give.

- **Packing, pallet, bundles, references, contact, deliver to, classification and notes** are a
  plain edit.
- **What is made** (size, style, board, joint, closure, glue flap, blank, scores, sheet, die,
  print, hand holes, sleeve, partition pieces, bought in) and the **price unit** ask for a reason
  once the version has been ordered or made. The window says what the change reaches and offers
  **Save as a new version** with the same change on it (`raiseSpecVersion`'s `design`). The reason
  goes in the item's history, beside each field's old and new value.
- **Jobs nobody has started** follow the item. A printed job sheet is void when something printed
  on it changed, Production is told, and board already on order for the job is pointed out. CAD
  ready is taken off when the drawing would change.
- **Started, finished and cancelled jobs** keep the design they were made to: the version's row as
  it was is kept on the job (`works_orders.kept_design`) and every reader of a job's design goes
  through `job_design()`. A job whose bookings are all taken back is to start again, so it follows
  the next change.
- **Papers already sent** keep the words they were sent with: a despatch line, an issued invoice's
  line and a closed order line keep the customer reference, description and pallet quantity
  (`kept_item`). An open order's acknowledgement prints the item as it is now, so the order asks
  for it to be sent again. Orders and invoices have always kept their own price and price unit.
- **The costing and the route** are not worked out again by themselves. A change to what they were
  worked out from says so on the item ("The size changed since the costing and prices were worked
  out") until someone costs it, changes the route or presses **Still right** (`markSpecChecked`).
  Recosting an approved item puts new prices on its breaks and leaves its blank and scores. An
  approved item's route is open to change while it says so, or at any time to staff with
  `production.edit`: the route says how the plant makes the item, not what the customer signed
  for, and an item brought over with none gives every repeat a job nobody can plan. A change on
  an ordered item is kept in its history; a job already raised keeps its own steps
  (`setSpecRoute`, `setJobSteps`).
- Opening an ordered item to change its packing never moves its blank: the window works the blank,
  scores and sheet out again only once something they come from is changed there.

Which field belongs to which rule is one table, `packages/domain/src/SpecChange.ts`; a test fails
when a design field is in none. `apps/server/src/specs/itemChanges.ts` carries a change to jobs and
papers; migration `20270212225017_item_edits_in_place.sql`.

Why keep versions at all: a version is what the customer signed off. A change the customer will
sign for again, or one that should not touch orders in hand, still goes on a new version, and an
ordered version still cannot go back to pending or unapproved. An approved version with no orders
can go back to unapproved to be reworked.

An open order stays on the version it was ordered on, and so do its job and job sheet. When the
correction was made as a new version, staff move the line to the corrected version, or to another of the customer's approved
items, with **Change item or version** (`changeOrderLineItem`). The line keeps its quantity,
price and dates. Its job moves with it only while nothing has been booked, issued or received on
it: its sheet then prints the new design and is marked unprinted, its steps stay as planned when
the new route has the same machines (otherwise they are replaced and planned again), and board
on order for a different sheet is pointed out. A started or complete job, a part-shipped,
bought-in or kit line is refused with what to do instead: cancel the line and add the new item.
Cancelling a line whose job has started completes the job as it stands rather than refusing, and
staff say whether the stock it made goes to waste or to stock (`cancelOrderLine`'s `madeStock`).
`SalesOrderRepo.changeItem`, `JobFactory.moveToPart`, `settleMadeStock`.

A line on an older version than its item's latest approved or live one is pointed out with
**Switch to latest version** on the order, the job and the new version's item page (with
**Switch all that can**; `listOutdatedOrderLines`), so a correction is one button rather than a
search (Trello card 60). The dialog shows first what the switch would do, worked out by running
it and rolling it back (`previewOrderLineItemChange`). When the job moves after its sheet was
printed, that copy is recorded as void (`works_orders.job_sheet_void_note`): the job page and
the floor tablets warn until the sheet is printed again, and the new sheet's footer says which
copy it replaces. The line keeps its price unless staff choose the new version's (its break,
else the customer's price list, and its price per pallet); with `prices.edit` it takes it, without it the line keeps its
price and the new one awaits approval by someone with `prices.edit`
(`order_line_price_changes`, `decideOrderLinePriceChange`), recorded as an amendment and in
History. Approving a sample does not lock a line to its version, as the card asked: RL One
keeps sample approval per version of the item, not per order line or job, so the switch warns
when the old version had an approved sample and the new one has none, and leaves the call to
staff.

Prices change in place in the same way, without a reason. Staff with `prices.edit`
change a version's quantity breaks, charges, minimum order values and price per pallet in place
at any status (`setSpecQtyBreaks`, `setSpecCharges`, `setSpecMinOrderValues`,
`setSpecPalletPrice`), as the old system lets them; the owner asked for this on 2026-12-29.
Staff with only `estimating.edit` change prices while the design can still change, so an
approved price is not changed by someone who could not set it. Orders already entered keep their
prices, the customer's price list is not touched, a version on sale keeps at least one break
with a price on each, and History records each old and new price. A customer price increase
(below) also changes the quantity-break prices of approved and live versions in place, as the
old system's Selling Prices - Global Change does when "Raise Spec Version" is off: every old and
new price is recorded with the increase, and the increase can be undone.
Raising a version per spec on every price change would bury the real design changes, and the
owner wants the spec's prices to follow the increase ("specs should be recosted after a price
increase", go-live questionnaire Q5, 2026-12-14). `PriceIncreaseRepo`.

Stock of the old version. The old system's save screen (`PCKt001f`) has a **Transfer Stock** tick
beside "Raise To Next Version": the new version is in use the moment it is saved, and the tick
moves the old version's free stock to it. In RL One a raised version is pending, to be changed
and then approved, so the offer is made when it is approved (`setSpecStatus`'s `transferStock`:
**Move the … in stock** on the Approve dialog) and stays open afterwards (**Move here** on the
item's Stock panel, `moveSpecVersionStock`). Stock goes only to an approved or live version:
taking stock gives the version its stock part, and a version with one counts as used and can no
longer be reopened, which is right for a version that holds goods and wrong for one still being
drawn. As in the old system only free stock moves, pallet by pallet, and the stock audit says
"TO" and "FROM" the other part. Whoever keeps the item (`estimating.edit`, as in the old system,
where saving the spec moves it) or keeps stock (`stock.edit`) may move it.
`specs/versionStock.ts`.

## Spec clean-up

**The old system** moves a spec to another customer with Amend Specification Customer
(`PCKs022`, "Change Customer On Spec?"), a special routine that changes the spec's customer
and nothing else. Archive Specifications (`PCKs020`) moves every Pending spec entered or last
amended before a date to a separate archive file, with everyone out of the system and a
backup taken first. Neither leaves a record of what it did.

**RL One**:

- *Copy* (`cloneSpec`) makes a new pending spec from a version, for the same customer or
  another: the design, route, quantity breaks and charges. Customer prices, parts, orders and
  stock stay with the original. For another customer, whatever is the first customer's is left
  behind (`SpecRepo.leaveCustomerBehind`): their references, address, contact, print plate,
  special requirements, notes, fixed prices and minimums, the pallet they fixed and what it
  costs, and tooling their order paid for. What the box is and how it is made is kept.
- *Move* (`moveSpec`) refuses a spec that has an open order line, an open works order, an
  open purchase order line or stock on any version, rather than moving them with it. When it
  goes ahead, every version moves; its parts move with it, so repeat orders and stock are the
  new customer's; the old customer's price lists for those parts stop being live (kept for
  history) and the new customer's first order starts its own; the delivery address and
  contact are cleared; completed orders and invoices stay with the old customer.
- *Archive by date* (`previewSpecArchive`, `archiveOldSpecs`) takes specs of any status
  created before the date and not ordered since, optionally for one customer, never one with
  open orders, jobs, purchases or stock. It previews the list first and archives only what
  still qualifies. Archived specs stay in place (the Archived tab) and each can be restored.
  Archiving one spec (`archiveSpec`) follows the same rule.
- Each copy, move, archive and restore is written to the spec's history (`spec_events`,
  `listSpecEvents`), with who did it and the reason given.

Why: moving a spec that has open orders or stock would leave orders, jobs or pallets pointing
at a customer the spec no longer belongs to, so refusing is the safer choice; staff finish,
cancel or transfer them first. Status alone does not say a spec is dead (a live spec can go
unordered for years), so the owner asked for "not ordered since". A flag in place needs no
downtime or backup and is undone with one click. Migration `20261218200000_spec_events.sql`;
`SpecRepo.move`, `SpecRepo.archiveOld`.

## Quotes are worksheets

**The old system** has no quote record. A quotation is a spec version with approved prices,
printed from Quotations (`PCKp004`); a quote the customer turns down stays behind as a spec.

**RL One** keeps a quote as its own record: the quote type (slotted, pad, die cut, partition,
laminated, kitting, custom, ...), the costing inputs, the priced quantity breaks with any
manual prices, notes, sent/won/lost with a reason, and an approval step. The costing engine
for each type runs in the browser as staff type and again on the server when the quote is
saved. Only a won quote becomes a spec (and, if asked, a sales order) through `convertQuote`.
Each quantity is priced by a margin or by a price, whichever is typed, and a tick says whether it
goes to the customer; the others stay on the quote for whoever approves or converts it.

Why: estimators price many boxes that are never ordered, and the costing that produced a
price must stay readable afterwards. This is how the owner's earlier quoting app, rl-erp,
works. `packages/domain/src/quoting/`, `QuoteRepo`, `ConvertQuote`; design in
[quoting.md](quoting.md).

## Item numbers

**The old system** numbers specs from one series for every customer (200247), a version as
`200247.001`, and a quotation by its spec. It has no field for RL Packaging's own item number,
so staff typed that into the customer reference ("12-3456 - ZZP238").

**RL One** numbers an item with the customer's letters and that customer's own count from 1000:
CPP1000, CPP1001, and AWP1000 for the next customer. The first version is the bare number and
each later one adds a decimal: CPP1000.1 is the second version, CPP1000.2 the third. A finished
part carries its version's number.

- **Quotes** take the number their item will have. Quote CPP1001 becomes item CPP1001 when it is
  won; a lost quote leaves a gap. A requote is the next decimal (CPP1001.1), and the item it wins
  starts at that version. A quote with no customer is XXX and its key until one is picked.
- **Letters** are two to five, one customer's alone, and editable in the customer editor. They
  start as the letters of the account code (CPP001 gives CPP), else some suggested from the name.
  New letters apply to draft quotes and everything numbered after; items and sent quotes keep
  theirs, as does an item moved to another customer.
- **Items brought from the old system** keep the number staff gave them (CPP252B), read from their
  references on import; one with no clear number gets the customer's next new one, and the import
  lists it ([old-system-import.md](old-system-import.md)). The old-system number stays
  searchable and shows on the item's page.
- Quotes numbered before this (CPP0001, 10001) keep the number the customer was sent.
- **Renumbering** (`renumberSpec`, **Renumber** on the item page, `setup.edit` like changing an
  account code): an item takes a new number, every version with it, for when a customer's letters
  change and its items should match. A trigger on `specs.item_no` carries it to everything that
  keeps the number as text (finished parts, quotes, recost lines, comments, watches,
  notifications); orders, jobs, stock, purchase orders, despatches and invoices name the part by
  id. The old number is kept in `spec_former_item_nos`: search finds the item by it ("was
  CPP1000"), an old link opens it, no other item is given it, and the item's history records the
  change. Changing a customer's letters alone leaves its items as they are and its count goes on
  (CPP1000 and CPP1001, then the letters change to ABC: the next is ABC1002). An imported item
  keeps a new number through later imports. Migration `20270209171135_renumber_items.sql`.

Why: the owner's word (2026-12-15). These are the numbers staff, customers and the floor already
say, and one number follows a job of work from quote to repeat order. `specs.item_no`,
`customers.item_prefix` and `next_item_no`, `quotes.item_no` and `item_version`, the SQL function
`item_number`; `ItemNumbers` (`apps/server/src/shared/`), `packages/domain/src/ItemNumber.ts`;
migration `20261229010000_item_numbers.sql`. Code, RPCs and URLs still call the number `specNo`.

## The customer's PO comes first

**The old system** leads with its own order number (300052/1) on every screen and document; the
customer's purchase order number is one more field.

**RL One** shows the customer's PO first wherever an order is named, with RL Packaging's own
number small beside it: "PO 4521 300052/1". This covers the order book, jobs, planning, buying,
shipping and invoices, and the job sheet, pallet label, BOL, invoice, acknowledgement and order
status page. An order with no PO shows the internal number alone. One PO can cover several jobs
of one item or several items, so a line's own PO, when it has one, wins over its order's.

Why: the owner's word (2026-12-15). The PO is the number the customer quotes and the office
says; the internal number stays for links and for orders that arrive with no PO.
`OrderRef` (`apps/web/src/components/links.tsx`), `apps/web/src/lib/order-ref.ts`; `customerPo`
on the job, planning, buying and summary records.

## Item, job, BOL

**The old system** says specification, works order and despatch note.

**RL One** says item, job and BOL on screens and paper, the words the plant uses. A spec number
is always the item number. Code, RPCs, tables and URLs keep `spec`, `worksOrder` and
`despatch`, and these docs use both. Despatch itself became ship and shipment: see
[Ship, not despatch](#ship-not-despatch). The Estimating area is called Quoting (the role, the dashboard, the help); its ids, permissions and
folders keep `estimating`.

Why: the owner's word (2026-12-15): "I want it to always be item number".

## Ship, not despatch

**The old system** uses the British word everywhere: Despatch Order, Despatch History, despatch
notes, a despatch date.

**RL One** says what the plant's staff say, one fixed word for each sense:

| Sense | RL One says |
| --- | --- |
| The sidebar group | **Delivery and invoicing** |
| The screen where lines are picked to go | **Shipping** |
| The act | **ship**, **shipping**, **shipped** ("Ship and invoice", "Ship date", "Shipped this week", "Ship a trip's drops") |
| What the act creates (the record) | a **shipment** ("Create shipment…", "Cancel shipment", "One shipment" on a credit override, "Every shipment" for a charge) |
| The document | the **BOL** ("Draft BOL", "BOLs", "BOL 600123") |
| The line-by-line history | **shipped lines** (BOLs, By shipped line) |
| The permission | "View shipments", "Ship and cancel shipments" |

"Delivery" keeps its own meanings (trips, the delivery schedule, delivery requirements and
addresses), so no second screen is called Deliveries. Screens, buttons, messages built on the
server, permission names, printed documents, the help pages and the Claude connector's
descriptions all follow the table. The stock movements of a shipment read "BOL 600123" and
"Cancel BOL 600123"; migration `20270128000000_ship_not_despatch.sql` rewrote the ones already
stored.

Kept on purpose: code names (`despatchNo`, `DespatchService`, the `despatch_notes` table),
permission keys (`despatch.view`), RPC and connector tool names (`getDespatch`; renaming them
breaks saved connectors), URLs (`/despatch`, `/despatches`) and applied migrations. The word
stays a hidden search keyword on the sidebar and command menu entries, and the help glossary
says "the old system called this despatch", so someone who types it still lands on the right
screen. `apps/web/test/wording.test.ts` fails when a label, message, connector description or
help page brings the word back.

Why: a change request from staff (Trello, Despatch & Delivery): "Our staff say delivery or ship."

## Items by size look within 1 inch, not 3

**The old system** finds specs within a whole number of inches of a length, width and depth, 3
unless changed (`PCKe027`, parameter `searchdimtol`).

**RL One** allows 1 inch on each side when the tolerance is left blank, and any tolerance to
the sixteenth when it isn't; 0 finds exact sizes only. The closest still comes first.

Why: office feedback. On a small box 3 inches takes in half the catalogue, while 1 still finds
the near match worth reusing (8 × 6.75 × 3 for 8 × 6 × 3).

In the old system a quote is a spec, so its one list holds both. RL One's search lists items,
then the quotes not yet made into items (`searchQuotesBySize`): draft, sent, won and lost, a
requoted quote once as its newest version. A quote made into an item leaves the second list
and is found as the item. Each quote keeps the size its engine describes
(`quotes.length_16ths`, `width_16ths`, `depth_16ths`, migration
`20270208103700_quote_sizes.sql`).

## Board prices are supplier price books

**The old system** holds one price record per supplier and material (grade and flute), each with
ten square-foot quantity breaks priced per MSF. Adjust Material Prices (`PCKm011`) edits them
one supplier at a time and keeps no history.

**RL One** costs quotes from one price book per supplier list, laid out the way corrugators
publish prices: a grid of grade by quantity tier, plus adders (coatings, colours), surcharges,
size adders and set-up charges, in CAD or USD. Every save keeps the previous book with a
reason, and an old book can be restored. The board grades and supplier prices used for
purchasing (`PCKm001`) are unchanged.

Why: a supplier's list change becomes one book edit instead of hundreds of records, and the
history shows what a quote was costed against. `quoting/board.ts`, `PriceBookRepo`.

A book prices a grade by wall, not by flute: its single-wall price holds for B, C, E or any
single-wall flute, and its double-wall price for any double-wall flute, as the mills price
them (staff, Trello cards 42 and 46). A mill that charges more for a flute carries it as a
**Flute upcharge** adder (or a % surcharge) limited to that flute. The quote's board picker has
no "Any" flute: every board names one, C single wall and BC double wall unless picked.

Upgrades the mill prices per liner (a heavier kraft, say) are picked for one liner or for both, and
the item made from the quote carries the combination that gives, so the board order says which
liners. In the old system each make-up is a material of its own with its own price. Why: staff quote both sides upgraded (December 2026).
[quoting.md](quoting.md#board), "Liner upgrades".

## A quote can use a board that isn't on file

**The old system** quotes only from its board list: an unusual board means leaving the quote to
create its material and flute (`PCKm001`), then a supplier price, before it can be picked.

**RL One** takes the board on the quote itself: ECT, wall, flute, liner, supplier, price per MSF
and how long the price holds. It stays on that quote unless someone who may change the board
list also adds it for everyone, which makes the grade, the supplier's price and the price-book
row in one step. Converting the quote to an item asks for a real grade then, filled in from what
was typed, so purchasing still buys from the board list.

Why: office feedback was that stopping a quote to set up a board was the worst part of quoting,
and most such boards are quoted once and never made. `BoardSpec.custom`, `BoardList`;
[quoting.md](quoting.md#a-board-that-isnt-listed).

## Hex on a quote is priced from its stock sheet

**The old system** keeps hex (honeycomb) as board grades by thickness, all with a supplier price of
0, so an estimate in hex costs its board at nothing unless someone types a price.

**RL One** offers **Hex** beside the flutes on pads, die cut and custom quotes. The estimator picks
the thickness and the stock sheet to cut from, and the quote takes what that sheet cost, kept on
the quote from then on. Hex with no cost on file has no price until one is typed; it is never $0.

Why: the owner asked to quote hex from stock (2026-12-29). RL buys hex as stock sheets, and no
supplier list prices it. `boardFromStockSheet`; [quoting.md](quoting.md#hex-board).

## Linerboard combination: on the grade, or the item's own

**The old system** keeps a board make-up on the material (`PCKm001a`: liners 1-4, mediums 1-3,
flutes 1-3, each with its weight), shared by everything made of that material. A special board
on one item ends up described in the item's description or notes ("Board combo based on
sample: 56-23-5…"), which the mill never sees on the purchase order.

**RL One** keeps the make-up on the board grade too: one row per ply, outside liner first, with
its basis weight (lb per 1000 ft²) and paper, each medium's flute, and a free-text line. An item
can also carry its own for a special board, which wins over its grade's: it travels with every
new version, copy and reorder of the item, and a quote's typed board carries one through its
requotes into the item. Every board purchase order line prints the combination under the grade
and sheet size (the job item's own when the line is for that item's grade, else the grade's),
whichever way the PO was raised, and so do the job sheet and the item page. Like any design
change, an item's own combination on an approved or ordered version needs a new version.

Why: staff asked for it (special boards are hard to describe by a grade name alone), and a
grade named by its ECT (`ECT 61 BC`) is shared by boards of different make-ups, so one record per
grade can't hold a special board's. Migration `20270122100000_board_combination.sql`;
`BoardCombination.ts`, `PurchasingRepo` (`boardCombinationOfLine`), `JobSheetRepo`.

## The buying exchange rate follows the Bank of Canada

**The old system** keeps an exchange rate on each spec (`exchrate`), which costs foreign-supplier
board and bought-in items. Spec Rate Change (`PCKs008`) sets it by hand on the latest version of
every spec at once.

**RL One** keeps one buying rate in the quoting settings (`fxUSDCAD`, CA$ per US$), which
costs US$ price books. It follows the Bank of Canada's daily USD/CAD rate plus a buffer % set
on Setup (RL never buys at the bank's own rate): the backend fetches it each business day and
saves it, and a switch on Quoting settings turns that off so staff can type the rate in. The
US$ selling divisor (`usdSell`) stays manual. Each quote starts with Setup's two rates and
saves them with itself; the person quoting may change either for that quote, and a requote or
copy takes Setup's current ones unless they keep the quote's.

Why: a rate per spec goes stale as soon as it is set, and nobody remembers to run the global
change; the bank's published rate is a public reference that needs no one to keep it current. Selling in US$ is a commercial decision, so it stays in
staff's hands. A quote keeps its own rates so it prices the same when re-opened or reprinted
(the owner's decision, 2026-12-18). `FxRateRepo`, `BankOfCanada`, `fx_rates`,
`quotes.fx_usdcad`, `quotes.usd_sell`; [quoting.md](quoting.md#rates-and-settings).

## Buying in US dollars

**The old system** puts whatever number is on file on the purchase order, in the supplier's
currency, and costs foreign board at the spec's exchange rate.

**RL One** raises a PO in its supplier's currency, and every price it fills in is in that
currency. A price kept in another one is converted first: a board grade's supplier price (it
has its own currency, the supplier's unless set otherwise) or a linked price book's, a kit
part's cost and set-up on the kit (Canadian dollars), the quote's price a ton for a partition's
chipboard (Canadian dollars), the last price paid for a roll (in the currency of the PO it was
paid on, at that PO's rate), and a bought-in item's price on file. The rate is the PO's own
when it has one, else the Bank of Canada's latest daily rate (at most a week old, the rate a
US$ PO is costed at when received), else Setup's buying rate. With no rate there is no default
price, rather than one in the wrong money. A price the buyer types is taken as typed, in the
PO's currency.

Suppliers are compared in Canadian dollars at the same rate: the cheapest supplier of a grade or
of a bought-in item (for the quantity to order, so a price per thousand compares with a price
each), and Board to order's "cheaper supplier" and stock-sheet hints, whose savings are in
Canadian dollars. The cheaper-supplier hint counts each side's small-order premium.

Why: a number that is Canadian in the cost of a kit or a quote and US on the PO pays the
supplier 38% too much at a rate of 1.38, and a US$60 price is not cheaper than a C$75 one.
`buyingRate.ts`, `convertPrice` in `Purchasing.ts`, `BoardOrder.ts` (`cheapestInCad`,
`boardOrderHints`), `QueueRepo.boughtInToOrder`.

Unit costs of stock are kept to 8 decimals (`20270209100000_unit_cost_decimals.sql`): at 4,
100,000 labels at $4.54 a thousand went into stock as $450.

## US dollar orders are priced at the selling divisor and keep it

**The old system** keeps a currency on the customer and an exchange rate on each spec
(`exchrate`, set for every spec at once by Spec Rate Change, `PCKs008`), and shows a spec's
prices in another currency (`displaycurr`).

**RL One** keeps no rate on the spec. A customer on US dollars gets orders in US dollars: each
order records the manual US$ selling divisor (`usdSell`) of the day it is entered, and its
lines are priced at the customer's US$ price list, else the Canadian price ÷ that divisor, and
fixed there. Invoices and credit notes carry the order's prices and rate unchanged. Only
Canadian and US dollars are sold in. An item is always priced in Canadian dollars; when its
customer is on US dollars its page shows the US$ price of each break beside the Canadian one,
instead of a switch to another display currency.

Why: the owner decided (2026-12-18) that an invoice must match what was quoted or ordered, so
the price is fixed once, on the line, never re-converted at despatch; and one selling rate kept
by hand on Setup is easier to keep right than a rate on every spec.

Pallets can have a standard US$ price of their own (Quoting settings, **US$ price per pallet**,
`usdPalletPrice`). While it is set, a line on a US$ order starts from it, whatever the item's
Canadian price converts to, because the accounts on US dollars are charged a round figure. Blank,
as it starts, converts the item's price as before. A price typed on the order wins either way, an
item with no pallet charge or with free pallets keeps that, and an order made from a quote keeps
the pallet price the customer was quoted. Asked for by the order desk, 2026-12-30; the default is
the owner's delegated choice.
[sales.md](sales.md#orders-in-us-dollars); `apps/server/src/sales/currency.ts`.

## A US dollar price shows its Canadian one

**The old system** shows a price in one currency at a time.

**RL One**'s staff screens show a US dollar figure with what it is in Canadian dollars beside it
("$1,234.50 USD ($1,703.61 CAD)"), and a box that takes a US dollar price is two linked boxes,
US$ and C$: typing in either fills in the other. Where a price is kept in Canadian dollars and
the customer is on US dollars (a quote's prices, an item's breaks), it is the other way round.
One currency is kept, the record's own, as before; the second is worked out, so nothing is
stored twice. The rate is the record's own (an order's, an invoice's, a PO's, a quote's), else
the one a record made today would take: the US$ selling divisor for a selling price, the Bank of
Canada's latest (at most a week old, else Setup's) for a buying one. With no rate, only the US
dollar figure shows. A total adds each document at its own rate.

What goes to a customer or supplier (invoices, acknowledgements, POs, customs papers) stays in
the document's own currency, and so do CSV files.

Why: the owner asked (2026-12-30) to enter either price and see what both come to, wherever a US
dollar price can be. `price-input.tsx`, `price-twin.ts`, `cad-rates.ts` and `formatMoneyIn` in
`apps/web/src`; `getExchangeRates`.

## Price increases apply by ship date

**The old system**'s global price changes (`PCKs005`, `PCKm004`) either print what would change
or update and print; an update cannot be reversed, and it changes prices the moment it runs.
RL Packaging decides when to raise prices, writes to every customer that prices go up as of a
date, and from that date all prices are adjusted, with the odd exception rolled back for one
or several orders (go-live questionnaire Q7, 2026-12-14).

**RL One** saves an increase as a draft, shows its impact (customers, specs, old and new
prices), records every price it changes, and can undo an applied increase if nothing has
changed the prices since. A supplier increase raises a price book. A customer increase is
**approved** (`applyPriceIncrease`), which sets the chosen customers' spec break prices and
price bands to the new prices and records each old and new price (screens show the price of the
day with the new one and its date beside it, `beforeIncrease`), and then **takes effect on
its effective date**, by the day goods ship. What ships before the date bills the old price and what
ships on or after it the new one, whenever the order was entered ("By ship date", below). Order
entry reads a break or band through the `price_on` SQL function, which gives an order dated before
the effective date the price before the increase, and one dated on or after it the new price. The
increase shows "Approved" until its date, then "In effect". Customer increases take effect in date
order: one cannot be approved with a date before another approved increase for the same customer. A
part's first order placed between approval and the date starts its price list at the new price,
carrying the increase, so its repeats follow the same rule and undo still puts it back.

The increase raises the version of an item that is on sale. A newer version still being worked on
is raised with it, but only the breaks still at the price on sale, so a draft someone has already
repriced is not raised twice. A version raised after the approval carries the increase as well,
as does a copy for the same customer while the increase waits for its date; a copy for another
customer starts at the price of the day. Undo puts every one of them back, and is refused when a
newer version came from a won quote, whose prices may include the increase.

**By ship date.** Decided 2026-12-30 (owner delegated the choice): a customer increase applies by
ship date, not order date, because the letter tells the customer prices go up as of a date, and
goods billed after it at the old price would lose the increase on every blanket order. How it works
(`OpenOrderIncreases`, [sales.md](sales.md#increases-on-open-orders)):

- The increase lists the open lines entered before it that still have goods to ship and bill, with
  their price now and the new one. Somebody raises them, or keeps some at the old price with a
  reason, which stands whatever the ship date. What the increase leaves out (items, board grades and
  its other limits) is left out here.
- A despatch dated on or after the effective date bills the new price even if nobody went through
  the list, and the line keeps it. One dated before bills the old price, also when it is keyed
  after the line went up. So a blanket order's call-offs bill by the day each ships.
- A price typed on the order was agreed for that order, so it is only proposed: it goes up from the
  list, never by itself.
- Undoing the increase puts back the open lines entered before it. What was billed stays billed.
- Cancelling the BOL that raised a line puts the line back at its price before
  (`despatch_lines.raised_from`), unless another BOL still ships it at the new price or somebody priced
  it since. BOLs made before 2027-01-01 kept no such record, so cancelling one leaves the price.
- A lot price is billed whole with its first shipment, so it follows that shipment's date. An
  invoice raised ahead of shipping bills the price on the order that day.

- **Letters.** `priceIncreaseLetters` gives one letter per customer whose prices change: the %,
  the date, that it goes by the day goods ship (open orders included), and each of their prices
  before and after, in the customer's currency: every quantity break of an item, and its price list
  where that says more than the breaks (the list a first order starts repeats one break's price for
  every quantity, so alone it would be wrong for the others). It prints from the increase
  (Letters) with the letterhead, or copies as text for an email. Staff can email them
  once the increase is approved, never automatically ("Staff email invoices, acknowledgements, POs and
  pickup notices").
- **Past increases.** the old system keeps no record of a global change once it has run. RL One
  records each increase with its date and %s, and one from before go-live can be entered as
  record-only (no price changes), so a reorder years later shows the last order's price and
  every increase since (docs/sales.md, "The last order and the increases since").
- **Exceptions.** `rollBackOrderLinePrices` puts open order lines, of one order or several,
  back to the price before the increase they carry, with a reason; who, when, why and the
  price it replaced show on the line. The price list and other orders keep the new price. It
  needs `prices.edit`, as does rolling an increase back while entering an order.

Why effective-dated prices rather than a job that applies the increase on the day: nothing has
to run on time (a missed or doubled cron run would leave prices wrong or raised twice), the
new prices can be checked on the specs and in the letters before the date, a shipment is priced
by its own date whenever it is keyed, and undo and the price history work the same before and
after the date. Won specs are not recosted from board
prices: the won price plus increases is enough (go-live questionnaire Q1, 2026-12-14).
A supplier increase changes its price book on its date ("Prices with a date to come wait for it",
below); quotes always cost from the current book. Migration `20261220100000_effective_prices.sql`; `PriceIncreaseRepo`, `SalesOrderRepo`.

A customer increase can leave out single items and whole board grades (`excludeItems`,
`excludeGrades`), which the old system's selections (style, corrugated or not, status) cannot.

## A price break is set by the item's whole quantity on the order

**The old system** prices an order line at the break for the quantity on the line, and each delivery
of it is a line or a call-off entered by hand.

**RL One** sets the break from everything the order takes of the item, however it is split.
Call-offs, part shipments and a changed ship-to never price a line again: 1,000 called off 300 at a
time stays at the price for 1,000.

Split deliveries share a break. A line has one ship-to and one job, so an item going to two depots
is two lines: 600 and 400 of it on one order are each priced as 1,000.

- **The same item** is the same version of it, on lines not cancelled, whatever their dates and
  ship-tos. A line still takes its own ship-to's price list.
- **The price** is what one line for them all would take (a quoted break for exactly that many, else
  the customer's price list, else the nearest price: see the next section). A line keeps its own
  quantity's price when its own is cheaper, so adding a line never makes another dearer.
- **The minimum order value** is that of the break they fall in together, held against what they
  come to together at the line's price.
- **The cost** stays each line's own: each has a job, so a set-up, of its own.

Amending a line's quantity, cancelling it or adding one for the same item can move the others'
break. Staff see each other line's price now and re-priced, and choose whether to re-price it; it is
kept on that line's history. Only lines the change itself moves are offered. A typed price, a
rolled-back one, a lot price, a line that is complete and one whose new item's price awaits approval
all stay. Goods already invoiced stay as billed. Putting a line on another item prices it with that
item's other lines, and leaves the lines it was with at their prices until somebody re-prices them.

Why: Decided 2026-12-30 (owner delegated the choice): the customer buys one quantity, and where it
is delivered shouldn't cost them the break. `OrderPricing.price` (`orderQuantity`),
`OrderLineAmendments.otherLines` and `repriceOthers`; `same-item-lines.test.ts`.

## A quantity between or below the breaks takes the nearest price

**The old system** prices an order line from the item's quantity breaks and the customer's price
list. What it proposes for a quantity under the first break is not recorded in
[functional/](functional/).

**RL One** proposed nothing there, and between two breaks only offered the one below: the price box
stayed empty and didn't say why. It now always proposes a price when the item has one. A quoted
break for exactly the quantity and a price list staff set still come first. Otherwise:

- **Between two breaks**, the break below, never the larger one's cheaper price. The line says
  "The price for 500, the break below".
- **Below the first break**, the first break's price, or the first band's when a price list starts
  nearer. The line says "Below the first break of 240: check the price", since a short run usually
  costs more each.
- **No break at all**: what the item's first order paid, and the line says that is what it is.
- **No price on file** at all: nothing is proposed, the line says so and one has to be typed.

The price list an item's **first order** starts (as in the old system) holds what that one order
paid, "from 0". It is not an agreed price, so it no longer goes before the breaks: it did, and made
170 cheaper each than 200, or 50 as cheap as 1,000. It is offered beside the price, as is the price
of the last order (**Use $…**). Saving the list on Customer prices makes it an agreed one, which goes
before the breaks. The same in US dollars: a repeat follows the divisor of its own day until a US$
list is set. Lists started before 2026-12-31 and touched since by nothing but price increases were
marked the same (`customer_prices.started_by_order`).

It stays a proposal: type over it and the line keeps the typed price whatever the quantity. The
minimum order value is checked as before, against the smallest break's below the first one. The same
holds wherever an order line is priced from file: a new order, a repeat, lines added, a quantity
amended and a line put on another item.

Two places stay strict, because nobody is shown that the price is another quantity's: a manual
invoice's line, and an order moved to another customer (a line that customer has no price for keeps
its price as typed). Converting a quote still asks which break to use.

Why: Trello card, sales, December 2026: "Price is not auto populating based on the qty that is added
to the sales order." `OrderPricing.price` (`quotedOnly`), `priceNote` in `line-draft.ts`,
`repriceNote`; `order-entry.test.ts`, `order-line-amendments.test.ts`. The first order's list:
decided 2026-12-31 (owner delegated the choice); `selling-prices.test.ts`.

## A price below cost is asked about

**The old system** takes any price, at the item and on the order.

**RL One** asks before saving an item's price break that sells for less than it costs, and lists it
again before approval ("Approve anyway"). An order line below cost says so beside its price. None of
them refuses it: selling below cost can be meant. Only staff who see costs (`costs.view`) are told.

An order line typed below its **quoted** price is asked about whatever it costs: it needs a reason,
which stays on the order, and the people who approve quotes are told in the app. Under the quotes'
minimum margin it waits for one of them, and the line keeps the price on file meanwhile, since a rep
could otherwise do on the order what the quote would not let them (docs/sales.md, "A price below the
quoted one").

Why: a price of $2.25 on a $3.10 cost was saved and approved without a word. `breaksBelowCost`,
`OrderLinePreview.belowCost`.

## Prices with a date to come wait for it

**The old system** keeps an effective date on a supplier's price as a note: a new price counts
from the moment it is typed.

**RL One** keeps a price book's next prices beside today's when they are dated after today
(`board_price_book_scheduled`), and puts them in on their day: a new list, a supplier increase
applied ahead, or a supplier price change with a start date. A new book dated ahead is inactive
until then. The prices they replace go to the book's history. **Setup → Board prices** lists what
is waiting, where it can be changed or removed.

They are put in twice over: by a job early each business day, and by the first quote or costing
that reads the books that day (`DuePrices`), so a missed job never prices a quote from an old
list. Putting them in twice changes nothing. A change that no longer fits on its day (a supplier
price change that would take a price below zero) is left out, and says why.

Quoting's rate tables (machines and labour, chipboard and rolls, the laminator, margins) take a
date the same way, on **Setup → Quoting rates**. Only the figures changed wait, so another change
to the same table meanwhile is not lost.

Unlike a customer increase, which order entry reads by date, a book is swapped: a quote costs from
the book as a whole, and a saved quote keeps the costs it was saved with.

**What a change does to margins.** Nothing in either system said which selling prices a dearer
board leaves short. `priceBookImpact` costs every current item and open quote with the book before
and after, all else the same, and lists those whose margin falls under a target at the price they
sell at now. Items never costed on the quote engine say nothing about their board, so they are
counted, not guessed at. **What it affects** on a rate table answers the same of its rates.

## Quote requests are records

**The old system** starts at the quote. What was asked for, by whom and by when was kept on a
Trello board, copied by hand into the quote.

**RL One** keeps a quote request (`/quote-requests`): a customer, a prospect or a company not on
file yet, who asked, what is wanted, files, the day the price is due and the estimator it is
assigned to, who is told. **Start quote** makes the quote from it, with its customer, contact,
title, details (in the internal notes) and files. Where a request stands follows from its quotes
(new, quoting, quoted), so nobody has to move it along; only closing one is done by hand.

One nobody is given is news to everyone who quotes, and one that is due or late is a reminder and a
count on the dashboard, because a request that waits unseen is what the Trello board was bad at.
Whoever logged it is told when it is quoted or closed.

Requests that customers send themselves from their order-status page stay on **Customer requests**:
those are answered to the customer there, and some are not for a price at all.

## Design requests are records

**The old system** has no record of the drawings we ask an outside designer for. They were cards on
a Trello board the designer could open, with everything else on the board.

**RL One** keeps a design request (`/design-requests`): what to draw, for whom, the item, the box in
words, files, the day it is due (a week on, as the board set it) and whether it is a rush. The
designer starts it, asks about it, adds the drawing and sends it to be checked; we accept it, send it
back or cancel it. It is all the designer sees of RL One, so the form says who reads it.

The board's later lists (ordering print and steel, cutting the sample) are not steps of a request:
those are ours, and RL One has them as tooling to order and samples.

Why: owner decision (2026-12-30). The designer had read access to every item and could change the
die and plate register; they need only what they are asked for. `DesignRequestRepo`, migration
`20270212213913_design_requests.sql`; [auth.md](auth.md), "People outside the company".

## A line's price stays on the line

**The old system** asks "Update Customer Special Price?" when someone changes the price on an
order line, and can write it into the customer's price list.

**RL One** never does: a price keyed on a line, at entry or later, is that line's alone. The
customer's price bands change only through the price list screens or a price increase, and the
spec's breaks only through the spec or an increase. The first order still starts the price list
at its price, as in the old system, but it prices nothing while the item has quantity breaks.

Why: the owner's answer was "Never" (go-live questionnaire Q3, 2026-12-14); a one-off deal on
one order must not become the customer's price. `SalesOrderRepo.updateLine`.

## One rule for pricing an order line

**The old system** lets anyone who can open the order line type its price, at entry and when
amending it, and shows no sign that they did.

**RL One** gives both to whoever enters orders (`orders.edit`). Before, a CSR could type any price
while entering an order, but could not re-price a line from the item's own price breaks once it was
saved: that took `prices.edit`. In place of the lock, an open line at a price nothing on file gives
is marked **Price typed** on the order, and the order book lists the orders with one, so whoever
minds prices can go through them. `prices.edit` still decides what comes from Setup or needs
approval: the price per pallet, rolling an increase back, and a new item's price for a line (while
one awaits approval, the line's price is only an approver's to change).

Why: a permission that one screen asks for and the next does not guards nothing, and it kept staff
from the right price rather than the wrong one (order desk audit, 2026-12-29). `mayPrice` in
`apps/server/src/sales/handlers.ts`; `OrderPricing.given`.

## Price disputes hold the invoice

**The old system** has no way to mark an order or invoice as disputed; accounts hear of it when the
customer short-pays.

**RL One** puts an order or a pending invoice on hold for a price dispute, with a reason, and
refuses to issue the invoice until somebody clears it. Goods still ship.

Why: the time to settle a price is before the invoice goes out. After it, a correction needs an
amendment or a credit note (order desk audit, 2026-12-29). [sales.md](sales.md), "Price disputes";
migration `20270210071413_order_desk_checks.sql`.

## An invoice without a required PO needs a reason

**The old system** has no rule about a customer's PO: it prints the invoice without one.

**RL One** keeps on the customer whether they want a PO on every order. It warns on every way into
an order and at shipping, and `issueInvoices` refuses the invoice without one unless a reason is
given, which stays on the invoice. A PO that arrives after shipping can be put on the invoices not
issued yet in the same save.

Why: those customers do not pay an invoice without their PO, but goods waiting on paperwork help
nobody, so it stops at the last step it can still be fixed for free (order desk audit, 2026-12-29).
[sales.md](sales.md), "Customer POs".

## An order can change customer, or be cancelled whole

**The old system** cancels an order line by line, and an order keyed to the wrong account is
cancelled and keyed again.

**RL One** cancels every open line at once, by the same rules, and moves an order to another
customer while nothing has shipped or been invoiced and its items are the new customer's or stock
items. [sales.md](sales.md), "Changing an order as a whole".

Why: the wrong branch of the right company is an ordinary slip, and entering it again loses the job
numbers already printed (order desk audit, 2026-12-29). `SalesOrderRepo.cancelOrder`,
`SalesOrderRepo.changeCustomer`.

## Minimum order value per quantity break

**The old system** has a system-wide minimum job value (`PCKs001`, 150) and one per style
(`PCKm003`), with no visible effect on orders.

**RL One** gives each spec quantity break its own minimum order value (`min_order_value`). Order
entry (`createOrderFromSpec`, `addOrderLine`) works out the break a line falls in (the highest at
or below its quantity, else the smallest) and refuses a line worth less than that break's
minimum with `BelowMinimumOrderValue`, unless it is entered again with `acceptBelowMinimum`;
amending a line's quantity or price checks it again. The minimum and who accepted it are kept on the line and shown on the order. Quotes carry no
minimum per break (the custom engine's minimum order charge is already in its price), so a
converted spec starts with none.

Why: the owner said there is a minimum order value, per quantity break (go-live questionnaire
Q6, 2026-12-14). Refusing with an override rather than only warning means nobody misses it,
while a deliberate small order still goes through and says who let it. Migration
`20261220100000_effective_prices.sql`; `OrderPricing.checkMinimum`.

## A whole order is entered at once, one line per job

**The old system** saves an order's header, then each line on its own screen (`PCKt014a`), or
several specs of one customer on Batch Order Entry (`PCKt030`), which stamps the orders with a
batch number. A line takes a price with no sign of where it came from.

**RL One** enters the header, all the lines and the charges on one screen and saves them
together or not at all. Each line shows where its price came from and any price increase it
carries. There is no batch number: one order holds the lines a batch was grouping, each with its
own job and due date. The same item on two dates is two lines, so two jobs (400 one day and 200
another are two runs). When one run covers several deliveries, its line takes a call-off
schedule instead. Credit status, credit limit and the cash account flag are shown
while entering and do not block; an account on stop is still refused, and a pro forma account's
order waits for its payment before it ships.

Why: "One order with many lines is enough", each produced, shipped and invoiced on its own dates
(go-live questionnaire S1, 2026-12-14). The same item twice was refused until the owner
said different dates are different jobs (2026-12-15). Whether a credit limit or a cash account should hold an
order is still the owner's to decide (A15, A14). `OrderEntry.ts`; [sales.md](sales.md), "Order
entry".

## Only approved and live specs are ordered

**The old system** refuses an order only for an Unapproved spec, so a Pending one can be ordered.

**RL One** orders only approved and live specs that are not archived, however the line is
entered; order entry does not offer the others.

Why: "only live and approved specs should be ordered" (go-live questionnaire Q5, 2026-12-14).

Someone who may not approve items (the order desk) puts such an item on the order as a line that
waits, and asks for its approval from there; the line fills in once it is approved, and the order
can't be entered before. Who approves is not widened. The same goes for the other steps one role
owns: receiving goods, issuing board, crediting a return, setting a customer's terms.
[notifications.md](notifications.md), "Asking for something only another role can do".

## Job sheets come in five dockets, in inches and millimetres

**The old system** prints one job sheet layout for every job (`PCKt001ej` Print). Its spec keeps
scores as free text (`firstwayscores`, `secondwayscores`). The floor also keeps Excel docket
workbooks for jobs the old system sheet does not fit.

**RL One** prints one of five dockets: box, laminated, labour, pad / die cut and partition.
`getJobSheet` suggests one from the spec and route (partition or laminating in the
descriptions, hand work only, die cut or no depth, else box) and the print page can switch it.
Every size prints in decimal inches, to four places (18.3125″, not 18 5/16″), with
millimetres beside it (1 in = 25.4 mm, to 1 mm), as every screen does (see "Sizes in decimal
inches"). Scores are
stored as parts in sixteenths (`mill_scores_16ths`, `cross_scores_16ths`) so they can print in
both units; a quote converted to a spec carries its corrugator scores and slotter panels.
Printing records the print on jobs not printed before; a reprint keeps the first date.

A die-cut job says so in the docket's title ("Die cut docket", or "Die cut · Box docket" on
another layout), and a die-cut or printed job carries a bold band under the heading: DIE CUT
with the die and where it is kept, PRINTED with the plate, where it is kept and the inks, and
the instruction to take the print from the CAD and check the docket's scores against it. The
DIE CUT band also says how many the die cuts, the die size (every piece it cuts: what quotes and
items call the finished size) and the sheet size with its trim. The docket draws the die on its
sheet in place of the blank: the pieces inside a dashed line at the die size, the trim shaded
round them, both sizes marked and one piece's size in the first piece (a piece drawn beside it
read as another die). A die cut one out with no die size on the item keeps the older way: its blank has a 0.5″
perimeter all round, shaded and labelled, with the size inside it. Every docket says whether
the board is kraft or white, as text after the style and flute beside the product's name and
on the board box ("Liner"), read from the board grade's words (White, KW, Coated; none means
kraft) or, when the item has a linerboard combination of its own, from its outside liner, and draws white board white. The
flat blank of a printed box or tray has PRINTED across it under the scores (only the blank:
the finished box beside it says printed in its caption). Before printing, the print page can replace the
drawing of the finished box or tray with SEE CAD, for jobs where the CAD is the drawing to
work from.

A job sheet is always one letter page, printed with quarter-inch top and bottom margins (half
an inch each side) so it gets the page's full height. It is laid out at the printed width, and
one too long for the page (long notes, a long route) prints scaled down just enough to fit;
one shorter than the page is stretched to fill it, the drawings growing into the room and the
write-in boxes (sheets received, pallet counts) taking the rest. It prints in
solid black with static (not variable) fonts, so a laser printer draws crisp text rather than
dithered grey and rasterised glyphs. It carries no logo (the docket stays in the plant): the
docket's title and the job's barcode share the top line, and the customer and customer PO
print largest under it. The board box has a blank "Sheets received" area for writing in the
board as it arrives.

A two-piece box (the old system's style 2201, "RSC 2-piece, 2 x component") is two half-blanks,
each a glue flap and two panels, glued at the corners. A box takes as many of its spec's blank
as its style's first component says (a two-piece style is one component of quantity 2; words
in its names no longer count). Its spec describes one piece; the docket prints a TWO PIECE band
with the pieces per box and the pieces to make, draws one piece, and its sheets needed, the
job's board, Board to order and the stock screen's board demand all count that many blanks for
every box. A spec of a style with more components keeps the second component's blank and number
out and manual scores for components 2 and 3 (the old system `dimwidth2`, `nodecal2`,
`PCKt001ds`) on the spec page. The docket prints the second component as its own band, on a
sheet of its blank times its number out (no trim), and the board counts add its sheets (the
style's second-component quantity a box, over its own number up): the job's sheets needed and
the Production Plan's count both components. Board to order proposes the second component's
sheet as a line of its own, on the spec's grade and supplier, and only board of that sheet size
(on order, held or issued for the job) covers it; the first component's line is covered by the
job's other board, and when both sheets are one size the first takes what it needs and the
second the rest. On a stock-sheet spec, the stock screen counts the second component as demand
on the board part of the stock sheet's grade and the second component's sheet size.

Each docket carries a to-scale drawing made from the spec: a box its finished shape and its
slotted blank (glue flap, panels, flaps, slots and scores; drawn turned half a turn so the glue
flap is on the right, with the docket's scores listed in the order they are drawn), a die-cut tray its shape and its
floor-and-walls blank, a pad its piece, a partition its strip with the slots cut halfway down,
a laminated box two pages (below), and a labour
job the finished product; jobs several out show how the blanks sit on the board sheet. The
flat drawings are hatched along the flutes, marked "Flute direction": flutes run along the
deckle, and the blank's width (flap, depth, flap) lies along the deckle, so a box's flutes
run up its sides. A partition's piece shows its flutes the way its sheet lays it, sideways when the
layout turns it. The sheet prints only what the floor works from: no
addresses, set-up times, run speeds or estimated hours (those stay on the job screen), the
route has write-ins for good quantity and initials, packing has a blank box for pallet counts, and the notes box appears only when the
job has notes. A description that says divider pad is a pad, not a partition.

Why: the Jumbo works in metric, and one layout forced the laminated, labour and partition jobs
back onto the workbooks. Free-text scores cannot be converted. Operators read a drawing faster
than a list of sizes, and a sheet crowded with planning figures and empty boxes hid what they
need. Migration `20261216002000_spec_scores.sql`; `JobSheetRepo`, `job-sheet-document.tsx`,
`docket-drawings.tsx`.

## Laminated boxes: an inner sleeve cut to the outer's scores

**The old system** has no laminated product: a spec has one board and one set of scores, and the
floor keeps laminated jobs on an Excel docket workbook. rl-erp's laminated quote priced an
inner box made to the box inside size with the outer fitted over it, a caliper bigger.

**RL One** makes a laminated box from an outer box and an inner sleeve glued flat to the back
of the outer's body and folded with it. The spec says that it has a sleeve
(`inner_sleeve`), which board the sleeve is cut from (a supplier material ordered for the job,
or a stock sheet), and which route steps make it (`piece` on the route and the job's
operations). Unless it has a size of its own, the sleeve is the outer's blank length with
the outer's cross scores, part for part, and as tall as the outer's depth score
(`innerSleeveOf`). A sleeve ordered for the job is one to a sheet; from a stock sheet the job
sheet counts as many as fit it, unturned. Since Trello card 53 a sleeve can have its own blank and cross scores
(`inner_blank_width_16ths`, `inner_blank_length_16ths`, `inner_cross_scores_16ths`, 0 and
empty for the outer's): estimators quote the inner to its own size, which is almost always
different, and a won quote's item keeps it. The docket prints two pages, each one page: the outer with the sleeve
hatched on the back of its body, then the sleeve flat with its board and the steps that make
it. The sleeve is drawn mirrored, as it lies on the back of the outer (the outer printed side
down): its glue tab on the left, under the outer's, and its cross scores listed glue tab first.
A spec whose scores do not add up to its blank length gets no sleeve drawing and a warning
instead. The laminated quote prices the inner, always a sleeve, at the outer's size with the
outer's glue tab until staff give it its own inside size and glue tab; a won quote's spec keeps
the outer's scores (placed on the running total, so they add up to the blank) and orders the
sleeve's sheets at the outer's depth score by blank length, or at the inner's own blank with its
own panels. The spec page has a Lamination panel to turn the sleeve on, give it its own size,
pick its board and mark its steps.

Why: the sleeve is scored where the box is so the laminated blank still folds as a box; a
size kept apart from the outer's can drift from it, and a sleeve 1/8" off does not line up, so
a sleeve follows the outer unless it is given its own size on purpose. Migrations
`20261229000000_laminated_inner_sleeve.sql`, `20270202000001_laminated_inner_size.sql`;
`Lamination.ts`, `lamination.ts` (quote), `laminate-inner.ts`, `spec-lamination.tsx`.

## Laminated quotes by the blank size, and with more than two layers

**rl-erp's** laminated quote worked out each piece's blank from its style and the box inside, and
laminated exactly two pieces; a piece's size could follow the box inside or be typed.

**RL One** keeps that, but the outer's inside size is always typed (it is never the box inside,
so the "same as the box inside" tick is gone), the inner sleeve has its own inside size (the
outer's until it is changed), and a **Quote by the blank size** tick cuts each piece to a typed
blank instead (the inner to its own or the outer's), for octagons and other shapes the box
formulas don't lay out. A new **Custom laminated** quote type laminates two to eight flat layers cut to one blank,
each on its own board, charging a laminator pass and a glue line for every join; a won one
becomes a kit of an item per layer.

Why: the owner quotes octagon bins by their blank, and some laminated sheets are three or more
plies. `lamination.ts`, `custom-lamination.ts` (quote), `lamination-form.tsx`,
`custom-lamination-form.tsx`.

## Invoices print each tax on its own line

**The old system** prints one VAT figure on an invoice.

**RL One** prints goods and tax by tax code, and splits a combined code into its components:
a tax code's attributes can list `components` (name, rate and registration number, e.g. GST 5%
and PST 7%) whose rates add up to its rate, and each prints with its own amount and
registration number. Printing changes nothing: a pending invoice prints marked as a draft and
stays pending until accounting issues it.

Why: in British Columbia GST and PST are separate taxes, and a customer claiming input tax
credits needs the GST amount and RL Packaging's GST number on the invoice.

The invoice page, the invoice sheet and the invoice export file (PCKs013, one "Invoice GST",
"Invoice PST", "Invoice HST" or "Invoice QST" column per tax charged) split the tax the same
way. Migration `20270103000000_canadian_tax_codes.sql` sets up accounting's codes with their
parts: G (GST 5%), P (PST 7%), GP (GST 5% + PST 7%), H (HST 13% ON), GQ (GST 5% + QST
9.975%), GPS (GST 5% + PST 6% SK) and GE (GST exempt). Rates are not looked up anywhere: when a
government changes one, accounting changes the code on Setup > Codes, and invoice lines keep
the rate they were charged at.

A code with no rate at all (the old-system import makes each customer's code without one,
then gives it the rate its imported invoices charged) is never read as 0%: issuing refuses an
invoice that uses one, and once the code has a rate, issuing charges it on lines raised at 0%
while it had none (`InvoiceStore.fillMissingTax`). Amending or correcting a line onto such a
code is refused.

The old system's numeric tax codes are not kept on customers. Accounting's letter codes replace
them (migration `20270116100000_orderline_tax_codes_to_letters.sql`, and the import maps them
the same way): 1, under which the old system charged GST 5%, became G; 4, used by customers in the
US and charged at 0%, became Z (zero-rated export, a new code); 5, charged at 0%, became GE
(GST exempt). The old codes stay retired with those rates, so a line already raised under one
still issues, and an invoice line keeps the code and rate it was raised under. Code 3 had no
imported invoices to show its rate and is left as it is, with no rate, for accounting to set
or replace on Setup > Codes. Invoice screens name each code by its description ("G · GST 5%")
and show a code with no rate as "no rate set", never as 0%.

Two codes that charge the same tax (GST on goods at G and on a die at GP) print it once, with both
codes' goods under it, so the printed GST is 5% of the amount printed beside it.

## Tax on the invoice's total

**The old system** works VAT out line by line, rounds each to the cent, and prints the sum. RL One
did the same until 2026-12-31. No document said that was meant: it was copied with the figures.

**RL One** works each tax out on the total it is charged on, over the whole invoice or credit note:
GST at 5% of everything that carries GST, then PST by itself (`taxOnTotal` in `packages/domain`,
`settleTax` on the server). The lines still carry their own tax, for credits and the export, and the
odd cent goes on the largest line so they add up. The forms show the same figure before saving.

- A document already issued keeps its figures. Amending what is taxed on it (a quantity, price, per
  or tax code) works its tax out this way; a PO, note, date or cost does not.
- A line that has been credited keeps its tax, and the last credit of a line takes exactly what is
  left of it, so credits come to what was billed. A deposit comes off with the tax it was billed at.
- Migration `20270213170441_tax_on_invoice_total.sql` brought what was still waiting to be issued in
  line.

Why: accounting keys these invoices into QuickBooks Online, which works tax out by rate on the
taxable total. Rounded line by line, an invoice of several lines came out a cent or two apart from
QuickBooks and from the rate printed on it.

## Tax codes come from a table by province

**The old system** taxes an invoice at the customer's tax code wherever the goods go.

**RL One** keeps a tax code for each province on Setup > Tax by province (`province_tax_codes`), one
for the United States and one for other countries. Goods delivered to another province than the
customer is billed in take that province's code, on the BOL's invoice, a manual invoice and freight
alike. It started from accounting's list: BC GP, ON H, QC GQ, SK GPS, AB, MB, YT, NT and NU G, and
the United States and other countries GE. NB, NS, PE and NL (15% HST) have no code in that list, so
they start blank. What decides, first to last (`ship_to_tax_code`, `tax_for_place`):

- The delivery address's own tax code, when it has one. Its choice is otherwise "By province".
- The customer's code, in its own province, or when either province is blank or unknown.
- The customer's code when it is a 0% one and the goods stay in its country: an exemption goes with
  the customer, not the province.
- The province's code from Setup.
- The customer's code, with a warning on the address and on the pending invoice, when Setup has
  none for the province or its code is retired.

When the province's code replaces the customer's and charges a PST that the customer's leaves off,
the invoice is still raised at the province's, and warns that the PST needs checking: the customer's
code may be saying it is PST exempt. A manual invoice and a pending one say why each code is charged.

The customer form suggests the same table's code for the customer's own province or country, so
there is one place to change what the United States is taxed at.

Accounting can put any code on a pending invoice's lines. The table is read when an invoice is
raised, so a change reaches new invoices and leaves the ones raised alone; a pending one whose lines
are at the customer's code says so when the province has another.

A customer's own code still decides in its own province, so one imported wrong (an Ontario customer on
GST 5%) went unseen. `tax_code_problem` compares it with the table's code for the place, and the
customer page, its orders, a new manual invoice and a pending invoice warn when it charges another tax,
has no rate or is missing. No code is ever changed by RL One, and nothing is refused that wasn't. A
code that only leaves off the province's PST is a note on the customer page, not a warning on each
order and invoice: a customer that resells what it buys is exempt from PST, and most
BC customers came over on GST alone. Leaving off QST or HST is a warning. The customer list
filters by it (**Tax to check**). Migration `20270213022721_tax_code_problem.sql`.

A retired tax code still taxes the customers and addresses that have it, and the same places say it is
retired, as do an address's card and form for its own code. Taxing them at nothing, or at another code, would change an invoice with nobody deciding.
Retiring any code that is in use first says what uses it. Migration
`20270213225013_retired_tax_code.sql`.

Why: Decided 2026-12-30 (owner delegated the choice): sales tax in Canada follows where goods are
delivered, and picking the code by hand for each address was forgotten. The table is a setting, so
accounting can change it when a rate or a code changes. Migration
`20270211233744_tax_by_province.sql`; `ProvinceTaxRepo`.

## Acknowledgements are marked sent, not printed

**The old system** prints an order acknowledgement from the sales order ("Prt Ackn") or in a batch
(`PCKp033`) and ticks the order line's "Prt Ackn" flag when it prints.

**RL One** shows the acknowledgement for one order (`/orders/<no>/acknowledgement`) to email from
orders@ ("Staff email invoices, acknowledgements, POs and pickup notices"), print or copy into an
email, and records when it was **sent** and by whom (`markOrderAcknowledgementSent`,
`sales_orders.ack_sent_at` and `ack_sent_by`). Printing records nothing. With no customer PO it
asks the customer for one. It follows rl-erp's acknowledgement (CONTRACT-10 round 22): bill-to
and ship-to, our quote, terms F.O.B. our plant, the one-time charges billed on the first
invoice, the total with taxes extra, and the over/under % (quoting settings, `overUnderPct`).

An item's estimated pallets print under that item, before the next one (Trello, December 2026).

Why: as with invoices, what matters is that the customer has it, however it went. Migration
`20261217000100_order_acknowledgement.sql`.

A cancelled order's acknowledgement still lists the lines it had, marked cancelled and with nothing
to pay, so the customer can see what won't be made. It is emailed and marked sent like any other.
If the customer had one before the order was cancelled, the order says **Changed since sent** until
that one goes.

An order changed after its acknowledgement went lists what changed, and the next acknowledgement is
headed **Revised** and lists it for the customer: the old system prints the new one as if it were the
first. What the last one said is kept as it is marked sent (`sales_orders.ack_sent_snapshot`, domain
`acknowledgementChanges`). Migration `20270213180710_outside_steps_and_stock_decisions.sql`.

## Customer papers print only for roles that see prices

**The old system** prints an acknowledgement or invoice for whoever can open the program.

**RL One** refuses acknowledgements, invoices and the customer's copy of a quote to roles without
`prices.view`, and says who can print them. Without prices every amount would print as a dash, and
the paper could still reach the customer. `CustomerCopyOnly`.

## A changed job's printed sheet is void

**The old system** prints a works docket and leaves it: amending the order line afterwards changes
neither the works order's quantity nor the paper on the floor, and nobody is told.

**RL One** voids the printed copy when the office changes what it says: the job's item, quantity or
its line's instructions (exact quantity, disposable pallets, V on flats), and its due date until the
job starts. A board decision that puts the job on stock sheets, on others, or off them voids it
too: the sheet prints the stock sheet. A decision to order the item's own board leaves it. The job page, the plan and the tablets ask for a reprint, naming what the old copy had
wrong, and Production is told ([notifications.md](notifications.md#jobs-the-office-changes)). A line
cut to what has shipped offers to close its job.

Why: the paper is what the floor runs from, so a figure changed only on the screen is a wrong run
(order desk audit, 2026-12-29). `apps/server/src/production/jobChanges.ts`.

## Quote charges are billed on the order

**The old system** spreads a spec's LOT charges (steel die, print plates) into its cost per
1000; billing them takes a separate extra charge on the order (`PCKt014x`), entered by hand.

**RL One** does both when a quote is converted with an order: the quote's one-time charges
(plates, dies, tooling, freight billed separately) become the spec's LOT charges and the
order's non-recurring charges, so the order's first invoice bills them once. Repeat orders get
none. Converting without an order puts them on the spec
only.

Why: the owner asked for plates and dies to be invoiced from the quote (rl-erp CONTRACT-10
round 22), and keying them in again was how they got missed. `ConvertQuote.ts`. A charge quoted
"to be confirmed" is charged only at the amount typed when converting; left blank, it is not.

When a quote was converted without an order, order entry fills in those charges on the spec's
first order, where staff can change or remove them; after that order they are not offered again.

## Pallets are charged from the item, by the pallets shipped

**The old system** has no price per pallet. Staff type a recurring extra charge on each order
(`PCKt014x`), and it bills the same sum with every despatch however many pallets went.

**RL One** keeps a price per pallet on the item (`spec_versions.pallet_price`; null for none, 0
for free). The quote starts it, each order line copies it when it is entered, the order and its
acknowledgement show an estimate, and each despatch's invoice bills that price times the pallets
the despatch really used, as a charge line of its own. Staff can correct the count while the
invoice is pending. A charge typed on the order still works and still bills as typed.

Why: sales feedback (December 2026). The price depends on the item, not the customer, and the
number of pallets is only known once the goods ship. docs/quoting.md, "The pallet charge";
migration `20270116500000_pallet_charge.sql`.

## Planning board

**The old system** plans every operation the moment a job is created: the first machine
operation on the order's due date, each later one on its machine's next working day. Planners
then drag jobs on the Works Order Plan board (`PCKt020`), whose Update re-saves the day and
run order of every job in the factory at once. It records a crew size per machine but not who
runs it.

**RL One** plans a new job's operations on their **suggested days** as the job is made (see
"Suggested plan dates"), working back from the due date rather than forward from it. An
operation nobody has planned (unplanned by hand, or on a job that had no route when it was
made) waits in the planning board's drawer, earliest due first, until a planner drags it onto a
machine and day or accepts its suggestion. Each drop saves that one operation:
its day, its place in the day's run order on that planning resource (JSP with JMP and JLP),
and, when it lands on another machine for the same operation (ROT to PFB), its machine and
that machine's speeds. Later operations of the job are pushed back as `planOperation` does. A
card dragged back to the drawer is unplanned. Each machine also has a **crew for the week**:
operators (the `operator` codes) chosen per Monday-to-Sunday week, compared with the
machine's crew size, and copied from the week before.

**What if** (`PCKt020`) works the other way round from the old system, where the board is a
scratch copy until Update saves it: on RL One's board What if keeps the moves on the screen
and shows the hours and flags they would give (`planWhatIf` applies them in a transaction and
rolls it back), then Save moves applies all of them in one call (`applyPlanMoves`) or Discard
drops them. **Arrears** (`PCKt020c`) lists the steps still to do planned before today and moves
the ones ticked to one working day, at the end of its run order, pushing each job's later steps
after, rather than re-planning the whole factory. **Daily tasks** (the planning board's
morning sheet, owner request 2026-12-18) is the paper sheet handed out for a day: who does
what (each employee or temp, their machines and each machine's jobs in run order, a job a line
as job number, item, due date, route and quantity, with a note), then jobs to keep on track and
"Don't forget to do" lines left empty for a pen. Beside it on screen, the jobs due soon (overdue
too, `upcomingJobs`) can be dragged onto anyone's line; temps are rows of their own ("Temp 1",
"Temp 2", renamed once their names are known; owner request 2026-12-21, Trello card 64). It is
filled in from the last sheet kept (whoever was taken off stays off), the week's crew, each
operator's usual machine (`usualMachines`: most days booked in 13 weeks, else most weeks
crewed in 26) and the day's plan; every line can be typed over or have its machine dragged to
another line. It is kept on the server, one per day (`dailyTasks`, `saveDailyTasks`), and
never changes the plan or the crew (the old system has nothing like it).

**Lanes** is the planning board's default layout, beside the week-by-day **Calendar**: a column
per planning resource, Trello style, holding every step planned on it from four weeks back to
about two months ahead, earliest day first and in each day's run order. Where a card is dropped
in a lane doesn't say which day it should run, so a drop asks for the day (suggesting the day of
the cards it landed among, with the line's next working days and their hours); the card keeps
the place it was dropped when that day is kept. The old system has only the calendar. The team
asked for it on 2026-12-18, to plan each machine as a list ordered by when the work is needed.
The Jumbo's sizes (JSP, JMP, JLP) and the AOPACK's (AOS, AOM, AOL) came over as separate
machines with no shared line, so each showed up to three times; migration
`20270131000000_jumbo_aopack_planning_lines.sql` puts them on one line each (JSP, AOL), as the
crew roster had planned.

**On order** is a second view on the planning page: the purchase order lines for board, rolls
and bought-in parts that haven't all come in, the job each is for, and which jobs are planned to
run before their stock is due. A line leaves it when it is received in full, closed or
cancelled. **Hide jobs waiting for stock** on the board's toolbar (off by default) leaves the
cards of jobs not started that wait for such a line off the board and the drawer, and says how
many; their hours still count in every total, so a full day never looks free. The old system's
board has neither. The team asked for it on 2026-12-16, to plan around stock that isn't here
yet. `StockOnOrderRepo.ts` says which lines and jobs count.

Why: the due date is not a plan. Planners pull most jobs off the date the old system sets
([02-production-planning.md](functional/02-production-planning.md) 3.2), so a date set
automatically only hides which jobs nobody has planned yet. Saving one job at a time means two planners never overwrite each other's board, and the
crew roster is what the floor plans the week around (it was kept in a separate planner app
before). Jobs imported from the old system keep their planned dates. Migration
`20261217000200_planning_crew.sql`; `JobFactory`, `WorksOrderRepo.move`, `CrewRepo`.

**No speed set.** Machines came over from the old system with no run speed, setup, crew or rates,
so their runs count no hours in the plan and cost nothing. RL One does not make speeds up: the
planning board, the job's page and Setup > Machines name the machines and lead to where the
speed is set.

**Move steps** moves a machine's steps, from a day on, to another machine or day in one save
(`applyPlanMoves`), as when it breaks down; the old system moves jobs one at a time. **At risk**
under the board and on the dashboard lists the jobs that will be late as planned, those that
are, and every order line later than promised (`jobsAtRisk`, the operations brief's own queries).
Both late lists include the order lines no job is making: bought in, from stock, or made and not
shipped. One will be late when its PO is expected after the line is due.

A bulk move (Move steps, Overdue steps, What if) can be undone (`undoPlanMoves`), as long as nobody
has touched its steps since. The old system has no undo.

**Goods due after the run.** A step planned before its board is due in, or before work is back from
a supplier, is red on the board and listed in At risk, and Production is told when a PO's new date
causes it ([notifications.md](notifications.md)). Whoever buys the board is told too: Board to order
warns under a due date after the day the job runs, and the PO's line names that day until the board
is in. Nothing is moved: the planner decides whether to
wait, chase the supplier or run from other stock.

**Finished steps and hours.** A step done this week stays on the board, marked done, after the ones
still to do. **Hours** sets the crew-hours planned for each machine and day beside those booked.
Planned is the plan as it stands now, not as it stood that morning: a step moved to Thursday counts
on Thursday. The old system shows neither.

### A job whose order has shipped is off the plan

An order can ship in full from stock while its job is still open. The old system keeps such a job on
the plan until somebody completes it. RL One takes it off the planning board, its totals and its
overdue steps by itself, as there is nothing left to make, and lists the jobs on Planning and
Production so several can be completed at once. It does not complete them: the count, the board held
and any leftovers are somebody's to confirm. The tablets still list it, last and marked as shipped,
because an operator may have to finish or close it. A job that makes goods again for a return or a
complaint stays on the plan, as does one with a timer running (`shippedOut.ts`).

## A job can be put on hold

**The old system** has no hold on a job.

**RL One** holds a job with a reason (`holdWorksOrder`, `releaseWorksOrder`). While it is held no
setup or run starts or resumes on the tablets, which show the reason; a timer already running
carries on until it is stopped, and downtime can be timed. The job keeps its place in the plan, so its
hours still count and releasing it changes nothing else. The office can still book on it by hand.
Completing the job ends the hold. **Ready to run only** on the planning board leaves off jobs on hold,
short of board, or waiting for a die, plates or ink. A job's CAD has a mark of its own, which leaves
nothing off ("A job's CAD is marked ready", below).

Why: nothing stopped the floor starting a job the office knew was not ready. Migration
`20270210072031_job_hold.sql`; `WorksOrderRepo.hold`, `TimerService`.

## A job's CAD is marked ready

**The old system** keeps nothing about a job's CAD.

**RL One** has a **CAD ready** mark on the job, with who set it and when. Anyone who may edit quotes
or production sets it or takes it off (`setJobCadReady`). It shows on the job, on its cards on the
planning board and in the board's CSV. A job split off keeps it; giving the job another item clears
it. It blocks nothing: a job not marked still plans, starts and passes **Ready to run only**.

Decided 2026-12-30 (owner delegated the choice): a mark and not a gate, because the quote files
already treat a CAD as pending, done or not needed. Requiring it would stop the jobs that need none. Migration `20270212093109_cad_ready_tooling_keep_due_dates.sql`;
`WorksOrderRepo.setCadReady`, `apps/web/src/components/production/cad-ready.tsx`.

## Current and later steps

**The old system** shows an order on its Works Order Plan board once, with its next machine. Its
machine lists (the work-to list, Jobs By Machine) show every operation not yet booked, with
nothing to say which can run now beyond a loaded quantity of 0.

**RL One** says on every machine's screen and list which step of the job it is ("2/3") and
whether it is the **current step** or a later one, and then which step it waits for. A job of one
step says nothing. Nothing is stored: `JobStep` is worked out as the jobs are read
(`stepSql.ts`), so a booking, a tick, a reopened step, a correction or a changed route shows at
once on the planning board and drawer, the tablets, the work-to list, the daily tasks sheet, the CSV,
Arrears, the job page and Bookings.

- A step is **done** when it is ticked complete or its planned quantity is all booked, scrap
  included (980 good and 20 scrap of 1,000 leaves nothing to run). Booking all of a step does
  not tick it (only the last step ticks itself), but the next one has everything it waits for. Such a step reads "All booked" until it is ticked.
- A step **waits** for the nearest earlier one of its job not done, outwork included. The first
  step, in route order, that waits for nothing is the **current** one.
- A step that was booked or timed (a timer stopped for now counts) while an earlier one is still
  going is **in progress**, not waiting: steps may overlap. The earlier one stays current.
- A laminated box's sleeve and outer are made side by side, so each has a current step. They meet
  at the first outer step after the sleeve's last one (the laminator), which waits for both. An
  outer step placed after the sleeve's in the route is taken to need the sleeve. The flag
  "Before previous op" follows the same rule.
- A step ticked out of turn does not skip the ones before it: the earlier one stays current until
  it is booked or ticked, and the steps after keep waiting for it.
- It is a guide. A later step can still be planned, started and booked.

The job lists' **Next machine** is where the same rule puts the job.

Why: RL One's board has a card for every step, because each is planned on its own. They all
looked alike, so the planner and the floor could not tell the work that was ready from work still
to come (production team, 2026-12-17).

## A job's steps can be reordered

**The old system** has no move on a job's routing: a step in the wrong place is deleted and added
again with another sequence number (Job Status `PCKt024`, routing maintenance `PCKt001ejx`).

**RL One** moves it, by drag and drop or **Move up** / **Move down** on the job's Route panel
(`reorderJobOperations`, `reorder.ts`). The whole order is sent with the order the person was
looking at, and is refused if the steps have changed since.

- A step ticked complete, booked, timed (a timer stopped for now counts), or sent to or back from
  its supplier stays where it is with the steps before it, and nothing goes ahead of it.
- Steps on purchase orders keep their order among themselves. Others can pass one until its work
  is sent, as deleting and adding them there would.
- A laminated box keeps an outer step after its sleeve's last one, so something waits for the
  sleeve ("Current and later steps").
- The steps that changed place share out the planned days they had, earliest first. A step left
  before the one ahead of it, or before the day a supplier's work is due back, moves later, as when
  a step is planned by hand. A locked day stays: a step put ahead of it is brought forward, and the
  order is refused when it can't be. A step that changed day joins the end of that day's run order.
- Only the moved step takes a new number, so the rest match the printed job sheet; when there is
  no number free between its neighbours the steps from there on are numbered afresh.
- The current step, the last step (which completes the job) and what is loaded on each step are
  worked out from the order as they are read, so they follow by themselves. Board is issued to
  the job, not to a step, and is not touched.

Why: staff asked, after having to delete and add steps put in the wrong place (2026-12-17).

## A job step's figures are changed without re-planning the job

**The old system** changes one step of a job on Maintain Works Operation (`PCKt001ejx`): its
operation code, setup in hours and minutes, run speed, crew, cost centre and stock unit. Every
save re-plans the whole job's dates, with no way to skip it.

**RL One** has **Edit step** on the job's step menu (`updateJobOperation`): operation code, setup
in minutes, run speed and crew.

- The step keeps its planned day. Its hours on the job, the planning board and the suggested days
  are worked out from the step as they are read, so they follow.
- It is offered until work starts on the step (nothing booked, not ticked complete), like
  **Change machine** and Setup > Machines' update of open jobs, and the server refuses it after:
  booked time is costed with the step's crew and speed, so a change after that would re-cost
  work already done.
- An operation a supplier does is not in the list: **Send to a supplier** sends a step out
  ("Outwork").
- The operation does not change while a timer runs on the step, since the timer started under
  the old operation's rules (timed at all, timed beside other jobs).
- A job step has no cost centre or stock unit of its own.

Why: the functional review asks for the routing editor "without the forced re-plan"
(docs/functional/02-production-planning.md, 2.4); the planner moves days on the planning board.

## Pallet labels fold into the pallet and carry no barcode

**The old system** prints a pallet label (`PCKp007`) with a barcode for scanning the pallet,
filling the label from top to bottom, on a 4 x 6 inch label.

**RL One** prints each label on a US Letter page from a regular office printer, one to a page:
the label is laid out at 4 x 6 inches (as the screen shows it) and printed 1.7 times larger,
6.8 x 10.2 inches. Its top quarter (about 2.5 inches on paper) is left blank, with a dashed
fold line, and it prints no barcode. A pallet in stock has its pallet number in large plain
figures, to type into Move a pallet on the Forklift screen; a label printed ahead of production
has no number yet. A regular label carries R&L Packaging's logo; a blind
label carries none, nor a "Customer" heading over the customer's name. Everything prints
large and bold, to read from a forklift and through shrink wrap: the pallet count ("1 of 4"),
the customer and the customer PO, and in a box at the bottom the product with its size and
the quantity, centred. A bundled product shows its whole
bundles under the quantity ("32 bundles of 25"); a pallet that is not whole bundles shows no
count.
The old system's customer-specific label formats (`labeltype`) are not built: the regular and
blind labels are the only two.

Why: the floor folds the top of the label over and tucks it into the stack of material, so
printing there is wasted, and nothing at RL Packaging scans pallets today (owner decision,
2026-12-14). If scanning starts, the barcode goes back. A **load tag** for a pallet no job made
(`/stock/load-tags`: bought in, counted, adjusted or typed by hand) is the same label, and can carry
a Code 128 barcode of the pallet number, or of the item when typed: off until ticked, for the odd
customer or warehouse that scans. RL Packaging prints labels on regular
office printers, not a label printer (go-live questionnaire E6, 2026-12-14), so a label fills
a letter page instead of needing cutting down, and nothing sends ZPL. The owner needs RL's standard
label and a generic one; customer formats may come later, and most customers that need their
own label send it once the order is complete (go-live questionnaire E5, 2026-12-14). `PalletLabelPdf` in
`apps/web/src/components/production/pdf/pallet-labels-pdf.tsx`.

## Pallet labels print the customer PO as big as the quantity

**Pallet labels print the customer PO as big as the quantity.** The PO moves into the centred box at the quantity's size, on up to four lines, so it reads from a distance and through shrink wrap. The quantity never prints smaller than before.

A long PO breaks at its dashes. The smaller details above the box (item, job, order, the
address) shrink to make room, so the label always fits its one page; only a PO too long for
four lines across the label prints smaller than the quantity. Code:
`fitPalletLabel` in `apps/web/src/components/production/pdf/fit.tsx`.

## Production tags fold over the product

**Production tags fold over the product.** The old tag fills the whole sheet. RL One's production tag leaves the same blank 1.5-inch flap at the top as the pallet label, with a dashed fold line, so the floor folds both over the load the same way. Below the fold, the next machine, the quantity and the job number are set as large as the space allows so they read from a forklift. The striped band is slimmer and the smaller facts are tighter. Every piece of information the old tag carried is still there, and the barcode is the same size.

Each tag is one US Letter page. Code: `ProductionTagPdf` in
`apps/web/src/components/production/pdf/production-tag-pdf.tsx`.

## Over-despatch is held to the over/under %

**The old system** refuses a despatch above the line's free finished stock unless staff confirm
"Despatch Excess Stock to Customer" (`excessstock=Y`), and then takes any quantity.

**RL One** lets a despatch line ship more than is outstanding, without a confirmation, as long
as the line's total despatched stays within its order quantity plus the over/under % (the
quoting setting `overUnderPct`, 10%, the same figure the order acknowledgement quotes to the
customer). More is refused with `OverShipment`, and the despatch screen says how much the line
can still take. Stock must still be on the pallets. A line flagged
**Exact quantity** takes no allowance: it ships no more than ordered, and the acknowledgement says
so for that line instead of quoting the %. There is no other
per-customer or per-order percentage.

Why: the owner said a line can ship more than ordered "up to the over/under %", 10% (go-live
questionnaire D4, 2026-12-14). One number set once keeps it simple; a per-customer override can
come later if a customer agrees different terms. `DespatchService.create`.

## Blind despatch notes are saved on the despatch

**The old system** has a "No Company Details?" tick (`nocompanyadd`) on Despatch By Customer that
prints the bill of lading without the company's details.

**RL One** keeps a `blind` flag on the despatch, ticked when the despatch is created or later
with "Blind (no RL Packaging)" on its print page, the same words as on the pallet label page.
A blind note is titled "Packing slip" and leaves off R&L Packaging's logo and name, the
customer's account address, our invoice, account, order, job and part numbers, pallet ids and
the barcode; it keeps the note number and date, the ship-to address, the customer's PO and
references, quantities, carrier and the signature boxes. Only a despatch to a delivery address
with a name can be blind: the server refuses one to the account address or to an unnamed
delivery address, and the note never falls back to the customer's name or account address for
the consignee.

A delivery address can be marked **Always ship blind**, and a delivery tagged blind on the delivery
board: their BOLs start blind, and staff can untick one. A carrier's blind BOL also leaves out who the freight is billed to and the declared value.

Why: RL Packaging ships goods on customers' behalf (go-live questionnaire D7, 2026-12-14). A
blind pallet label is chosen at print time because a job's labels are printed before anyone
knows how it ships; a despatch note is reprinted later by other people, so the choice is saved
with the despatch so that a reprint never puts RL Packaging's name on a blind shipment. The
customer's own name is left off too, since the end customer receiving the goods may not know
who the customer buys from; the customer's PO identifies the order to them. Migration
`20261220920000_despatch_blind_and_proofs.sql`; `apps/web/src/components/despatch/bol-copy.ts` and
`pdf/bol-pdf.tsx`. The blind PDF's metadata (author, creator, producer) is left empty and its
file is named "Packing slip <no>", so nothing in the file names RL Packaging either.

## Closing a line short, and a missing PO, while shipping

**The old system** lets the shipper tick any line complete on the despatch row (`PCKt009`,
`PCKt004`), and type over its customer PO, which saves on the order line.

**RL One** asks when less ships than the line owes, and does not ship until it is answered: the
rest will follow (it says what will bring it: stock, an open job, a PO, or nothing yet), or the line
closes short. Neither is picked for the shipper. It does not ask while
other call-offs of the line are still to deliver, which closing it would drop; the server refuses
that too. A line left open can be closed later from its menu on the order (**Close the rest
short…**, `closeOrderLineShort`), which ends its job as cancelling the line would, keeps the quantity
ordered, and records it in the line's history, as closing it on the BOL does (`recordClosedShort`).
A line closed short says so wherever it would read Complete or 100% shipped ("100 of 125 shipped,
closed short"), and the customer's page says that no more is to come. While a line is open with nothing in stock and nothing
coming, the customer's page says "To be confirmed" for the rest, not the line's due date. The shipper can type a customer PO only on a line that has none; one it has is changed on
the order, by someone who may edit orders. The PO is saved on the order line in the shipment's
own transaction, so the BOL and its invoice carry it, and on the order as well when it is the
only line, so the order list finds it. On a draft it is saved at once and stays
if the draft is cancelled, because it is the order's fact, not the draft's. The draft keeps what was
said of the rest too (`restFollows`), so confirming it shows that answer, to change if need be, and
asks only when nobody has said.

Why: a run often comes out a little short, and the line would stay open and owed until somebody
amended the order. As a tick it was missed, and the order stayed open by accident. A missing PO is found when the goods go out, but overwriting one on file
would change what sales agreed with the customer. `fillCustomerPo`
(`apps/server/src/despatch/fillCustomerPo.ts`), `completeLine` on the despatch and draft lines.

## Despatch narrative starts empty

**The old system** pre-fills a new despatch's narrative from the customer, so the customer's
standing text prints on the despatch note.

**RL One** prints the customer's standing delivery instructions on every BOL anyway (under
"Delivery"), and the despatch dialog shows them above the notes box. The narrative ("Notes")
starts empty and holds only what is particular to this despatch, so the instructions never
print twice.

Why: RL One already carries the customer's delivery instructions onto every BOL, which is
what the pre-fill was for. If the owner wants a separate customer narrative that staff edit
per despatch, it needs a field of its own on the customer. `create-despatch-dialog.tsx`.

## Despatch history weight is the despatch's, shared by quantity

**The old system** shows despatch history by value or by weight (`valueorweight`).

**RL One** records weight on the despatch, not per item, so the history's weight for a line is
its share of the despatch's net weight (gross when no net was keyed) by quantity; a despatch
with no weight shows none. A line's on-time result is early, on time or late against its due
date (a call-off instalment's own date), and the history's on-time share counts early and on
time together, as the morning numbers do. It goes by the day the customer took the goods, and
counts only once that is recorded, where the old system only knows the ship date. A carrier's load
counts by its ship date, as nobody tells us when it arrives. One refused, out on our truck or not gone
yet is not on time ([sales.md](sales.md#moved-dates)).

Why: specs carry no weight per box, and staff key the consignment's weight when they despatch.
`DespatchHistory.list`.

## Proof of delivery is kept with the despatch

**The old system** keeps no proof of delivery: the signed bill of lading stays on paper.

**RL One** stores one signed proof of delivery per despatch note: a PDF scan or a photo (JPEG,
PNG or WebP, up to 5 MB; large photos are shrunk in the browser first), with who uploaded it
and when. A later upload replaces it. The despatch notes list filters to confirmed despatches
still missing one. A signed copy that stays on paper can be marked **Signed copy on file** instead, and
a load that was refused or came back needs none ([transport.md](transport.md), "Signed copies still
missing").

Why: the owner wants signed proof of delivery stored in RL One (go-live questionnaire D6,
2026-12-14). The files lived in Postgres at first; they are now kept in the R2 bucket that came
with files on records ([attachments.md](attachments.md), "Storage"). Migration
`20261220920000_despatch_blind_and_proofs.sql`.

## Draft despatch notes can be cancelled, and hold their lines

**The old system** saves a draft despatch note from the Despatch By Customer layout (PCKt027) and
confirms it by reopening that screen on the draft (PCKt028). No screen deletes a draft, and
nothing stops the same line going on two drafts.

**RL One** keeps drafts in their own table, numbered D1 on, apart from BOLs and invoices. A
draft is cancelled with a reason when it is not wanted. An order line (or one call-off
instalment of it) is on one open draft at a time, so the warehouse never picks it twice.
Confirming runs `createDespatch` on the draft, so it gets every check a new despatch gets.

Why: a draft that can't be removed would sit on the delivery requirements' "despatch not
confirmed" report forever, and two drafts of one line would pick its goods twice. Migration
`20270101010000_draft_despatches.sql`; [despatch-drafts.md](despatch-drafts.md).

## Drop-ship despatches take no stock

**The old system** lists back-to-back despatches on their own screens (PCKt018b/bc/bd). Whether
they issue stock or ship straight from the supplier is not recorded (docs/functional,
"Back-to-back orders").

**RL One** despatches a back-to-back line from the ordinary despatch screen. When its PO
delivers to the customer, the line can be marked to ship direct from the supplier: it takes no
stock off pallets, and the BOL and invoice are raised as for any despatch. A back-to-back PO
delivered to us is received into stock and despatched from it like anything else.

A back-to-back PO set to deliver to the customer goes where its sales order goes: the order's
delivery address, or the account's own address when the order has none (the old `delseq` with
`podeladdress` D, a flag on the PO and not an address of its own). It is chosen when the
back-to-back order is entered, or later with Edit on the PO (the old system offers it only when
the order is entered, on PCKt018's header and the bought-in Create Order, never on the PO
afterwards; its Create Order board section offers it for a job's board PO too, which RL One
does not: see the PCKt005 gap in the tracker). The PO follows its order: point the order at
another address and the PO page and the printed PO give the new one, the name and address
without the customer's phone number or contact. One already sent says so ("A sent PO says when
its address moves").

Why: one despatch screen for everything that ships, and drop-ship without receiving stock RL
never held (docs/quote-to-invoice-gaps.md 5.9). The PO line stays open until it is received
or completed on the PO, as before.

## A sent PO says when its address moves

**The old system** locks a board order once it is printed. Nothing in our notes on it says that it
notices an address that moves after a PO has gone out.

**RL One** keeps the customer's address each PO was sent with, as the supplier had it: name and
address, without the phone number and contact it never prints. An open PO that would now give
another says **Changed since sent**, with both addresses, until it is sent or marked as sent again,
or goes back to where it was. Saving the new address says which POs it concerns, whichever way it
changes: the order's **Deliver to**, a line's **Ship to**, its customer, a BOL or draft BOL that
moves its orders, the delivery address itself, the customer's own address, or a merge of two
customers. The order's page says so too for as long as it is so. Nothing is sent to the supplier by
itself, and the order can still be moved: somebody has to call them.

A PO sent before this kept no address, so it says nothing of one. Call-offs have no address of
their own, and a trip's stop has no effect on a PO. Any difference counts, a spelling put right
included.

Why: an order moved to another town after its PO was sent saved without a word and the PO still said
**Sent**, while the supplier had the old address on paper. Migration
`20270214094037_po_sent_address.sql`; `apps/server/src/purchasing/sendState.ts`.

## A drop-ship bills what the supplier delivered

**The old system** bills a back-to-back despatch for the quantity keyed on it, whatever the supplier
sent.

**RL One** lowers the pending invoice to what was received once the supplier's PO line is closed short,
with an amendment that says so, and asks for a credit when the invoice was already issued. It only warns
while the PO is open, because the rest may still come. Shipping direct on a PO that was never sent asks
for a tick that the supplier has the order.

Why: a drop-ship received short was billed in full, twice in one week of testing. `billArrived.ts`,
[transport.md](transport.md) ("Shipped direct").

## A drop-shipped PO is received without stock

**The old system** closes a PO line by receiving it, which puts the goods into stock, or by
completing it by hand, which leaves no receipt. Neither fits goods the supplier took straight to the
customer.

**RL One** receives a PO that delivers to the customer as **Delivered straight to the customer**
(`receiveGoods` with `directToCustomer`). The receipt closes the lines and is there for the
supplier's invoice to be matched to, but makes no pallets and values no stock. The BOL's page offers
it while the PO is still open. It is refused on a PO that delivers to us. As it adds no stock, whoever
keeps the PO (`purchasing.edit`, so the Order desk) may record it as well as whoever receives goods,
and cancel it with a reason (required for this kind of receipt only). Any other receipt is cancelled
by whoever receives goods. How supplier invoices are matched is unchanged and stays with the owner
(questionnaire A5).

Why: the audit of 2026-12-29 found drop-shipped POs either left on the late list or closed "short",
which asked the buyer to chase goods the customer already had. Migration
`20270212135123_office_follow_ups.sql`; `PurchasingRepo.receiveGoods`.

## A late PO goes by the supplier's last date

**The old system** has one due date on a PO line, and its chase list (`PCKe011`) goes by it.

**RL One** locks the due date once the PO is sent and keeps the supplier's later date as the line's
ETA (Expected deliveries). The chase list, the overdue and due-today queues, the order's page and
the customer's status page all go by the ETA, else the due date (`EXPECTED_ON`). Supplier on-time
still measures against the due date.

Why: a buyer who had just been given a new date kept seeing the line as overdue, and the order it
was for never learned of it. `apps/server/src/purchasing/expectedOn.ts`.

## Customer returns are recorded against the despatch

**The old system** has no customer return. A credit note (PCKt013) has a "Return Goods" tick
that puts the credited quantity back to a bin; nothing records why the goods came back,
whether they were thrown away, or that the order still owes them (docs/functional,
"Create Manual Credit").

**RL One** records a return on the BOL the goods went out on (`recordCustomerReturn`): which
lines and how many, a reason from a list with notes, and for each line whether it goes back
into stock or is scrapped. Restocked goods come back on a new pallet per line, free of any
job, at what the despatched pallets cost (a drop-shipped line at its invoice line's cost),
with a label printed with the returns note. Scrapped goods add no stock and are recorded as a
loss at that cost. The return can reopen the order lines, taking what came back off their
despatched quantity so it ships again. It is credited by a credit note raised from it (the
returned lines at the invoiced price, against the BOL's issued invoice) or by linking one
raised by hand. While that invoice is not issued yet, what came back is taken off it instead, with
why, which settles the return until the invoice bills the goods again. A BOL with a return can no longer be cancelled,
unless the return is.

Why: the stock, the order and the money each need to know what came back
(docs/quote-to-invoice-gaps.md 5.10). The credit note's own "Back in stock" answer (once a tick) stays
for credits with no BOL, such as manual invoices, and for goods whose order needs nothing more. What
has come back of a BOL's line is counted once for both (`apps/server/src/shared/GoodsBack.ts`): its
returns, and the credit notes that took goods back, into stock or to scrap. Neither takes back more
than shipped, and both restock at what the goods cost when they left. While a return waits for its
credit, a credit note on the same line can't say the goods came back, as they are most likely the
same boxes; and a credit note that said so can't be linked to a return.

**Goods to make again.** Scrapped goods the customer still wants need a job. The return offers to
raise it (`makeReturnReplacements`), and it makes them for the order line they came back from. The
old system has staff enter the redo as an order of its own, tied to nothing.

## A return keyed by mistake is cancelled

**The old system** has no customer return, and no way back from a supplier return (`PCKt001err`)
but a stock adjustment and a new receipt.

**RL One** cancels one, with a reason (`cancelCustomerReturn`, `cancelSupplierReturn`): the stock
it moved goes back where it was, its order or PO line counts the goods again, and a follow-up
still asking the supplier for credit is cleared. The return is kept, marked cancelled, and counts
for nothing, so its BOL or receipt can be returned against again or cancelled. It is refused once
the return has been credited: by a credit note not void, or, for a supplier's, once its follow-up
is cleared, the only record RL One has of the supplier's credit. It is also refused when the goods
have moved on: a customer's restocked goods used or shipped, a reopened line shipped again, or a
supplier's replacement received.

Why: a return locks its BOL or receipt on purpose, so one wrong keystroke locked them for good.

## Complaints are a record of their own

**The old system** has no complaint. What a customer was unhappy with is known only from the
return, the redo order and the credit note, which don't name each other.

**RL One** keeps a complaint (`/complaints`): the customer, the order or BOL, a reason from a list
staff keep on Setup → Code tables, notes, open or closed, and what was done about it. The return, the
redo order or job and the credit note are linked to it. It is only a record: linking changes
nothing on what it links, and closing one checks nothing. It shows on the order, BOL, return and
customer.

It is found by the customer's own PO as well as by our order number, and a return or a redo order can
be started from the complaint, which links it. A redo order is priced like any other order: whether
the customer pays for it is for whoever enters it to say.

A job is a **redo** when it was raised from a return to make scrapped goods again, or when a
complaint links it or the order it is for; a job split off one is one too. **Reports → Redo cost**
gives the material issued to redo jobs by week, the dashboard's morning numbers have this week's
and this month's, and the complaint shows it beside each link. It is material only, at the cost of
the pallets issued, less what came back: labour and outwork are on the job.

Why: the three answers to one complaint sat on three screens with nothing to say they belonged
together (`ComplaintRepo`), and nobody could say what redos cost (`REDO_JOBS` in
`apps/server/src/production/redoSql.ts`, `ProductionReportRepo.redoCosts`).

## Dies and plates are a register of their own

**The old system** keeps a forme (cutting die) and a stereo (printing plate) as part of a spec's
origination record (`PCKt001o`): a reference typed on the spec, with its supplier, cost, sell
price, the invoice it was charged on and when it was last used. The Forme List and Stereo List
(`PCKe021`, `PCKe022`) list those records, one row per spec, so one die used on three specs is
three rows, and "TBD", "On File" or "Shelf 3" often stand in the reference.

**RL One** keeps one record per physical die or plate set: its number, description, type (dies:
flatbed, rotary, Jumbo) or colours (plates), size, number up, maker, location and condition
(good, worn, damaged, retired, with a note). A spec still names its die and plate by number in
`dieRef` and `printRef`, and the register lists the specs whose current version matches. A
retired tool stays on record and frees its number for a remade one.

Why: the owner asked to track each die and plate by number, location and condition, and did
not ask for ownership, linking tooling to specs, charging for it or tooling purchase orders
(go-live questionnaire Q8). The questions a register answers (where is this die, is it fit to
run) are about the tool, not the spec. Migration `20261218000000_tooling.sql`.

## Dies and plates have their own PO

**The old system** buys a forme (cutting die) or stereo (print plates) on a sundries PO, by
description, with nothing tying the line to the origination record; the die or plate's cost and
sell price are typed on the spec's origination record (`PCKt001o`) by hand, and the Forme and
Stereo Lists are kept up by hand.

**RL One** has a **Tooling** PO type. A line buys one die or plate set: a new one (its number,
die type or colours) or a replacement or spare of one in the register, for the items it lists.
Receiving the line adds the tool to the register (or renews the one it names) and sets the items'
die or print reference to it. A quote's **New die needed** and **New print plate needed** ticks
propose the tooling on **Tooling to order** when the quote is converted, the way Board to order
proposes board; nothing is ordered until someone raises the PO, and a proposal can be dismissed.
The files sent to the maker (CADs, artwork) are the PO's files; receiving a line puts them on the
tool (see "CAD revisions follow the tool"). The PO and the register show the line's cost next to the charge billed to the customer for
it (the quote's die or plate one-time charge), with the difference. A job whose item waits on
tooling shows it on the job page, the jobs list and planning cards, and Waiting on you counts
tooling to order and tooling POs not sent.

A new die can have its number before it is bought (staff, December 2026), so a number does not mean
the die is there: the quote's cost says that. A quote with both bills the die, puts the number on
the item and still proposes the die, with its number, on Tooling to order.

Why: the owner asked for it (Trello card 69, "Tooling POs: steel dies and print plates"),
extending the register in "Dies and plates are a register of their own". Choices made where the
card left it open: the files were kept on the PO and shown on the tool (since Trello card 114
they are copied onto the tool when it arrives, and a re-ordered die still keeps every set of
drawings it was made from, older ones marked old); cancelling a receipt does not undo
the register update (the tool is there, or the receipt would not have been booked); and the
charge is what the converted quote billed, so a tool bought without a quote shows no charge.
Migration `20270204160000_tooling_purchase_orders.sql`; `apps/server/src/tooling/toolingLines.ts`.

## Ink is stocked

**The old system** buys ink on a sundries PO by description ("PART NOT STOCKED"), with nothing
tying it to the stereos or jobs that print with it, so a shortage is found at the press. Specs
carry colour names for costing only.

**RL One** stocks each ink colour as a part (kind other, with an `ink_parts` row): **stock ink**,
kept above a minimum (GCMI 90 Black, GCMI 74 Red, GCMI 25 Green, Reflex Blue and Grey are added
with no minimum, price or supplier), or **customer ink**, bought for one customer's items as their
jobs need it. Each colour of a print plate links to an ink, so every job knows its inks. An ink
whose free stock and what is on order do not cover the open jobs still to print with it is on
**Ink to order** and flagged on the job ("Ink to order", or "Ink on order" until it is in) in
planning, the jobs list, the job page and the tablet; stock ink below its minimum is on Ink to
order and the minimum stock list. Ink to order raises a sundry PO at the supplier's price on file
(a sundry line for any stocked part now takes the price on file); goods in puts it in stock; ink
used is booked against the job (a material issue), so stock comes down and the job's Material
cost includes it. A new ink is customer ink in litres, bought in 20 litre pails (Trello card
"make the ink default customer ink and measured in liters"): Stock, Ink shows stock as pails and
Ink to order proposes whole pails, raised on the PO in litres; an ink can be set to pounds or
kilograms instead.

Ink used on a job is a guess, so on hand drifts from the shelf. Ink to order lets staff count any
ink in full pails and a part pail (or in its unit), and the count replaces on hand there and then,
with the proposal updated (Trello card "Ink to order: create an adjustable PO from the
suggestions, and correct on-hand ink on the same screen"). The old system has no ink stock to
count; RL One keeps each count (`ink_counts`, with the old and new amounts, who and when), makes
the difference a stock adjustment in the ledger, never re-costs jobs, and flags inks not counted
in 30 days (Setup, Company). An ink with no supplier takes the supplier it is first ordered from.

Why: the owner asked for it (Trello card "Ink: stock tracking and ordering"). Choices made where
the card left it open: ink POs are sundry POs (how ink is bought today) rather than a new PO type;
a job needs an ink until some of it is booked against the job; and without a usual amount per job
any ink on hand covers a job, so the shortage check works before anyone knows how much a job
takes. Migration `20270206100000_ink_stock.sql`; `apps/server/src/stock/inkSql.ts`, `InkRepo`.

## Empty pallets are stocked

**The old system** keeps pallet types as a code table (Maintain Pallet Types, `PCKm030`): a code,
a description and a weight. It keeps no stock of empty pallets; they are bought on a sundry PO by
description. Its import brought each size twice ("4048" from the code table, "40 x 48" from the
items).

**RL One** keeps one code per size and stocks the sizes RL keeps (Trello card 110,
docs/empty-pallets.md). A stocked size is a part (kind other, with an `empty_pallet_sizes` row)
with a supplier, a cost on file, a minimum and a usual order quantity, so it has on hand, on order,
goods in, the stock audit and the valuation as any part does. Staff type a new count over on hand
on **Stock, Empty pallets** (an adjustment with who and when, the old and new amounts shown on the
row); booking finished goods onto pallets takes one empty pallet of the pallet's size (else the
item's) off for each pallet booked (`pallet_use`), and reversing the booking puts them back;
**Add reused** adds pallets kept from deliveries at no cost (`pallet_reuse`); **Take off** takes off
broken pallets or pallets used otherwise, with the reason. **Pallets to order** proposes what open
jobs need plus the minimum, less on hand and on order, at least the usual order, raised as one
sundry PO per supplier.

Why: Mike asked for it, and agreed to the plan (Trello card 110). Choices made where the card left
it open: a stocked size is an ordinary part, so receiving its PO needs nothing new; usage never
takes a count below 0, since a count that was low is put right at the next weekly count rather
than refusing a booking; an upward count is valued at the cost on file and reused pallets at $0;
a job's pallets are its quantity not yet booked over its item's pallet quantity, rounded up, or 1
when the item has none. Duplicate codes are merged on the description with spaces and case
ignored, keeping the code that reads as its description; the others are retired, and the
old-system import merges them again after each load (`merge_pallet_type_duplicates()`). Only
sizes written as two numbers are stocked to begin with: Any, Own, CHEP and custom sizes are not
RL's stock. Migration `20270209171350_empty_pallets.sql`; `EmptyPalletRepo`,
`apps/server/src/shared/EmptyPalletUse.ts`.

## Chipboard rolls are bought by weight

**The old system** buys board as sheets: a board PO line is a board size priced per 1000 ft²
(MSF), and stock is counted in sheets.

**RL One** also stocks chipboard rolls: a roll part has a width and a basis weight (lb per
MSF), its stock is held in pounds (one pallet per roll, weighed in at goods in), and a roll PO
line is priced per ton of 2,000 lb. Every roll quantity shows as tons, pounds, MSF and linear
feet. A won chipboard partition quote, or its spec, raises the roll PO in one action.

Why: RL Packaging orders chipboard rolls in tons for stock and uses them for any job (owner,
go-live questionnaire Q11); the floor needs linear feet and costing needs MSF. Migration
`20261218250000_chipboard_rolls.sql`; `RollPurchasing`, `packages/domain/src/Roll.ts`;
docs/quoting.md, "Chipboard rolls".

## Prospects become customers at their first purchase order

**The old system** converts a prospect with one button ("Convert To a Live Customer - Are You
Sure?"), optionally under a new code, and checks nothing first. It keeps no record of the new
customer form or credit application, and Home/Export, Cash Account and Apply Delivery Charge
are bare flags with more flags beside them (FSC, consignment, OTIF, GS1 and others).

**RL One** records, on the prospect, the date the new customer form and the credit application
came in and who recorded each (`recordOnboardingCheck`). `convertProspect` converts the account
under its own or a new code in one step; while either check is missing it refuses with
`ProspectChecksMissing`, and staff can convert anyway with `overrideMissingChecks`, which the
account then shows ("Converted without all checks", with who converted it and when). Only the
three flags the owner uses are kept: home or export, cash account and apply delivery charge.
They carry over on conversion and are shown, not acted on: a cash account is badged on the
account and its orders, but what it changes on despatch and invoicing, and how a delivery
charge is worked out, are still open (questionnaire A14, D3).

Why: the owner said a prospect becomes a customer at its first purchase order, which "usually
happens with new customer form and credit app" (go-live questionnaire S3, 2026-12-14), and
named the three flags actually used (S7). "Usually" reads as a warning with an explicit
override rather than a hard stop. Conversion is a button on the prospect, and a step in entering
its first order and in converting its quote with an order: those wait until it is done. The old-system import does not
carry the three flags (the connector's `get_customer` and `get_prospect` do not return them),
so imported accounts start as home, not cash, no delivery charge. Migration
`20261219130000_customer_flags_onboarding.sql`.

## Pipeline stage

**The old system** has no sales pipeline. A prospect is an account with a prospect flag; how
far sales has got with it lived in a Notion database (R&L Pipeline's Sales CRM), with a status
per company (Available, Lead, Qualified, Quoted, Follow Up, Not a Fit, Lost, Owned), an account
holder, a contact name, a last contact date and a page of dated notes.

**RL One** gives each account a **Stage** (`Customer.pipelineStage`): lead, qualified, quoted,
follow up, not a fit or lost, or none. It is set on Edit, shown on the account, and is a column,
filter and sort on the Customers list (`pageCustomers` `pipelineStages`). Converting a prospect
clears it: an order ends the pipeline. Notion's data is brought in once by `pnpm import:notion`
([notion-import.md](notion-import.md)): Available becomes Lead with no rep, Owned is a customer
with no stage, the account holder is the rep, the dated notes are logged contacts, and what has no
field (background, action items, website, a second account holder) goes in the account notes.

Why: the owner chose to move the CRM into RL One with a Stage field (2026-12-29) rather than
fold the stage into existing fields, so sales keeps working the pipeline in one place. Expected
close and estimated value are not fields: Notion had one and none of them. Migration
`20270209204858_pipeline_stage.sql`.

## Production reports are screens over the bookings

**The old system** runs the Production Report (`PCKp073`), Production Efficiency (`WIPp028`) and
Production Valuation (`PCKp063`) through Print into a spool file: a CSV or a PDF with a fixed
layout, area in square metres. A booking amended later changes the figures of whatever day the
amendment was keyed.

**RL One** shows each as a staff screen (Reports in the sidebar) that filters by date range
and machine (efficiency also by cost centre), groups the rows with subtotals (by day,
machine, operator or job), prints landscape from the browser and downloads the same rows as
CSV. Area is in square feet and counts every blank in a box (both pieces of a two-piece box,
and a second component's). A correction counts on the day, and under the operator, of the
booking it corrects. Efficiency counts an operation's standard setup once, on its first
booking that was not taken back in full, and shows each machine's working hours from the production calendar as hours
available and the share used. Valuation values setup at one person unless "Full crew in
setup" is ticked, as quoting costs it.

Why: the owner named these three among the reports anyone uses (go-live questionnaire R1,
2026-12-14). RL Packaging buys and prices board in square feet. Counting a correction on its
original day keeps a past week's figures right after it is put straight. `ProductionReportRpcs`
(`packages/domain/src/ProductionReport.ts`), `ProductionReportRepo`,
`apps/web/src/routes/_staff/reports/`; migration
`20261219210000_production_report_indexes.sql`.

## Job margin and gross profit by job

**The old system** has Gross Profit Analysis (`PCKp035`): invoiced sales against total or material
cost by month, rep, account or product. The owner's list of the reports anyone uses (go-live
questionnaire R1, 2026-12-14) left it out, so RL One was not going to have one. On 2026-12-29 the
owner asked for it, by job.

**RL One** works it out for each job, on the job's page (**Margin**) and over a date range (Reports
→ **Gross profit by job**, by customer or rep, with CSV and print), from one set of rules:

- **Sales** are the order line's quantity at its price: what was ordered while some is still to
  ship, and what shipped once the line is complete. Tax, order charges and freight are left out, and
  so are later credit notes: it is the job's margin, not the ledger's.
- **Quoted cost** is the line's cost price, which order entry and quote conversion take from the
  item's costing at the quantity ordered, for the same quantity.
- **Actual cost** is the job's **Cost so far**: material issued at its pallets' cost, labour booked
  at each machine's rate, outwork and sundries received, and its share of the freight, duty and other
  charges on what was bought for it ("Landed cost"). No overhead is added, though the quote's cost may
  hold one, so the two margins differ by it even on a job that ran as quoted.
- A job with no material booked, or whose cost is under half of what was quoted, is flagged on the report
  and its page, and still counted: which costs are missing is for whoever books them to say.
- A cost nobody recorded is shown as unknown, never as nothing: a job with no board issued and no
  time booked would otherwise read as all profit.
- A kit carries its components, in the material it took in; its component jobs, stock jobs, samples
  and make-only lines have no sale and are left out.
- An order line made by several jobs ("A job can be split, and jobs merged") sells once: its first
  job carries the sale and all their costs, and the jobs split from it show no margin. The report
  has the line on the day the last of them is completed.
- US dollar orders count in Canadian dollars at the order's rate, as every other total does.
- The report goes by the day the job was completed, not by invoice date.

It takes `costs.view` to see costs and `prices.view` as well to see a sale or a margin.
`apps/server/src/production/jobProfitSql.ts`, `ProductionReportRepo.jobProfit`,
`apps/web/src/routes/_staff/reports/job-profit.tsx`.

## Sales by rep and the commission base

**The old system** has Valuation By Rep (`PCKp051`): sales, cost and margin per rep by period. The
owner's list of the reports anyone uses (go-live questionnaire R1, 2026-12-14) left it out, so RL
One was not going to have one, and had no commission figures.

Decided 2026-12-30 (owner delegated the choice): **RL One** has Reports → **Sales by rep**
(`salesByRep`), for the invoices dated in a range, by the rep each was issued under ("An issued
invoice keeps the account's details").

- It counts issued and posted invoices before tax, in Canadian dollars at the invoice's rate. A
  credit note is taken off the rep of the invoice it credits, on the credit note's own date.
- The **commission base** leaves out tooling, plates, freight, pallets and tax. A charge that is a charge
  item goes by the item's **Earns no commission** (Setup → Codes), whatever its description says. A
  charge with no item is left out when its description has one of the words on Setup → Document numbers
  (`commission_excluded_words`). A BOL's freight and pallets are always left out, and an item never is.
  Any other charge, such as a rush charge, counts. The report names every line it left out and which rule
  did it. Items whose names had one of the words started ticked
  (`20270212164033_accounting_follow_ups.sql`). Invoice lines billed from an order's charge before then
  were given its item; a manual invoice's older lines had none kept and still go by their words.
- A rep's **Commission %** is on their code in Setup → Codes, and blank shows no commission figure.
  It is read when the report runs, so a new percentage changes past dates too.
- No cost or margin: the commission is on sales.

Who sees it: staff with `periods.close` (Accounts, Manager, Admin), the percentages too. Sales see
margins on quotes, and the order desk issues invoices, but neither sees what each rep is paid.

Why: reps are paid a commission that leaves those charges out, and nothing in RL One could work it
out. Migration `20270211181923_sales_by_rep_commission.sql`;
`apps/server/src/finance/SalesByRepRepo.ts`, `apps/web/src/routes/_staff/reports/sales-by-rep.tsx`.

## A sundry bought for a job adds to its cost

**The old system** lets a job number be typed on any PO line, and adds only material to the job.

**RL One** lets a sundry PO line name a job (**Job** on the line, for something not kept in stock).
What is received on it, at the PO price, adds to that job's cost, beside its outwork: under **Cost
so far**, in its margin and in Gross profit by job (**Outwork and sundries**). It is only a cost: it
holds up no step, is not the job's board, and follows the job when jobs are merged. A line with no
job, or for something stocked, adds to no job; a stocked item's cost reaches a job when it is issued.
The supplier never sees the job, so it can be named or changed on a printed or sent PO without
unlocking it; the PO's history keeps who did. A sundry PO's **Sales order** stays a reference and
adds nothing by itself. Sundry lines brought in from the old system with a job number count too.

Decided 2026-12-30 (owner delegated the choice): job costs were short of everything bought specially
for a job. `apps/server/src/production/outworkSql.ts` (`isSundryLine`), `PurchasingRepo`,
`apps/web/src/components/purchasing/po-line-dialog.tsx`.

## Downtime, waste and OEE

**The old system** records down hours and scrap on each booking, with one reason code per
booking. It reports them as columns of the production reports and lists downtime with its reasons
in a Downtime Report (`PCKp075`, by date range only). It has no OEE.

**RL One** has three more report screens over the bookings, in the same style (date range,
machine, grouping, print, CSV), following the reference app rl-erp:

- **Downtime**: down hours by reason and by machine, biggest first, with the bookings behind
  them. Staff with `costs.view` also see their cost: the hours at the operation's crew times the
  machine's labour rate, plus its fixed rate.
- **Waste**: scrap by machine and by waste reason, with each machine's scrap rate (scrap over
  good plus scrap).
- **OEE by machine**: availability x performance x quality, weighted by planned hours for the
  plant, as rl-erp defines each factor, worked out on RL One's data:
  - Planned hours are the working calendar's hours (not rl-erp's 10-hour shift) on each day
    the machine had setup, run or down hours booked, so a catch-up Monday counts only when it
    ran; on a day the calendar has closed, the hours booked; never less than all hours booked.
  - Availability is (planned - down) / planned.
  - Performance is good plus scrap at each operation's run speed over the run hours booked.
    rl-erp has one clocked time per entry and takes an estimated setup off it, and uses the
    work centre's standard rate; RL One books setup and run apart and keeps a speed on each
    operation. Operations without a speed are left out. Over 100% counts as 100% in OEE.
  - Quality is good / (good + scrap). Work booked by crew has no hours and is left out.

A correction counts on the day, and for the reason, of the booking it corrects.

Why: the owner's morning numbers in rl-erp include downtime by reason and efficiency, and
rl-erp's Efficiency screen has OEE and a downtime pareto; RL One follows rl-erp's decisions.
As in rl-erp, setup and idle time on a staffed day are not counted against availability or
performance. `productionDowntime`, `productionWaste`, `productionOee` in
`packages/domain/src/ProductionReport.ts`; `machineOee` in `ProductionReportRepo`.

## Morning numbers on the dashboard

**The old system** has no home screen of figures.

**RL One**'s dashboard shows the owner's morning numbers under the work queues, as rl-erp's
home screen does, each linking to the list or report behind it:

- **On-time shipping**, this week and this month: deliveries whose latest despatch fell in the
  period, on or before their due date. A delivery is an order line, or an instalment of a line
  called off in instalments (rl-erp counts jobs against the job's due date; RL One's due dates
  are on the order line and its call-offs). Cancelled despatch notes are left out. A delivery late
  today with some still to ship counts as late in both periods, by the due date it has now, as the
  late order lines do: otherwise a line counts against us only once it goes, and the worst weeks
  read best. Those due before the period began are named as carried over, and alone they give no
  percentage. It opens **Reports → On-time shipping**, which lists those deliveries, each once, from
  the same query (`despatch/onTimeDeliveries.ts`), never past today. BOLs, By shipped line has a row for each
  shipment, so it counts those otherwise, but its share on or before due is from that query too.
- **Downtime this week** (Monday to today, the catch-up Monday included), with the reason and
  the machine with the most down hours, from the Downtime report.
- **Quotes won** this week and this month: quotes marked won (the customer accepted) on those
  days, valued at each quote's largest break as the quote pipeline values it (rl-erp takes the
  first break). The quotes list it opens takes the same rule (`wonBetween`).
- **Efficiency**, last seven days: the Production efficiency report's total for those days, by the
  one calculation (`efficiencyOf`). A step's standard is its setup plus what was made at its run
  speed, where rl-erp uses the step's estimated hours. Steps with no run speed or no hours are out.
- **Revenue per labour hour**, month to date: issued and posted invoices less credit notes, over
  the setup, run and down hours booked, against a target an admin sets on Setup > Company
  (none until set; rl-erp defaults it). Booked hours stand in for rl-erp's clocked labour
  time, so a crew's hours count once.

- **Redo material**, this week and this month: the material issued to jobs that make goods again,
  and how many jobs ("Complaints are a record of their own"). rl-erp has none. Needs `costs.view`.

Everyone who sees production gets downtime and efficiency (operators included, as in rl-erp);
on-time shipping needs `despatch.view`; quotes won, revenue per labour hour and its target need
`prices.view`, so the shop floor, production, purchasing and read-only roles never get them.

Why: the owner named these morning numbers in rl-erp (sales, on-time %, downtime, approved
quotes, efficiency, and a revenue-per-labour-hour target); RL One follows rl-erp's decisions.
Sales were already on the dashboard. `morningNumbers` (`packages/domain/src/Summary.ts`),
`MorningNumbersRepo`, `components/dashboard/morning-numbers.tsx`; migration
`20261229010300_revenue_target.sql`.

## Board stock is its own screen, and re-orders against its minimum

**The old system** keeps stock board on Maintain Stock Board (`PCKm007`, menu "Stock Board
Prices"): grade, size, reference, price per sheet, minimum, re-order level, stock and on order.
The minimum and re-order level are stored but nothing proposes an order from them; the Minimum
Stock List (`PCKp042`) prints what is short, and board POs are keyed by hand on Board Stock
Orders (`PCKt005`). A grade's ECT is only in its name ("ECT 32 B").

**RL One** gives stock board its own page, Inventory › Board inventory (`/stock/board`), to
re-order it by size. The Inventory list shows board too, under its Stock sheets, Custom sheets
and Trim tabs. Each size on Board inventory shows
its grade and ECT, width × length in inches (in decimals), sheets on hand, held for
jobs, on order and needed by open jobs, and available (on hand plus on order, less what open jobs
need) against its minimum and re-order level. A size is below its minimum when
available is under it, due a re-order at or under its re-order level, and short for jobs below 0,
minimum or not, with the jobs named: jobs cut from stock sheets are bought for here, not on Board
to order. Board to order's inventory, the Material stock list and the Minimum stock list work
available out the same way (`partFigures` in `apps/server/src/stock/figures.ts`). Filters narrow the
list to sizes with sheets on hand or due a re-order, or add board bought for one job. Such a custom
sheet counts what its jobs still have to buy in required and available, but it is bought on Board to
order: it can't be ticked here and is never due a re-order. The buyer ticks the
sizes (or all that are due), RL One proposes the sheets that bring each back up to the higher of
its minimum and re-order level (or covers the jobs short of it), from the supplier it was last ordered from (else the cheapest
that sells the grade) at that supplier's band price (with none, the last price paid them, which the
buyer can change), and raises one board PO per supplier to
general stock. The purchasing dashboard counts the sizes due a re-order ("Stock board below
min"). Board on order for a job covers that job and adds nothing towards the minimum: goods in holds
it for the job. Grades carry their ECT and Mullen burst test in their own fields, read from the name when
a grade is added, and Setup › Board grades can add rl-erp's price-book grades in a flute at once.

Why: purchasing asked for stock board to be separated from other stock and to order stock sheets
against an inventory minimum, and for more grades and ECTs (business feedback, 2026-12-16). The
re-order quantity (up to the minimum or re-order level) and the supplier choice are RL One's
reading of fields the old system stores but does not act on; the buyer changes either before
raising. Migration `20270104100000_board_grade_tests.sql`; `StockBoardPurchasing`,
`packages/domain/src/StockBoard.ts`, `packages/domain/src/BoardGrades.ts`;
`apps/web/src/routes/_staff/stock/board.tsx`.

## Job board is proposed, then confirmed

**The old system** raises job board with the sales order: the Create Order screen's board section
suggests the spec's supplier, the sheets for the order quantity (plus a company-wide uplift %,
0 at RL) and the supplier's price, and saving the order raises one 70xxx board PO for that
order. Board Shortages (`PCKe009`) only lists what is short.

**RL One** raises no board with the order unless the order entrant asks: each job line can
tick "Order the board now" (with `purchasing.edit`), which takes that job's Board to order
proposal as it stands (sheets the job needs, the spec's supplier, its band price or the last one
paid it) and raises
the board PO in the same transaction as the order, due on the line's board required date
when one is set. A line whose proposal has a problem (no supplier, no sheet size) refuses the
order rather than raising a wrong PO; one with no price known is raised, and the order says its PO
prints "Price to be confirmed". Otherwise Board to order lists every open job on mill board
with no board ordered, issued or allocated, unless its order has already shipped, by when the board is wanted, each with a proposed
board PO line: the spec's sheet size, exactly the sheets the job needs (quantity ÷ number up,
no waste allowance), the spec's board supplier (else the cheapest that sells the grade) and
that supplier's price for the area from its price bands. Hints sit beside each line and are
never applied by themselves: under the supplier's board minimum (a supplier setting, default
5 MSF, counted over every ticked line to that supplier) it shows the sheets that reach it and
the small-order premium if known; when a few more sheets reach a cheaper price break it says
how many and what that saves; it names a cheaper supplier; it names a stock sheet on hand that
works out cheaper once its number up and waste are counted (free stock at its pallet cost);
and it shows the supplier's shipping tolerance (default ±10%), which also goes in the PO notes.
Setup > Board grades > Preferred suppliers can say who a grade is bought from first, for every
sheet or a size range (`board_supplier_rules`); that supplier is then proposed in place of the
item's own, and in place of the last one ordered from for a stock sheet, wherever it sells the
grade. It is a choice staff make for the grade, so it stands over the supplier an item was set
up or quoted with; with no rule nothing changes. The old system has no such rule.
The buyer changes sheets, supplier, price or date, ticks lines and confirms; RL One then raises
one board PO per supplier, each line for its job, adding the board part of that grade and size
when there is none. A spec with a second component's blank has a second line for that
component's sheet (marked "Component 2"), raised the same way and with the order alike.
Board POs raised by hand also take the supplier's band price by default.
A grade the supplier has no bands for is priced from the price book linked to the supplier, as a
stock sheet is; with neither, the line says which link is missing. An order decision processed while
its supplier has a board PO not yet printed or sent offers to add the sheets to that PO.
Free sheets of exactly a job's grade and size (left over from another job, not a stock sheet nor
trim) come off what the line orders, each counted for one job, the soonest wanted first. Raising
the PO holds them for the job. A job they cover stays on the list with nothing to order until
someone presses "Hold for the job", so another job cannot take them unnoticed; "Order the board
now" on an order line holds them at once.
A job's board required date (`works_orders.board_required_on`, set at order entry) is the
date Board to order asks for, ahead of the first planned operation and the due date.

Why: the owner asked that RL One propose POs and a buyer confirm (go-live questionnaire U1,
2026-12-14), and orders "the amount that is needed only", sometimes adding sheets near a price
break or up to the 5 MSF minimum, with stock sheets often working out better (U2). Choices made
where the answers left it open: the minimum is per order to a supplier and the premium a sum per
order; the stock-sheet hint looks at free stock only; jobs on a stock board part are left out
of Board to order, because stock sheets are re-ordered against their minimum (U3) rather than
per job. Board bought for a job is held for that job (U4: "reserved for its job").
Ordering from order entry counts as the buyer's confirm: the person entering the order has the
same purchasing right and sees the same proposal (PCKt030). Migrations
`20261219211000_board_po_proposals.sql`, `20270101070000_board_required_on.sql`; `BoardPurchasing`,
`packages/domain/src/BoardOrder.ts`; `apps/web/src/routes/_staff/board-to-order.tsx`.

## Booking rules

**The old system** takes a booking with the operator as optional free text (the run screen alone
insists on one), asks for a downtime reason only on the run screen's downtime timer, and lets
any booking through once the job sheet is printed and the operation loaded. Ticking the last
operation complete there also books to stock and completes the job, closing its order line
with whatever stock is on hand. An issue records damaged and short sheets; substitute board is
a separate, unused screen.

**RL One**:

- Every booking names an operator from the operator codes; the database refuses a new booking
  without one (bookings made before the rule keep theirs empty).
- Steps are loaded as in the old system: printing the job sheet loads the first step of each piece
  with its planned quantity, and each booking loads the next step with its good quantity. Every
  step shows what is loaded and whether the old system would take a booking on it (`loadedQty`,
  `bookable`, on the job, the booking dialog, each machine's outstanding jobs and the tablet).
- **A step whose job sheet is not printed, or that is not loaded, is warned, not refused.** The
  old system refuses the booking ("WORKS DOCUMENTS HAVE NOT BEEN PRINTED", "OPERATION IS NOT
  LOADED"). RL One warns before anything is booked and books anyway, with one press as usual:
  the office's booking dialog says "Job sheet not printed: book anyway?" (or that nothing has
  reached the step yet) above Book, batch bookings say it on each such line (a machine's jobs are
  all added, not only the bookable ones), and the tablet flags the job in its list ("Job sheet
  not printed", "Nothing here yet from …") and says it beside Start and Stop. The owner decided
  this on 2026-12-18: the floor can book a step out of order, before the step ahead of it is
  booked, and a sheet that went to the floor without being marked printed must not stall the
  job. The server takes these bookings as it takes any other.
- A booking can give a downtime reason (with down hours) and a waste reason (with scrap), each
  from its own code table seeded with the owner's lists. Both are optional.
- No booking (good, scrap, time or finished stock) until board is issued to a job whose spec names a board: a
  mill board or a stock sheet, net of returns. Bought-in and labour-only specs name none, so
  their jobs book freely; jobs brought over from the old system are exempt, as their board was
  issued there.
- Booking the job's last operation complete completes the job: ticked on the booking, or by
  itself once its good quantity reaches the planned quantity. It does not touch the order line.
  The office's booking dialog then books the finished stock in the same transaction
  (`bookProductionToStock`, see "Booking finished goods to stock"); a booking made any other
  way (`bookProduction`, the tablet, batch bookings) leaves the stock to Book to stock, and
  finished stock can still be booked to stock on the complete job.
- "Operation complete" starts ticked when the office books production, stops a run timer or
  enters a good quantity on a batch line; staff untick it for a partial run. The old system's
  completion is a tick made by hand, whatever the quantity. Until somebody sets the box it
  follows the good quantity, so a booking of time or scrap alone, or a setup or downtime timer,
  completes nothing. When the step is short of its plan the form says by how much and does not
  stop the booking. Unticked by hand, the step stays open even at its planned quantity. This is
  a default on those screens (`operation-complete.ts`): a call that leaves out
  `completeOperation` works as described above. The tablet asks "Finished here" or "More to
  run", and picks the first once the run makes what is left.
- Completing an order's job (or closing out a complete one) clears the stock its order does not
  need: what is on the job's pallets beyond what the line still has to despatch, call-offs not
  yet shipped included. It is written off to waste with its cost charged to the order (the
  screen's default), or released to free stock; the call must say which. It comes off the newest
  pallets, splitting one if need be. A line with nothing left to despatch closes; a line still
  owed stock stays open and keeps it. The job screen offers the close-out only once the order
  needs nothing more. A stock job keeps its stock.
- Stock board is issued with an overage (5% by default, 0 to 10% as the person issuing chooses)
  (see "Stock board is issued with an overage").
- An issue records damaged and short sheets with a note (on record only: stock moves by the
  quantity issued) and can be a substitute board. Board other than the spec's is refused
  unless issued as a substitute; a stock sheet a board decision chose for the job counts as
  the spec's (see "Board sourcing is decided, then processed"). The issue records the substitute at its own pallet cost, and
  the job is costed with it (see "Board issued costs the job"). Board is issued by board, not
  by pallet (see "Board is issued from its stock as one").

Why: the owner's answers to the go-live questionnaire (2026-12-14): reasons to pick from, "not
always needed" (P4); every booking names the operator (P5); record damaged or short sheets and
a substitute "as an option" (P7); no booking before board is issued, and booking the last
operation completes it (P8); a job completed with stock on hand closes its line, the product
going to waste by default with its cost set towards the order, or to stock (P11). Completing
the job on the last booking cannot also close the line, or the stock about to ship would be
written off; nor can completing it by hand, for a blanket line's stock waits on the job's
pallets for months. So the line closes when nothing is left to ship. A line that ships short is
closed on the shipment ("Closing a line short, and a missing PO, while shipping"), or by amending
its quantity to what shipped. What a finished job still holds once its line has closed was made over
the order, so it becomes free stock by itself: as the last shipment closes the line, or as the job
finishes after it (`freeOvers`, `madeStock.ts`). Cancelling that BOL holds it for the job again. While
the job is open nothing moves: completing it asks, waste or stock. Migration `20261220110000_booking_rules.sql`;
`BookingService`, `WorksOrderRepo.complete`.

## Board issued costs the job

**The old system** records a cost per unit on each material issue (`PCKt011`) and feeds the issues
to material WIP valuation, but its finished stock is valued at selling price, board cost or
total spec cost (`PCKp016`), not from what was issued. Replace Material (`PCKt011a`), its
substitute board, is not used.

**RL One** costs a job's finished stock with the board actually issued to it. The order line's
cost price (a component or stock job's own unit cost) takes the job's board at a planned cost a
sheet; stock booked from the job goes in at that cost price plus, for each box, its sheets
(the board the job needs, no overs, over its quantity) times what the board issued so far cost
a sheet less the planned cost. Sheets are counted as they are bought and issued: order sheets,
each of which may hold several press sheets.

- The planned cost of a sheet is the spec's stock sheet's register cost; for a mill grade, or a
  sheet with no register cost, what the spec's own board issued to the job cost, else what its
  own board held for the job cost. Trim of the spec's grade is not its own board here: it is at
  $0 because another job paid for it, so a job run partly on trim costs less by the board it
  saved. With none of those (only substitute board or trim issued to a mill grade's job, none
  of its own in), it is not known and stock goes in at the cost price.
- A job a board decision put on stock sheets is planned on the sheets chosen, at what they cost
  (issued, else held for the job, else what the stock board picker showed), and on the item's own
  board only for what they leave short. Before this the item's own sheet count was multiplied by
  the stock sheet's price: 1,000 cut 9 up from the item's sheet and 23 up from a bigger stock
  sheet planned 112 of the big sheets, not 44.
- A sheet of another size than the item's (a bigger stock sheet, a substitute) counts as the item
  sheets its area makes when its cost is compared with the plan's, so a big sheet does not read as
  a dear small one.
- Board sheeted off a roll is issued in pounds and counted as the sheets its area makes (its
  weight per 1,000 sq ft over the sheet's area), so its cost is compared a sheet with the
  plan's.
- So a substitute board, or the spec's own stock sheet at a pallet cost other than its register
  cost, changes the cost; the spec's own mill board, bought for the job against the price book
  the cost price came from, does not. It is the cost a sheet that counts: issuing part of the
  board, or more than the job needs, does not move the cost. Returns come off what was issued.
- Each receipt keeps the cost it went in at: board issued or returned later changes stock booked
  after, not stock already booked. Leftover stock written off to the order when the job is
  completed (P11) goes at the cost its pallets carry, so it is charged with the same board.
- Stock board with no cost on its pallet is issued at what the stock board picker showed: the average
  of the sheet's free pallets that have a cost, else its register cost (`STOCK_SHEET_COST`). Only a
  sheet with neither is issued at $0.00, and the job says so. Trim stays at $0.
- Labour and other conversion costs stay in the cost price; a laminated job's inner-sleeve board
  is not counted, as it is costed with the outer's cost price. Nor is a second component's board
  when it is cut from a sheet of another size than the first's (a tray and lid on two sheets):
  it has its own planned cost, which the cost price already holds. With one sheet size for
  both, their sheets are one pile and all count.
- The job page's costs show the board planned (sheets, cost a sheet and where it came from)
  against the board issued, and what stock goes in at.

Why: the owner wants a job given a substitute board costed with it (go-live questionnaire P7,
2026-12-14). Comparing the cost a sheet, not the total, keeps stock booked before all the board
is issued at a sound cost, and needs no labour or waste model. Only the cost the job's own stock
carries changes: selling prices, quotes and the month-end valuation method (A17, still open) do
not. `jobBoardCosting.ts`, `BookingService.bookToStock`.

## Board is issued from its stock as one

**The old system** issues material (`PCKt011`) against the job's material line and, for it, a list
of stock bins (pallets): staff type a quantity against each bin, or the issue runs down the bins
in their order. Replace Material (`PCKt011a`) swaps in a substitute board first. Sheet sizes show
as the stock code, its zero-padded sizes reading like millimetres.

**RL One** issues by board. Staff choose boards, never pallets: a board's stock is one, however
many pallets it sits on.

- One issue can take several boards, each a line with its sheets. The job's board starts as the
  first line with what is still to issue; the job's board, board held for the job and board of
  the job's sheet size are one click to add (or take off); any other board in stock is chosen
  from a list.
- Each board shows as its sheet size in inches, width × length ("30 × 60 in"), with its grade;
  the part number is secondary.
- The server takes the sheets off the board's lots (one per receipt, see "Board is tracked by
  the sheet, by PO"): those held for the job first, then free lots oldest PO first, or only the
  PO chosen on the line (a line can be split across two POs). Lots held for another job or at a
  customer's location are not used. Short of stock, the issue is refused with what there is. A
  lot can still be named through the API (the demo seed does).
- Board bought for a job can be issued to it as it is received (**Issue the board to its job now** on
  Receive goods, and on Receive by supplier for the whole delivery). It is a choice, off until somebody ticks it and then kept on that computer: board
  issued is no longer in stock or on the lists of board to issue, and its receipt can't be cancelled
  until it is put back. Whether it should be the rule is the owner's to say.
- A line whose board is not the job's is a substitute, marked on the line with what it means
  (the job is costed with it); there is no separate substitute switch or Replace Material step.
- The issue is recorded per pallet it came off, so a return still goes back onto the pallet it
  came from and costing keeps each pallet's cost; the job page lists the boards issued by size,
  not by pallet.

Why: the owner (2026-12-16): "we just want it all one stock. It doesn't matter the pallet that
we're gonna use", sheet sizes in inches, several boards in one issue, and a substitute that
does something. `BookingService.issue`, `issue-material-dialog.tsx`.

## Stock board is issued with an overage

**The old system** issues whatever quantity is typed against the job's material line; the
sheets the job needs carry no overs, and nothing adds extra board for the job.

**RL One** issues stock board with an overage by default:

- A job cut from stock sheets (the spec's stock sheet, or stock sheets chosen on a board
  decision) is to be issued the sheets it needs plus a percentage, rounded up: 400 needed with
  5% is 420. The standard percentage is on Setup → Company (5 unless changed, 0 to 10).
- Board bought for a job (the spec's mill grade, or a board decision to order) gets none: it is
  ordered at exactly the sheets needed, and the supplier may ship up to 10% either way.
- The overage is on the job's target, not on each issue: issued in parts, it is 420 in all
  less what has gone out. Issuing up to 420 is not shown as over; beyond it is.
- Whoever issues stock board chooses the extra for the job: none, the standard, or any percent
  up to 10 (`MAX_BOARD_OVERAGE_PCT`, which the server enforces). The dialog starts on the job's
  percent and shows "400 needed + 5% = 420 sheets". The choice is kept on the job
  (`works_orders.board_overage_pct`) until a later issue changes it; until anyone has chosen
  (null), the job follows the company's standard. The limit is on the percent, not on the sheets
  typed. The standard has the same limit, so it can always be chosen: the migration brought a
  standard above 10 down to 10. Jobs issued before this with the overage off stay at 0. Short of free stock for the extra, the line takes what there is and the dialog says how
  many short it is.
- When the stock sheets chosen make too few and the job's own board is ordered for the rest, the
  overage is on the stock sheets only (`boardToIssue`): 100 from stock and 50 ordered is
  105 + 50 = 155 at 5%, and the docket says so.
- A board decision keeps the exact sheets needed (board-to-order and decisions show and order
  those); the overage is added at issue only. The job sheet prints the exact sheets and, under
  them, "To issue 420 (+5% at issue)".
- The extra sheets leave stock for the job, so they are in its material cost. The cost a sheet
  its finished stock goes in at does not change (see "Board issued costs the job": issuing more
  than the job needs does not move the cost a sheet).

- The dialog shows, for every board that can be picked, how many blanks come out of a sheet and
  the % of the sheet used (domain `boardUse`, laid out by `blanksOnSheet` as on Board decisions),
  and fills in the sheets the job needs of that board. A board with a different number out than
  the job's sheet takes fewer or more sheets, but the job still counts every sheet issued as one
  of its own, so it then shows as short or over. The dialog says so.

Why: Mike (board decisions), 2026-12-17: "When issuing stock board for product can we issue 5%
more sheets than needed by default and have an option for no overages"; then staff: "we should be
able to issue up to 10% more than needed. 5% is standard and sometimes only the amount needed",
and "the % of board used need to show to help with decision. Also it should show how many out per
sheet". A setting rather than
a constant so the percentage can change without a release. Migration
`20270111100000_stock_board_overage.sql` and `20270115000000_board_overage_choice.sql`; `BOARD_TARGET` in `rows.ts`, `BookingService.issue`,
`issue-material-dialog.tsx`.

## Completing and reopening jobs

**The old system**'s `Complete` on the job screen toggles the works order between complete and
open after "Change Order Status - Are You Sure?", whatever was issued or booked. Reopening
unticks every operation. Board bought for the job stays allocated to it after it is complete.

**RL One**:

- Completing a job whose spec names a board that was never issued, or with nothing booked
  (no production or time, no outwork back, no finished stock), asks why, and the reason is kept
  on the job until it is reopened. Ticking the last step complete on such a job is refused while
  its board is not issued; the job page sends the last step through Complete job. Jobs brought
  over from the old system are exempt.
- Reopen job puts a complete job back in progress (open if nothing was done on it). It unticks
  the steps completing the job ticked, and always the last step, so overs can be booked; steps
  finished before stay ticked. Leftover stock already cleared and an order line already closed
  stay as they are. It takes the same permission as completing.
- A job still completes itself when its last step's good quantity reaches the planned quantity
  (P8). A booking correction that takes that step back below the planned quantity reopens such a
  job; a job completed or closed out by hand stays complete.
- A job whose order line has shipped in full asks no reason: that is the reason recorded. When the
  line shipped from stock and nobody started its job, the job stays open until somebody cancels it,
  as the goods may still be wanted for stock. Shipping says so first, the BOL and the order offer
  **Cancel job**, and Board to order marks the job (its board is left out of **Tick all**). It is
  off the planning board ("A job whose order has shipped is off the plan"). `job-left-open.tsx`, `ORDER_SHIPPED` in `production/rows.ts`.
- Completing a job by hand, or closing it out, puts board still held for it (on pallets
  allocated to the job) back to free stock, so another job can use it.
- Cancelling a job, on its own, with its order line, or as a kit's component job nobody
  started, frees its board the same way. Board still on order for it is shown first: staff
  cancel it (the lines nothing came in on, on POs not printed and locked; needs purchasing
  permission) or keep it to come in as free stock. A kit's component jobs keep theirs as free
  stock without asking, as their kit's bought-in parts already do.

Why: a job completed by mistake before its board was issued could take no board, production or
stock after, and nothing reopened it (seen on 2026-12-15). Auto-completion stays, as the owner
asked (P8), and Reopen covers the overs booked after it. Unticking every step would put finished
steps back on the plan. Migration `20261224013000_job_reopen.sql`; `WorksOrderRepo.complete`,
`WorksOrderRepo.reopen`, `jobCompletion.ts`, `BookingService.correct`.

## Shop-floor timers

**The old system** has a run screen (`PCKt037a`) opened from the machine's work-to list on a PC.
Start and Stop buttons time setup, production and downtime for the browser that has it open;
Stop books the hours, the operator is picked each time and downtime must have a reason.

**RL One** has a full-screen page for a tablet at the machine (`/floor`):

- The tablet remembers its machine and shows the machine's jobs planned for today, with
  earlier days' unfinished ones first, in the planning board's run order, then the next two
  weeks' under their days. A job is picked by touch, by number, or by scanning the bar code on
  its job sheet with a scanner that types. Each job in the list says where its board is while
  that needs watching. A job with nothing left to run here opens for its board, stock and labels.
- A planning line is one machine on the floor: the machine the planning board shows and the
  ones it carries (the Jumbo's JSP with JMP and JLP; the AOPACK's AOL with AOS and SLI) share
  one tablet, as they share a line on the board, a work-to list and a crew. It lists the jobs
  of every machine on the line, tagged with the machine each runs on, and times one at a time
  across them (multi-op steps aside). A timer stays on its step's own machine, so its hours
  cost at that machine's rates. A tablet set to a carried machine opens its line.
- The job list shows what an operator sets up from (sheet, board and where it is, die, plate
  and colours, the first line of the notes, time left at the route's speed), and with no job
  open the controls show what the line booked today and the next days' work.
- The tablet's search (its button, or Ctrl+K) finds jobs, dies and printing plates only, never
  the office's records or actions, whatever the account may open. A job opens on the tablet, a
  die or plate shows where it is kept. It replaces typing a job number on a keypad. The day in
  the header opens the line's calendar with closed days greyed.
- An open job shows the files on its item and on itself (the CAD) first; a PDF or picture opens
  over the whole screen.
- Planning can send a notice to every tablet, or to chosen ones (migration
  `20270118000000_floor_notices.sql`). It pops up over the tablet until somebody there presses
  Got it; a line closes it once, and planning sees which tablets have, who and when. A notice
  stops showing when withdrawn or a week old. The old system has no way to message the floor.
- An open job shows what its job sheet does: sizes and the drawing, board (sheets needed,
  issued, held and where, still to come on which PO), inks and tooling, packing, notes, the
  route with the machine's step marked, and what was booked here. The clock and its buttons stay
  on the screen beside it, or under it on an upright tablet, whatever is open or scrolled.
- The clock is set against the plan: minutes left of the setup, or how many should be made by
  now at the route's run speed. It is a guide only and nothing is booked from it.
- A timer is a server record, so a reloaded or swapped tablet shows the one running. One timer
  runs on a machine at a time, and the database enforces it, unless the steps are multi-op
  (`WIPm003`): a step whose operation code is multi-op starts beside the machine's other
  multi-op timers, and the tablet lists the jobs timed together and shows the one picked. A
  step that is not multi-op waits for them, and one step is never timed twice. Each timer
  still stops into its own job's booking, with its own hours: the time is not shared out
  between the jobs run together.
- Each timer becomes one ordinary booking when it stops: its time is the booking's setup, run
  or down hours (to a hundredth of an hour), and every booking rule applies. If the booking is
  refused the timer keeps running. A timer under about 18 seconds with no quantity books nothing.
- Setup, run and downtime follow each other with one press, with no gap in the clock. Stopping
  a run asks for good and scrap (and a waste reason, optional); going from a run to downtime
  can take the count so far. Add count books what is made so far and keeps the run going, so a
  long run need not wait for its end to show in the office. The clock stops when the button is
  pressed, not when the quantities have been typed. Counts are typed on a keypad on the screen,
  with a button for all that is left (or all that came, when the step before is finished and
  made fewer), and a run ends as "Done, send to" the next machine (or
"Done: the last step") or "Part done".
- A count that can't be right is asked about, with the figures: more than the machine before sent,
  more than the sheets issued make, or over the order on an exact-quantity line or a job whose
  notes say no overruns. It is never refused: the operator picks why it is right, and the reason is
  kept in the booking's notes. Who may say so is the owner's decision; today it is any operator.
- A clock that runs past the plant's midnight is booked as one booking for each day, each with the
  hours worked that day (`clockDays`, `packages/domain/src/Common.ts`), so Booked today, Planning's
  hours and the production report agree without a rule of their own. The quantity is on the day it
  was stopped, also when the tablet's operator types how long a forgotten clock really ran: its hours
  stay on the day it ran. Bookings typed by hand, and clocks stopped before this, have no start and stop to split.
- A correction's `booked_at` is that of the booking it corrects, everywhere; `created_at` says when
  it was made. No clock books more than 1,000 hours, a stop in the future is refused, and the office is
  asked about a long clock by the tablet's rule (`clock-hours.ts`), about a start put back over time
  other clocks counted on the machine (`updateTimer.overBooked`), and about a booking typed by hand with more than 24 setup, run
  or down hours, and about work made more than a week before its job was raised (`bookingDoubt`; rush work is often run a day or two before).
- A clock that looks forgotten (over three times what was planned and over two hours; a run with
  no speed over eight hours; any clock over twelve hours, or over eight and on since an earlier
  day, so a night shift isn't asked at midnight) shows the time it is about to book and takes a
  correction, never above what it counted; over twelve hours the time has to be typed or picked
  (`stopTimer.workedMinutes`, `apps/web/src/components/floor/long-clock.ts`). The next timer still
  starts when the button is pressed, so the time between is booked to nobody.
- A job whose order has shipped in full is listed after the day's work and is nobody's next job.
  It can still be run.
- A running clock is handed to the next operator with two presses: the time so far is booked to
  who ran it and a new timer of the same kind starts under the new name at the same moment. An
  account linked to an operator can take a clock over only as itself.
- Two people on one run: the tablet's clock names who else is on the job (`setTimerHelpers`, at
  most six), and the bookings it makes keep the names. It is a record only: the hours are the
  machine's and labour is still costed at the step's operators, so no figure moves. Whether a
  second person should add to labour cost is the owner's decision.
- A problem reported with the machine stopped asks for the downtime reason next, so the run's
  clock does not book the breakdown as run time. It asks and does not switch by itself: the
  machine may already be going again.
- The downtime reason is optional, as on a booking. Downtime is always on a job, since it is
  booked to one.
- A setup or run timer can be paused, with an optional reason (break, lunch, another job,
  waiting, other), and resumed. Paused time is not booked: a timer books its time from start to
  stop less its pauses, by the database's clock. A paused timer still holds its machine, under
  the same rules as a running one, and the tablet and the office show it as paused with how long
  it has been. Stopping a paused timer ends the pause at the stop. Its start can be corrected
  only to before its first pause. Downtime is not paused: the machine is down for as long as
  it is.
- "Stop for now" stops a setup or run timer without booking anything and frees the machine, so
  the operator can go and do something else, on this machine or another. Its time (less pauses)
  is kept against the operation and booked with the next timer stopped on that operation, as
  that booking's setup or run hours; the tablet shows it on the job until then. Time
  held by somebody else, or on another day, is booked to whoever ran it, on the day they ran it,
  as a booking of its own, so labour counts against who did it. No quantity is
  booked for it. "Started by mistake?" (and the office's Discard) still throws a timer's time
  away, after asking.
- A timer cannot start on a job that could not be booked: board not issued, job or operation
  closed, a step or whole item a supplier does, a kit or hand work (booked by crew on the
  job's page, not timed), or an operation whose code says its time is entered by hand (WIPm003;
  the office books it on the job's page). While one runs, its operation cannot be moved, removed, sent to a
  supplier or completed, nor its job bought whole, completed or cancelled; receiving the
  supplier's work that would complete the job waits for the timer too.
- The office sees running timers on the planning page and on the job, and can stop one (at an
  earlier time, if somebody forgot), correct its start, operator, kind or reason, or discard it.
- Starting, stopping and discarding a timer takes the permission to book production (the Shop
  floor role has it); correcting one takes the permission to edit production.
- Each Microsoft 365 account can be linked to one operator code, and each operator to one
  account. A linked account's timers are always its operator's. The operator links the account
  on the tablet the first time, or the office does it on Setup > Code tables > Operators, where
  it is also changed. An account with no link (a tablet several people share) picks the
  operator, kept until the browser tab closes or another is picked.

Booking by hand in the office stays as it was.

Why: the owner wants office booking now and tablets with setup and production timers later
(go-live questionnaire P2, P3, 2026-12-14), a short list of optional reasons (P4), an operator
on every booking (P5) and operators on their own Microsoft 365 account (X3). Linking by account
rather than by name keeps operator codes as they are in the old system's history. Migration
`20261223200000_production_timers.sql`; `TimerService`, `FloorRepo`, `OperatorAccounts` in
`apps/server/src/floor`; `apps/web/src/components/floor`.

## Shop floor job screen

**The old system** runs the machine's work in the order planning set on the work-to list
(`PCKt037`); the operator cannot change it, and a step that cannot be run says nothing about
why. There are no notes kept for the next run of an item, no work-in-process tags, and the job
sheet is printed in the office.

**RL One** (Trello cards 102, 103 and 106):

- The operator may change the order of **today's** list on the tablet (drag, or move up and
  down), and "Skip for now" sends the open job to the end of it. The order is saved as the
  operations' order on the day (`sequence_on_day`), so the planning board and the other tablets
  see it; jobs left from earlier days are planned for today when the order is saved. Later days stay as
  planning set them. No reason is asked and planning is not warned of a job that will be late;
  planner locks are not built.
- "Can't start" always gives a reason and who sorts it out (the office, purchasing, planning,
  the operator of the machine before). Whether the job may start is still decided by the
  booking rules: a job sheet not printed and nothing booked on the step before only warn.
- Notes for next time (migration `20270207140000_item_run_notes.sql`) are kept on the item, for
  one machine or every machine, with who wrote them, the operator, the job and when. The writer
  and staff who can edit production may change or remove one; anyone who can book production
  may add one.
- The job screen marks a CAD (by its file type, or "CAD" or "dieline" in its name or note) and
  says to follow it above all else. When the item's CAD names an older revision than the item
  version the job runs, or was added before that version was made, it says to stop and ask the
  office. This is a guess from the file's name and date; RL One does not keep a CAD revision of
  its own.
- The job sheet can be printed from the tablet. Its first print releases the job, so only staff
  who can edit production may print a sheet never printed; anyone on the floor may reprint a
  released one. RL One has no print service: each device remembers the name of its printer (in
  the browser) and reminds the operator to pick it; Chrome's `--kiosk-printing` prints to the
  default printer without a dialog.
- Production tags are a label only: they move no stock and record nothing. Their barcode is the
  job number in Code 128, the code the tablet's scanner already reads from the job sheet, not a
  QR code.

Why: the owner's Trello cards 102 (job screen), 103 (production tags) and 106 (item flags in
more places). `FloorRepo.reorder` and `ItemRunNotes` in `apps/server/src/floor`;
`apps/web/src/components/floor`; `apps/web/src/components/production/production-tag.tsx`.

## Booking finished goods to stock

**The old system** books finished stock with the BTS pseudo-operation: booking the last machine
operation books BTS too, set to that operation's total, and a separate BTS booking adds more
on top (doubling the stock), with nothing to stop or question it. Pallets are filled from the
standard pallet quantity and can be adjusted one by one. A wrong BTS booking is put right by
amending its quantity, which moves the stock from the first pallet on. Stock jobs carry the
customer `STOCK`.

**RL One** books to stock as its own step (see "Routing holds machine steps only"), and:

- Booking the last step complete in the office's booking dialog books the stock with it, as
  the old system's Booking screen does on Update: the same dialog asks for the quantity to stock
  (what is made and not in stock, this booking's good included), the pallet breakdown, the
  warehouse and stock location and the pallet labels, and one **Book** books both in one
  transaction (`bookProductionToStock`), or neither when the stock is refused. Unlike the old
  system it is still a receipt of its own, not a BTS operation set to the step's total, and a
  quantity of 0 leaves the stock for Book to stock. A sample's job and a kit's are not offered
  it.
- The pallet breakdown is a table of lines, as on the old screen: so many pallets at so many a
  pallet, each with its line total, and a total that must match the quantity before anything is
  booked. It starts from full pallets of the spec's pallet quantity and a part pallet for the
  rest (1,000 at 300 a pallet is 3 × 300 and 1 × 100). The server is sent each pallet's
  quantity, so the lines are only how it is typed.
- The warehouse is chosen beside the stock location, starting at the default warehouse; a pallet
  in the default warehouse is saved with none, as pallets made before it was asked for are.
- "Material issue complete" on a booking says all the job's board has been used. The old system
  ticks its Issue Material (ISM) operation; RL One has no such operation (see "Routing holds
  machine steps only"), so the job is stamped (`works_orders.board_issue_completed_at`) and shows
  no board still to issue ("issue complete"). It does not stop a later issue or touch board
  held for the job.
- Booking more than the job has made (its last operation's good quantity, less what is
  already in stock), or anything on a job with no route that has nothing booked or issued,
  needs a reason on the screen, which the receipt keeps. The server records it but does not
  refuse the stock, as the old system does not.
- A receipt is **amended** to the quantity it should have been, with a reason
  (`amendJobReceipt`), and the stock moves with it as in the old system: a decrease comes off the
  job's undespatched pallets in stock, first pallet on, and is refused when they no longer hold
  it; an increase goes onto the job's last pallet in stock, or a new one. The amendment is kept
  as its own row beside the receipt, so the history shows both, and an amended receipt is put
  right by amending it again (to 0 for all of it).
- An unamended receipt can also be reversed whole: a reversal takes all of its stock back off
  the pallets it made, and is refused once any of them has been despatched, moved, split,
  allocated, adjusted or counted. The reversal is a receipt of the negative quantity, so the job's history
  keeps both. A kit's receipt is not reversed (it used up its components); stock is put right
  on the stock screens. Reversing takes the permission to book production.
- Jobs with goods made but not in stock, and finished jobs with nothing in stock, are listed
  on Production ("To book to stock") until their order line closes. The job screen says how
  many are waiting, and a booking that finishes the last step opens Book to stock.
- A job for stock (New stock job on Production) values its stock at the spec's cost for the
  job's quantity: its quantity break at or below it, else the smallest break.
- The shop-floor tablet issues board, books to stock and prints pallet labels, with the
  office's dialogs, and shows a job with nothing left to run on the machine for that.

Why: the walk from quote to invoice (2026-12-15) found finished jobs dropping out of sight
with their stock unbooked, 500 boxes booked to stock with nothing made, labels wrong on evenly
split pallets, and no way to undo a receipt. Reversing whole receipts while their pallets are
untouched keeps the stock and its ledger in step without moving stock that has since gone
elsewhere; amending, as the old system does, covers a miscount without taking the whole receipt
back. Staff's printed instructions for the old Booking screen (2026-12-18) book the last step,
its pallet breakdown table, warehouse, stock location and labels with one Update, and they want
tables as the old system has them. Migrations `20261228134650_stock_receipt_reversal.sql`,
`20270101060000_job_receipt_amendments.sql`, `20270201000000_board_issue_complete.sql`;
`BookingService.bookAndStock`, `StockReceipts`,
`WorksOrderRepo.list` and `counts`; `apps/web/src/components/production`,
`apps/web/src/components/floor/job-actions.tsx`.

## Stocktakes are counted live and posted in one step

**The old system** prints numbered stocktake sheets (`PCKp020` finished parts, `PCKp021`
material), takes the counts back by sheet (`PCKs007`, one row per product with an "Updated"
flag) or from an imported file (`PCKs028`), and values each sheet (`PCKp029`, `PCKp030`).

**RL One** freezes a count list of the book stock per part and location (finished parts,
material or both; one location; one customer), then takes counts on phones and tablets: a
counter scans or types a part number or pallet number and the quantity, and each entry adds
to its line, so several people count at once without overwriting each other and a part spread
over several pallets is counted pallet by pallet. Counts save one after another while the next is
typed, each under its own key, so a lost connection neither loses nor doubles one. Stock found off the list gets a line with a
book of 0. The supervisor sees every line's variance as counts come in and posts all the
adjustments in one step, as `stocktake` movements in the stock audit with the stocktake as their
reference; until then nothing changes stock. A part and location is on one open stocktake at a
time. Posting sets each line's stock to its count from the stock there now (counted − now, not
counted − the frozen book), so stock despatched or received during the count is not moved
twice. A count taken before such a movement would undo it, though, so a line whose stock moved
after its first count (after the freeze, for a line not counted) is flagged (the "Moved" filter)
and posting refuses until it is counted again, or the supervisor ticks that very line, shown the
count, the stock before and after the movement and what posting makes it. Counts from a scanner that stores them, or a spreadsheet, are imported as rows of code,
quantity and location. The count list is split into numbered count sheets, as the old system's
are (each location starts a sheet, optionally of at most so many lines), so a supervisor can
print a sheet for each counter or area, with a blank per pallet and no costs; the counts still
come in by scan or import, not sheet by sheet.

A pallet counted by its number is set to that count, whatever the line's other pallets do. Stock
counted by part number is what is on the line's other pallets: a shortage there comes off free
pallets first, smallest first, and a surplus joins the oldest free one. The variance value on the
screen is worked out from the same pallet changes posting makes, each at its pallet's own cost
(`movesOf` in `StocktakeRepo`), so what is shown is what the stock value moves by. Nothing
is counted twice unasked: a second count of a pallet, of a part by its number, or of a part whose
pallets were counted (or the other way round) shows who counted how many and when, and asks whether
it replaces those or adds to them. So does a file imported a second time. A part on the list
only at another location is not counted at the chosen one until the counter says it is there too.
An import lists every row it leaves out, with the reason, and reads the count list RL One exports.

Why: the owner wants stocktakes counted on a scanner or tablet (go-live questionnaire K1,
2026-12-14). A scanner acting as a keyboard types into the count screen's code field, so no
barcode on the pallet label is needed (pallets still carry none; see "Pallet labels fold into
the pallet and carry no barcode"). Entering counts by sheet, per-row posting and stocktake
reason codes are left out: the owner wants adjustment reasons typed, not picked from a list
(K4), and no approval of shared-stock adjustments (K6, both 2026-12-14), so posting needs no
approval; it needs the stock adjustment permission. Migration
`20261220160000_stocktakes.sql` (count sheets: `20261230020000_stock_parity.sql`); `StocktakeRepo` in `apps/server/src/stock`.

## Stock reports value stock at pallet cost

**The old system** values finished stock at selling price, board cost or total spec cost
(`PCKp016` `value_using`) and material at pallet cost (`PCKp017`).

**RL One** values both at each pallet's own unit cost (what it was received, booked or
adjusted at), rebuilt as at any date from the stock audit, and every valuation screen says
so.

Stock counts from the day it moved, by its own document: the date on the receipt, BOL, material
issue, return or count, or the date given on an adjustment. The old system's audit goes by when a
movement was keyed, so a receipt dated in December and keyed in January was missing at year end.
Movements made before this was built took the date of the document they came from. Stock held at $0
that should have a cost is counted and can be listed alone; trim, reused pallets and pallets
collected at a delivery are $0 on purpose and are not. A PO in another currency with no exchange rate is
shown as **No rate** in goods received not invoiced and left out of its C$ total, not counted at 1.

Why: the month-end valuation method is still open (go-live questionnaire A17); until it is
decided the reports use the cost the system already holds. The six stock reports people use
(R1) are screens under `/reports`, next to the production reports, that print and export
CSV, not a report runner.

Inventory value also gives the three figures a bank asks for: raw material (board, rolls and
supplies), finished goods, and **work in progress**, which the old system has no figure for. Work in
progress is the material issued to jobs open at the end of the day, at cost, less the share of each
job made by then. It has no labour, outwork or overhead in it: the finished goods it becomes are
valued from the item's costing, and adding them would settle A17 by the back door. Stock is also
totalled by the account it is held in ("Income accounts on invoice lines, and charge items").

A pallet added on Adjust stock therefore needs a cost. Adjust Pallet Stock (`PCKt010`) fills
"Cost/PO Price / Unit" with the spec cost for a finished part. RL One leaves **Cost per unit**
blank (it shows "Item's cost") and the server gives the pallet the item's cost when nothing
is typed: the costing of the quantity break at or below the pallet's quantity, the smallest
costed break for a smaller pallet. The number is not
filled in because it depends on the quantity, and staff without `costs.view`, who never see
the field, get the same cost. Any other part, and an item never costed, takes the part's own
unit cost. `newPalletCost` in `StockRepo`; `specCostEach` in `apps/server/src/shared/specCost.ts`.

## Working week and catch-up Mondays

**The old system** stores every day of every machine's year in its production calendar
(`WIPm016`), next to a factory-wide resource calendar (`PCKm023`) that disagrees with it, and
an hours-per-day figure on each machine. Its machine calendars show Tuesday to Friday at 9.5
hours and Mondays closed.

**RL One** keeps one **working week**: the company's hours for each weekday, which a machine
can override weekday by weekday, and dated rows only for the days that differ (holidays,
short days, a Saturday shift). The company week is Tuesday to Friday, 6:00 to 16:30 less two
30-minute breaks (9.5 hours), weekends closed, and Monday a **catch-up day** of 8 hours. A
machine that runs 10-hour Mondays gets its own Monday. A catch-up day (or a dated day marked
catch-up) can be planned onto by hand, but suggested dates, the push that moves a job's later
operations, and a drop on a closed day that snaps forward all skip it, and the board leaves its
hours out of utilisation. The machine's hours per day no longer sets capacity. The board and
crew week still runs Monday to Sunday, so the catch-up Monday is the first column of the week
it starts.

Why: the owner's normal week is Tuesday to Friday, and Mondays are worked by some of the crew
for catch-up and overtime, 8 hours for most and 10 for a few (go-live questionnaire P1,
2026-12-14), so Monday hours are real but not capacity to plan new work into. The old-system
import leaves a catch-up weekday to the working week (the old system shows Mondays closed) and
gives a machine its own week when its usual hours differ from the company's. Which machines
run 10-hour Mondays is set per machine on the calendar screen. Instead of the old system's
whole-year grid, a range of dated days (up to a year, on chosen weekdays) is set or cleared at
once, each dated day has a class (normal, closed, holiday, short or catch-up), and "copy to
every machine" gives every active machine one machine's weekday hours and dated days.
Migrations `20261220170000_working_week.sql`, `20261230060000_machine_limits_and_day_classes.sql`;
`ProductionCalendar`.

## Suggested plan dates

**The old system** plans a new job's first operation on the order's due date and each later one
on its machine's next working day, then leaves the planner to drag it.

**RL One** **suggests** a day for each unplanned operation, working back from the job's due
date instead: less a buffer of working days (a setting, 1 by default), through each
operation's machine hours (setup plus the remaining quantity at the run speed) over its
machine's normal working days, so a long run spans several days and each operation ends the
working day before the next one starts (die cutter Monday, gluer Tuesday: no empty day
between machines). An operation already planned stays where it is and bounds the ones before
it. When the latest start is already past, the job is suggested from today, each step after
the one before; a plan that then ends after the due date shows "After due" (or "Overdue")
on the board and the job's route. Suggestions do not look at other jobs' load on the machine:
the board shows that.

A **new job is planned on its suggestions as it is made**, in the same transaction: from a
sales order line (entered, converted from a quote, or raised from a portal request or call-off),
a stock job, or a kit's component job. Planners then drag it on the board as before. A step
added to a job that is already planned goes on its suggested day too, unless a day is given.
Left alone: a route built step by step on a job that had none stays unplanned until the planner
accepts its suggestions together (planned one at a time, each step would be dated before the
rest of the route existed); jobs brought over from the old system keep the dates they had there;
and a changed due date never moves days already planned. Unplanned operations still show their
suggestion, and the planner accepts it for one job (drawer card or job screen) or for every
suggested job in the drawer.

Why: the owner wants dates worked back from the due date with a buffer, keeping the
drag-and-drop board (go-live questionnaire P12, 2026-12-14), and new jobs planned on them
straight away (owner decision 2026-12-16). `PlanSuggestions`, `JobFactory`.

## Sheet sizes are checked against the machine

**The old system** stores minimum and maximum board width, length, panel and chop per machine
(`WIPm002`) and a list of up to five alternate machines with their board widths (`WIPm002a`).

**RL One** stores each machine's smallest and largest sheet width (along the deckle) and length
(along the chop), panel (a box's length and width panels) and chop (the sheet length it cuts or
feeds), with its largest order quantity and least board per order, and keeps up to five
alternate machines in order, each with the sheet widths it takes, as `WIPm002a` does. Those
that take the job's sheet width are offered first; after them come the alternatives worked
out: active machines on the same planning resource or with the same operation code that the
job fits. A step can be moved onto a kept alternate on the planning board. A job's sheet is its spec's stock sheet, else its blank times the number out
plus trim. When it does not fit, the job's route warns and names the machines it fits, and
adding a step or changing a step's machine says so and offers them; going ahead with the
machine anyway is allowed. The planning board checks the sheet size. The sheet is not turned.

A machine that is not a die cutter trims its deckle and chop trims off the sheet it feeds, so
the sheet it needs is the job's blanks across times the blank plus the trims, when that is
larger than the job's sheet; the check uses it. This changes only the check: the sheets
ordered, their count (no overs) and the job's cost stay the spec's, costed on rl-erp's model.
A job needs a tool for each cross score line and a knife between each pair of blanks across,
plus two for the trims on a machine that trims the deckle; the machine's most tools and most
knives are checked against those. An item marks which of its cross score lines are reverse
scores (scored from the other side of the board); each takes a reverse tool in place of a
scoring tool, and the machine's most reverse tools is checked against them the same way, as a
warning. OrderlineBOX keeps "Reverse Scores?" on the style, and RL One on the item's lines,
because the count depends on which lines are reversed.

Why: the owner wants a warning when a job's board does not fit a machine, with another machine
suggested (go-live questionnaire P13, 2026-12-14); a derived list stays right as machines
change, and the kept list says which machine the planners turn to first. Counting tools from
the spec's scores and blanks across, rather than a count typed on each spec, keeps them in step
with the spec. Migrations `20261220170000_working_week.sql`,
`20261230060000_machine_limits_and_day_classes.sql`, `20270101060010_machine_alternates.sql`,
`20270128000000_spec_reverse_scores.sql`; `jobMisfits`, `sheetOnMachine`, `toolingNeeds`,
`keptAlternates`.

## Spec documents are links

**The old system** attaches documents to a spec (`PCKt001g`): artwork, drawings and the
customer's instructions, each with notes and flags to remind staff of it on the job sheet and
the acknowledgement.

**RL One** keeps each document as a reference, a link to where it is kept (a web address,
`file:` or a `\\server\share` path) and notes, with the same two reminder flags. It stores
no file. The job sheet lists the documents marked "remind on job sheet" on one line under the
notes, so the sheet still fits its page. The order acknowledgement prints the references of
those marked "remind on acknowledgement" as enclosed, and the acknowledgement page lists them,
with their links and notes, for staff to send with it.

Why: a link points at the copy staff already keep and change, rather than a second copy in
RL One that goes stale. Migration `20270101060030_spec_documents.sql`; `SpecDocumentRepo`,
`JobSheetRepo`.

Files themselves can now be kept too: the spec page, like every record page, has a Files panel
for uploaded artwork, drawings and PDFs, up to 90 MB each ([attachments.md](attachments.md)).
The link documents and their reminder flags stay as they are; an uploaded file has a note but
no reminder flags.

## Customers get status links, not portal logons

**The old system** has a customer portal with its own logons and passwords (`PCKm029` Portal
Customers, `PCKt022`/`PCKt023` portal quote and order requests). RL Packaging has it switched
off (`portalinuse=N`).

**RL One** gives customers no logons at all: only `@rlpackaging.ca` staff sign in. Staff create
an order-status link from a sales order, or one per customer for all their open orders, and
email it themselves. The link opens a read-only page under `/s/<token>` with each line's
progress, shipments (with BOL number and signed proof of delivery), call-offs and ETA, and no prices; staff can revoke it or give it a last day.
The full link is shown only when it is made, because only a hash of its token is kept; a lost
link is replaced (the old one revoked and a new one shown, in one step), never shown again.
[auth.md](auth.md), "Customer pages", has the token and ETA rules.

Why: the owner wants only RL Packaging staff to sign in, and customers to see order status and
ETAs (go-live questionnaire X4); a full portal is for later (S5). Migration
`20261220180000_status_links.sql`; `packages/domain/src/StatusLink.ts`.

**Quote and order requests** (`PCKt022`, `PCKt023`) come through the same links. Staff tick
"Let them send requests" when they create a customer's link (never an order's), and that page
then lets the customer ask for a quote or for a repeat of an item they have ordered before.
The old system's request forms differ in three ways, on purpose:

- **No prices.** the old system's order request shows a price and its unit; the status page never
  shows prices, so a request says only what and how many, and staff confirm the price when they
  enter the order.
- **Free text for style, board and closure.** the old system offered pickers of styles and
  materials flagged "Portal selectable"; customers don't know RL's style and grade codes, and
  staff turn the words into a spec on the quote.
- **Accepting starts a quote, not a spec.** the old system's "Action" opened a new spec from the
  request (`ValidateRequest`); RL One starts a quote of the type staff pick, with the request in
  its internal notes, because quotes are where RL prices new work (docs/quoting.md). An order
  request goes through order entry, so on-stop accounts, prospects, unapproved items and
  minimum order values are refused as for any order.

A request never becomes a quote or an order by itself, and RL One sends no email: staff see new
requests on Customer requests and the dashboard, and the customer sees each request's outcome
and the reply on their page. At most 25 requests wait per customer, and every field is capped.
Migration `20270101120000_portal_requests.sql`; `packages/domain/src/PortalRequest.ts`.

## Deliver-to prices are customer price lists

**The old system** keeps deliver-to prices on the spec (`PCKt001dd`/`dda`): a price per quantity
break per delivery address, with its own margin, allowance and recost-and-approve screen
(`PCKt015a`). RL Packaging never used it.

**RL One** keeps a deliver-to price as a customer price list for one delivery address
(`customer_prices.delivery_address_id`): the same bands, history, live flag and price increases
as the customer's default list. An order delivered there takes the address's band before the
default one; a quantity the spec is quoted for still takes the quoted break (go-live
questionnaire Q2 and S6, 2026-12-14).

Margins (`PCKt015a`) is a step on the list, not a separate price: it shows each band's cost
from the item's costed quantity breaks (the costing engine's cost at that quantity), the
allowance (markup) and margin, lets either set the price, recosts each price by the change in
cost since it was approved, and Approve saves the prices with the costs and who approved
them. Approval never gates an order: any later change to the bands clears it. Costs need
`costs.view`; approving needs `prices.edit`. Migration `20270101070020_deliver_to_pricing.sql`.

Why: repeat prices already live on the customer price list, so one place answers "what does
this customer pay here", price increases and history cover both without a second copy, and a
deliver-to price does not need the spec re-costed. Migration
`20261220190000_call_offs_and_deliver_to_prices.sql`; `CustomerPriceRepo`,
`OrderPricing.price`; [sales.md](sales.md).

## Goods in splits a line over pallets with a breakdown of any length

**The old system**'s receipt form (`PCKt006a`) takes, per line, up to four groups of number of
pallets × quantity per pallet, which must add up to the receive quantity. Each becomes a stock
pallet.

**RL One** offers the same breakdown on the PO's Receive goods for a stocked line, as a table
of any number of lines (the table Book to stock uses, up to 200 pallets), and books the line as
one pallet when none is typed. Board never takes one (see "Board is tracked by the sheet, by
PO"), and a roll line goes in one pallet per roll by weight.

Why: the four groups are the old form's four numbered fields (`nopallets1..4`), and goods in
reuses the breakdown table staff already use on Book to stock, so there is one way to type
pallets. The breakdown is optional and starts as one pallet, as goods in booked a line before
the split existed; see "Waiting on a decision" for what is still open.
`GoodsReceiptLineInput.pallets`, `receive-goods-dialog.tsx`.

## Goods in holds to a tolerance and flags supplier follow-ups

**The old system** books any receive quantity against an open PO line, however far above the
outstanding quantity, with no warning. Damage is not recorded at goods in, and nothing marks a
line closed short or over-delivered as something to take up with the supplier; the only
related tool is a return against a receipt (`PCKt001err`).

**RL One** holds every receipt to the PO supplier's shipping tolerance (`board_tolerance_pct` on
the supplier, default `RECEIPT_TOLERANCE_PCT`, 10%) of the ordered quantity, the same figure
the board PO proposals print. Above the outstanding quantity the receipt screen warns and the
request must confirm it (`acceptOverReceipt`); beyond the tolerance over the order,
`receiveGoods` refuses with `OverReceiptRefused`. A receipt line can record a damaged quantity
and a note. Goods-in raises a supplier follow-up on the PO line for damage and for an
over-receipt ("ask supplier for credit"), and when a line is closed more than the tolerance
short ("ask supplier to send the rest"). A buyer who closes a line on the PO is asked first whether
the rest is still wanted, and nothing is asked for unless they tick it. The
PO, the PO lists, goods received and each GRN show the open follow-ups; staff clear each one
once it is resolved (`clearPurchaseFollowUp`), which records who and when, and keeps it as
history.

Board that came as another size or grade is booked in with what came written on its line
(`GoodsReceiptLineInput.notAsOrdered`). Those sheets are set aside: they cover no job, are not
offered to issue or as free sheets, and put the job back on Board to order until somebody who buys or
decides board accepts them (`acceptReceivedBoard`) or returns them. The old system took whatever was
booked in as the board ordered.

Why: the owner allows up to 10% over "with a warning so we can request credit" and asks the
supplier to send the rest of a delivery more than the approved 10% short (go-live
questionnaire U14 and U9, 2026-12-14). A supplier that agrees a different tolerance has it on
its record, and goods-in holds to what the buyer was shown when ordering. Damaged quantity stays in the received quantity and in
stock; writing it off is a stock adjustment. Migration
`20261220200000_receipt_follow_ups.sql`; `PurchasingRepo.receiveGoods`.

## Whole rolls can be received over the PO tolerance

**The old system** books any receive quantity against an open PO line, so a roll delivery
heavier than the order is simply booked.

**RL One** holds most goods to the supplier's tolerance above ("Goods in holds to a tolerance and
flags supplier follow-ups"), but not chipboard rolls, which are bought by weight (`per_ton`)
and arrive whole. A roll PO raised from a quote orders the exact pounds the job needs, so a
whole roll often lands more than the tolerance over. Beyond it, a roll line gets the same warning and
confirmation as any receipt above the outstanding quantity (`acceptOverReceipt`) and is never
refused with `OverReceiptRefused`. The over-receipt raises the usual "ask supplier for credit"
follow-up, whose quantity is the weight over the order and whose note says it was beyond the
tolerance, so the extra shows on the PO line, the PO and the GRN. Sheet board and every other
line keep the hard refusal beyond the tolerance.

Why: refusing a roll that is already on the dock blocks goods in, and the buyer cannot order a
fraction of a roll. The owner has not been asked yet; until they answer, rolls have no upper
limit beyond the confirmation, and nothing rounds a roll PO up to whole rolls.
`refusesBeyondOverReceiptTolerance` in `packages/domain/src/Purchasing.ts`;
`PurchasingRepo.receiveGoods`.

## Quote follow-ups, win chance and potential value

**The old system** raises a spec CRM task (default T1, due in 5 days) when a spec is quoted, and
keeps the chance of winning (0, 10, 20, 25, 33, 50, 66, 75, 80, 90 or 100%) and a read-only
potential value on that spec task. A lost spec records a lost reason code.

**RL One** (go-live questionnaire S4, 2026-12-14) raises the follow-up when a quote is
*sent* (`sendQuote`), not when a spec is saved, since quotes are their own records ("Quotes are
worksheets"). The task links to the quote (`crm_tasks.quote_id`), goes to the member of staff
linked to the customer's rep code, or to the quote's author when nobody is ("People are users"),
and falls due
`followUpDays` working days (Monday to Friday, default 5) later, with the task type in the
quoting settings (default T1), and a second follow-up `secondFollowUpDays` (default 10) working
days after sending, which sales asked for (a chase at 5 and at 10 days). A resend or a sent
requote keeps the open tasks, moved to the newest version; winning any version completes them,
and losing the quote completes them with the reason. Completing a follow-up can mark its quote lost,
as the old system's completion actions set a spec live or dead. The chance of winning lives on the quote (`rateQuote`, the old system's steps) and is
copied to its follow-up; the quotes list totals a weighted pipeline from it. Potential value is
an estimated value a year on the spec itself (`setSpecPotentialValue`), not on a task or a
version, and the customer record adds up its specs'. Marking a quote lost needs a lost reason
from the pick list (Setup → Codes, seeded with Price, Lead time, Quality, Lost to competitor,
No longer needed and Other) plus an optional note.

Why: the owner asked for a follow-up when a quote is sent, a win rating on quotes, potential
value on specs and lost reasons. A sales estimate changes with the account, not with the
design, so it belongs on the spec and not on a version. Lost quotes recorded without a code were
given the reason their note names, else Other. Migration `20261220910000_quote_crm.sql`.

## Reprints are marked "Copy" when asked

**The old system** prints a batch of invoices by number range and date (`SOPp016`), which marks
them printed, and reprints by number range and customer (`SOPp043`), which knows from the
invoice's status that it is a reprint.

**RL One** prints any number range, invoice date range and customer from Invoices > Print a
range (`/invoices/print`, `listInvoices` with `fromInvoiceNo`, `toInvoiceNo`, `from`, `to`,
`customerCode`), lowest number first, up to 100 documents, leaving void ones out. Printing records nothing (see
"Invoices are issued, not printed"), so RL One cannot tell a first print from a reprint: the
person printing ticks "Reprint" on the range form, or "Mark as copy" on any print page
(`?copy=1`), and every page then carries **COPY**. Company name, address, phone, email and tax
registration numbers print from Setup > Company (`company_settings`); a tax code's own
registration number wins for its tax.

An invoice or credit note amended after it was issued, in something it prints, is the exception,
since RL One knows that: it always prints **AMENDED** (or **AMENDED COPY**) with the date of the
last amendment, so the customer can tell it from the one they were sent.

Why: issuing is accounting's step, not the printer's. Migration
`20261221000000_invoicing_parity.sql`.

## Manual invoices: free-text lines, part prices and price credits

**The old system** takes a part or spec reference on every manual invoice line (`PCKt007a`),
resets the price to the spec's price for the quantity, and asks for a cost price when the part
has none. A manual credit line (`PCKt013a`) takes any price, and the invoice it credits is not
checked.

**RL One**:

- A manual invoice line can be free text (tooling, a one-off charge): it needs a price, and its
  cost is 0 unless typed. A line for a part takes its price the way an order line does, from the
  spec break quoted for exactly that quantity, else the customer's price list (a deliver-to
  price first), as it stood on the invoice date (`manualInvoiceLineDefaults`); the price stays
  editable. Its cost comes from the spec break at or below the quantity (a board part's sheet
  cost), and `createManualInvoice` refuses a part line with no cost from either.
- Only the customer's own parts, and parts that belong to no customer, can be picked. A spec
  that was never ordered has no part yet, so it cannot be invoiced from here.
- "Our order no." must be an order of the same customer.
- A credit line with no price credits quantity at the invoiced price, as before. A credit line
  with a price is a *price credit* (an overcharge): it credits that quantity at that price, up
  to the line's quantity and the value left to credit, and leaves the quantity left to credit
  alone (`invoice_lines.price_credit`).

Why: free-text lines are how RL Packaging bills tooling today; checking credits against the
invoice keeps credit notes from crediting more than was billed. The one exception is a credit on
account, below, for what was billed outside RL One.

## Credit notes on account

**The old system** raises any credit by hand (`PCKt013`): a typed invoice number, and lines nothing
checks.

**RL One** credits an invoice from the invoice, checked line by line ("Manual invoices: free-text
lines, part prices and price credits"). For a customer with no invoice in RL One to credit, a
credit on account is a separate kind (`invoices.on_account`, `createCreditOnAccount`): typed lines,
a reason, and the old invoice number as a reference only (`old_invoice_no`). Every screen and the
export file say it is on account and not checked against an invoice. It needs the permission
credit notes do (`invoices.credit`), is issued and posted the same way, and moves no stock.

Why: customers dispute and return goods the old system billed, and goodwill credits have no invoice
at all; refusing them would push those credits outside RL One, where the customer's sales and the
export file would miss them. Keeping it apart leaves the check on every credit that can have one
(audit gaps B-1 and D2-1, 2026-12-30). Migration
`20270212093319_credit_on_account_and_posting_undo.sql`.

## The wrong customer was billed

**The old system** credits the invoice and keys a new one by hand (`PCKt013`, `PCKt007`), and nothing
ties the two.

**RL One** bills it again from the credit note (**Bill another customer**): a manual invoice starts
with the lines the credit note credits, their quantities, prices and accounts, and the customer is
picked. The parts, order and tax code stay behind, being the wrong customer's. The credit note then
names that invoice as what replaces it. **Replaced by** takes an invoice of another customer only when
"The wrong customer was billed" is ticked (`setCreditReplacement`, `otherCustomer`), so a mistyped
number is still refused.

Why: a correction for another customer was refused as a mistake, and its lines had to be typed again.

## A credit note can take tax alone

**The old system** credits tax only with the goods it was charged on; accounting credits the line
and bills it again.

**RL One** can credit a line's tax and leave its goods billed, for one tax or all of them, up to
what is left ("Tax-only credits", [finance.md](finance.md)).

Why: PST charged to an exempt customer is corrected after posting, and crediting and re-billing the
goods makes sales look returned (audit gap B-16, 2026-12-30).

## Deposits

**The old system** has no deposits. One is keyed as a manual invoice (`PCKt007`) and taken off the
final invoice by hand; its pro forma orders (`PCKt021`) were switched off at RL Packaging.

**RL One** bills a deposit on an open order, by amount or as a percentage of its lines and one-off
charges, and takes it off the invoices that bill the order: the goods stay on them at their actual
quantities, with a "Less deposit" line under them. What is left over goes to another order of the
same customer or is credited ("Deposits", [finance.md](finance.md)). There is no pro forma document:
the deposit's own invoice is sent. The deposit is taxed when it is billed, and its tax comes off with
it. It goes to the account set for deposits on Setup > Codes > Income accounts, meant for the
customer deposits (liability) account, and comes off that same account.

Why: decided 2026-12-30 (owner delegated the choice). Billed by hand, a deposit was only right if
somebody remembered it on the last shipment (audit gap OE-2).

## Goods billed ahead that never ship are listed to credit

**The old system** does not know that an order line was billed ahead, so says nothing when it is
closed short.

**RL One** lists what was billed ahead on a line closed or cancelled since, tells the shipper so when
they close the line short, and counts it on the accounts dashboard until a credit note covers it. The
credit note is filled in but never raised by itself: a customer may take a deposit on the next order,
or the line may be opened again.

Why: the only sign was a column on the order, so the customer stayed over-billed (audit gap OE-1,
2026-12-30).

## A credit is never dated before its invoice

**The old system** takes any date on a credit (`PCKt013`).

**RL One** refuses a credit note dated before the invoice it credits, and a change of either date that
would leave it so. A credit starts at today, or at the invoice's date when that is later.

Why: dated earlier, the credit can fall in a tax period and an accounting period before the sale it
takes back.

## A credit note says whether the goods came back

**The old system** has a "Return Goods" tick on a manual credit (`PCKt013`), which is easy to leave
alone.

**RL One** asks, whenever a quantity of an item is credited: not returned, back in stock, or returned
and scrapped. It is kept on the credit note. Credits with no goods (price, percentage, tax, charges)
are not asked, and a customer return on the BOL answers for its own.

Why: an unticked box did not say whether the goods were lost, still with the customer or scrapped
(audit gap OE-5, 2026-12-30). Migration `20270212103320_deposits_goods_back_and_sent.sql`.

## Issued and sent are two things

**The old system** prints an invoice and updates it, and keeps no record that it was sent.

**RL One** keeps each time an invoice went to its customer ("Marking an invoice sent",
[finance.md](finance.md)), apart from issuing it. Neither waits for the other: an invoice can be posted
before it is marked sent.

Why: accounting issues in a batch and sends later, and "did they get it?" had no answer (audit gap
OE-15, 2026-12-30).

## Marking an invoice posted can be undone

**The old system** updates invoices to accounting once and for all.

**RL One** takes back a posting made by mistake, on sales invoices, credit notes and supplier
invoices, with a reason, for staff who may post. Who and why are kept.

Why: in RL One "posted" is a mark someone sets after keying into QuickBooks, not a transfer, so a
wrong tick would otherwise lock an invoice that accounting never keyed (audit gap B-8, 2026-12-30).

## Manual invoices from an open order

**The old system** takes "Our order no." on a manual invoice (`PCKt007`) as a reference, checked
against the customer (`ValidateOrder`); the lines are keyed by hand, and nothing on the order
records that they were billed. In Sage, accounting picks one of the customer's open orders and
the invoice fills from it.

**RL One** offers the customer's open orders under "Our order no." (`invoiceableOrders`): each
with its date, PO and, for staff who see prices, the value left to invoice. Choosing one fills
the PO, the delivery address, a line per order line with something left to invoice (its part,
price, unit, cost and PO; the quantity starts at what is left) and a line per one-off charge not
invoiced. Lines can be removed, quantities lowered, prices changed and free-text lines added. A
number typed that is not an open order is kept as a reference, as before.

What it bills **counts as invoiced on the order**:

- An order line billed this way is billed *ahead of despatch* (`invoice_lines.bills_ahead`). The
  despatch that ships it uses that quantity up first (`despatch_lines.prebilled_qty`) and bills
  only the rest: a despatch billed ahead in full has no invoice line for it, and none at all
  when nothing else is left to bill. An over-shipment beyond what was billed ahead is billed.
  The line's description says how much was invoiced ahead.
- What a line has left to invoice is its quantity, less what has shipped, less what is billed
  ahead and not shipped yet. `createManualInvoice` refuses more (`OverInvoiced`), a line of
  another order, a line made without invoicing, or a cancelled one. A lot price is billed once,
  whether by a despatch or a manual invoice.
- A one-off charge billed this way is marked invoiced, so no despatch bills it again. A charge
  billed on every despatch is not offered.
- Lines from the order are **invoice only**: the goods ship later, on a BOL. Unticking "Invoice
  only" (goods leave with the invoice, from free pallets) is refused for them, because only a
  despatch moves an order line's shipped quantity and closes it; a manual invoice that took the
  stock without closing the line would let the goods ship twice.
- **Voiding** the manual invoice hands its quantity and charges back to the order, unless a
  despatch has since shipped some of what it billed: then the void is refused (cancel that
  despatch first, or issue the invoice and credit what did not ship). Cancelling a despatch
  gives back what it used.
- **Crediting** a billed-ahead line gives back as much of the credited quantity as has not
  shipped yet (`invoice_lines.prebill_released_qty`); the next despatch bills it. What has
  shipped stays shipped, as on any credit. Voiding that credit note is refused once a despatch
  has billed what it gave back. A billed-ahead line is credited without returning goods (none
  went with the invoice: goods that come back are a return on their BOL), and an issued one's
  quantity is not amended.
- The order page shows each line's quantity invoiced ahead under what has shipped.

Manual invoices imported from the old system keep their order lines for reference but are not
billed ahead: their despatches billed as usual.

Why: accounting bills tooling and goods ahead of delivery from the order, as in Sage
(go-live feedback from accounting). Billing ahead without recording it would bill the goods
again on the despatch. Migration `20270116300000_invoice_order_lines_ahead.sql`.

## Invoice weights come from the despatch

**The old system** shows gross weight, net weight, volume and stillages on the invoice enquiry
(`SOPe002`); where it gets them is not documented.

**RL One** records gross and net weight (lb) and volume (ft³) on the despatch, typed by the
person despatching and optional (`createDespatch`), and counts stillages as the distinct
pallets on the despatch. The invoice shows the despatch's figures and date ("Despatched on");
a manual invoice has none.

Why: RL One holds no box weights to work them out from. Migration
`20261221000000_invoicing_parity.sql`.

## Kits

**The old system** lists a spec's bought-in components (`PCKt001db`: another spec or a bought
item, quantity off, supplier, cost per break) and folds their cost into the spec's cost per
1000. Create Order offers "Create Component Orders" for a multi-component spec. The
assembled product is one works order.

**RL One** makes a kit a spec whose version lists its components with a quantity per kit
(`spec_components`, entered on the spec page): other **specs**, or **bought-in parts** (parts
of kind `other`) with their usual supplier and what one costs. Ordering the kit raises:

- the order line's job as the **kit job**: its route is the kit's hand assembly (none when the
  components are only packed together);
- for each component, free stock of the component's latest version held for the kit job
  (allocated, or split off a pallet), and a **component job** for the rest, numbered from the
  stock job series and tied to the kit job (`works_orders.kit_wo_no`). Each component is made
  on its own job, as the owner asked (S1). The order can say to make every component new
  (`useComponentStock: false`); the kit job remembers it, so later amendments of the line hold
  no free stock either;
- for a bought-in component (a bought-in part or a bought-in spec), no job: what free stock
  does not cover is **proposed to the buyer** on Board to order, less anything already on order
  for the kit. As with job board, nothing is ordered until the buyer confirms the supplier,
  quantity, price and date. The PO line names the kit job, so goods-in holds the parts for it,
  and the kit shows the PO and what has come in. The buyer may round up; what the kits leave
  over becomes free stock when the kit job is completed. Cancelling the kit line frees the
  parts and leaves the PO to the buyer. A bought-in spec goes on a stocked-product PO, so it
  must be bought in to receive to stock; the PO orders the version the kit job was raised with
  without asking about a later one, and proposes the supplier's price on file when there is one.
  The proposal follows the part's buying terms on the kit's spec, as rl-erp's kit template
  costs it: the shortfall plus its overs %, rounded up, and at least its minimum order, with its
  one-time set-up spread over the price each (the PO's notes name it).

Amending a kit line's quantity or due date ("Order line amendments") carries to its components
with the kit job:

- More kits: free stock is held first, then a component job nobody has started is enlarged,
  else another component job is raised. Fewer kits: unstarted component jobs are cut, newest
  first (down to nothing is cancelled), then stock held for the kit goes back to free stock.
- A started component job (one being timed on the shop floor counts), or one with a step out with a supplier ([Outwork](#outwork)), is
  never resized. The amendment is refused when one would still make
  more than the kits need, until staff leave the job quantity alone; the plain line edit then
  changes the line only.
- Component jobs due with the kit move with it. One given a date of its own moves only when it
  would now be late.
- POs already raised, for board or bought-in parts, are flagged and never changed.
- The amend dialog lists what each component will do, and the line's history keeps what it did
  (`sales_order_line_amendment_components`).

`assembleKits` is the only way kits reach stock: it issues each component (quantity per kit x
kits) to the kit job from the pallets held for it, refuses when one is short, books the kits
against each assembly step as a **crew** (kits done, the crew lead and the crew size; no hours
per operator), and puts the kits on pallets allocated to the kit job. The crew lead is an
operator code and is required: every booking names its operator (P5), and for a crew that is
whoever led it. The lead and crew size are also on the kits' stock receipt, so a kit with no
assembly step keeps them. Crew bookings made before this rule keep their empty operator. A
kit job's steps cannot be booked or ticked complete any other way, and once the kits assembled
reach the job's quantity the steps and the job are complete, as booking any job's last
operation completes it. A kit's step can be sent out to a supplier ([Outwork](#outwork)): its
work coming back completes the step, never the job, which still waits for its kits to be
assembled into stock. The kit line is then despatched and invoiced as one item like any
other line. A kit costs its components (actual pallet costs when assembled; each component
spec's costed break when estimated) plus the standard assembly labour from its route (our own steps; one a supplier does is left out): set-up and run time x crew x the work centre's
labour rate. Kits do not nest, and a kit names specs, not versions: an order makes or takes
each component's latest version. Components follow the rule for any order (Q5): only approved
or live specs are ordered, so a kit with a component still to approve is refused, and an
approved component goes live with the order. A component can be listed on the kit's spec before
it is approved, so a new kit can be costed and quoted with new components.

Why: the owner needs kits (go-live questionnaire S6), each item produced separately (S1),
and said the assembly crew's time "would be hard to track" as labour is added to or taken off
it (P10), so labour is costed from the route rather than timed. Naming one lead does not ask
for anyone's time, so it meets P5 without going against P10. Components that are specs
carry their own design, route and stock, so making and stocking them works like any other
job; issuing them on assembly keeps the stock ledger and the kit's cost true. Bought-in
components follow the owner's "RL One proposes POs and a buyer confirms" (U1), and amendments
follow "options to adjust the job quantity" (S2). Migrations `20261221010000_kits.sql` and
`20261223300000_kit_gaps.sql`; `KitJobs`, `KitRepo`, `KitPartPurchasing`, `kitCosting.ts`.

A bought-in part's cost per quantity break: **the old system** keys a cost per break on the
component (`PCKt001db`). **RL One** keeps the buying terms rl-erp's kit template prices one
with (`legacy/js/templates/kit.js`): the cost of one, the supplier's minimum order, the overs
bought on top and a one-time set-up. The kit's cost at each break buys max(minimum, ⌈need × (1
+ overs)⌉) parts at the unit cost, plus the set-up, spread over the kits, so a small run
carries its minimum and set-up. Why: rl-erp is the owner's source for how prices are built
(2026-12-15), the terms are what the supplier quotes, and a kitted quote and a kit made on the
spec cost alike. The PO line is still priced at the unit cost; the buyer rounds up to the
minimum. Migration `20261230050000_spec_packing_and_charge_breaks.sql`; `boughtInEach`.

A product quoted in pieces: **the old system** keeps a partition's A and B pieces as components 1
and 2 of one spec (`dimwidth2`, `nodecal2`) and one board. **RL One** converts a quote whose
pieces each need their own blank and sheet (a custom quote's board lines), or that takes several
of one piece, into a kit with an item per piece, the kit
taking as many of each as the quote
puts in a unit; the pieces are approved with the kit's order (docs/quoting.md, "Kits and
pieces"). A laminated box stays one item, its inner sleeve with its own board. Why: Board to
order, the job sheet and the stock screen count only a spec's first blank, and a custom quote's
lines can be on different boards; as items, each piece's board is proposed, cut and booked like
any job's, through the kit machinery that already exists. `ConvertQuote`, `SpecDraft.kit`.
A partition is no longer a kit: see "Partitions are one item".

Partitions are one item: **OrderlineBOX** set partitions up as kits of a long-piece and a
short-piece item, and rl-erp prices each piece on a sheet of its own, always die cut on
chipboard (round 18). **RL One** keeps every partition as one item with one price, its long and
short pieces tracked underneath (Trello card 121, December 2026), and quotes it slotted or die
cut, the pieces together or separately (docs/quoting.md, "Partition cutting"). Die cut adds 0.5"
trim round the die; slotted adds none, chipboard included. Board is priced on the whole sheets or
roll footage used plus rl-erp's waste on the layout; stock sheets add 5% to the sheets to order,
not to the price; custom sheets add nothing. Converted, the long pieces are the item's blank and
the short pieces its second component, as the old system kept partitions (`dimwidth2`), with
their own ordered sheet and pieces a partition (`sheet2_*`, `pieces_per_unit`). Quotes saved
before keep their prices until requoted. Why: staff sell and make a partition as one thing;
the kits made two items to approve, stock and price for one product. Migration
`20270209182215_partition_pieces.sql`; `PartitionInputs.cutting`, `SpecPartition`.

Partition sheet layout: **the old system**'s partition calculator (`PCKt001y`) works out the A
and B pieces per sheet one piece at a time, and rl-erp lays each piece on a sheet of its own.
**RL One** lays whole partitions on one sheet (Trello card 54, December 2026, staff: "everything
for the sheet size to work with the correct multiple on each 1 sheet size for the order", e.g. 4
rows of 2 long and 3 short pieces, 4 up). The sheet is cut in strips the partition's height wide,
each carrying pieces end to end; sets a sheet is the number up and sheets = partitions ÷ sets a
sheet. A partition laid out this way converts to one item cut from that sheet, as the old system
kept it, not a kit of pieces. A quote saved before this keeps each piece on its own sheet, and
so its prices, until someone switches it; that choice stays on the form. Why: one sheet size
per order is what staff order and cut. `partition/sets.ts`, `PartitionInputs.sheet.layout`.

A partition's sheets from its pieces: **OrderlineBOX** kept many partitions with the sheet as the
blank, one out, so its board was one sheet a partition. **RL One** works the number out from the
item's piece list whenever the pieces, the sheet or the number out change: whole partitions a sheet
when they are cut together, pieces a sheet when apart. Strips run along the sheet's length, so the
flute stands up in the partition, and across it only when none fits along. A number a quote laid
out or somebody typed stands when that many can be cut, and a bigger one is refused. The working is
shown on the item, Board to order, the board decision and the job sheet, for the cutter to check.
An item with no piece list is not counted this way. `packages/domain/src/PartitionSheets.ts`,
`settlePartition`.

Partition pallets: **the old system** has no pallet pattern for partitions (`PCKt001p` is metric
and never shown at RL). **RL One** works out assembled partitions on a pallet (Trello card 56):
collapsed flat, in bundles of a multiple of 5, bundles a layer either way round and layers up
to the box quotes' stack height. How thick a collapsed partition is is not written anywhere:
RL One takes one board a piece, (long + short pieces) × caliper, with a factor on Quoting rates
("Collapsed: boards per piece", 1) for RL to correct. `partition/pallet.ts`.

## Outwork

**The old system** routes a supplier's step through a work centre made for it (RL's `OP1`, outside
digital printing), so the step is planned and booked like a machine's. Its purchase order is an
ordinary sundry PO (50xxx) with the job number typed on a line, and nothing ties the two
together: receiving the goods does not touch the step, and someone books it by hand. A bought-in
product has its own back-to-back PO (40xxx), raised with its sales order line.

**RL One** ties the purchase order to the work:

- **One step.** A route step (on a style, a spec or a job) can name an outside process. A step
  whose operation code is flagged outside process (WIPm003, RL's `OP1`) always does: the
  outside process of the operation's code, else the machine's, unless another is given; with
  neither, the step is refused, and it cannot be brought in-house or dragged onto such a machine. It keeps
  the machine it would run on in-house, so it can come back with its standards. A step done
  outside is never planned, suggested, timed or booked here. Its PO is raised from the job:
  supplier, quantity, price and due date, numbered from the one purchase series, with the
  category Outwork. The supplier may count something else than the job does
  (sheets that make two boxes, or one lot at one price); the order covers all that is left of
  the step.
- **The whole item.** Any open order line can be bought complete from a supplier on a
  back-to-back PO linked to the line, not only a spec marked bought-in. If the line has
  a job, the job comes off the plan. It is refused once the job has started, has board on order,
  or is a kit: send its remaining steps out instead. Cancelling the PO puts the job back on the
  plan.
- **From the quote.** Outside work priced on a quote is a step of the item converted from it, and the
  step's PO starts with the quote's supplier, price and shipping (`spec_versions.outside_work`,
  `quoting.md`, "Outside work and bought-in parts"). Shipping is a charge of its own on the PO.
- **Its board.** The board of a job is wanted the board lead days before the work of a supplier's step
  is due back (or before our next planned step, while it is not on order), not only before our own
  first step (`FIRST_PLANNED_ON`).
- **Out and back.** Each send-out is recorded against the PO line (a negative quantity corrects),
  for the record only: it is not capped, and neither board nor earlier steps are checked first.
  Coming back is the PO's ordinary goods receipt. Received work books the step (damaged pieces
  as scrap), and the step is complete when its PO line is; if it is the job's last step, so is
  the job. A bought item goes into stock on pallets allocated to the line's job, which is then
  complete.
- **A line with no job** (an order from stock) gets its bought goods as free stock. A despatch
  takes pallets bought for the line first, and those bought for another line last, but does not
  refuse them.
- **Changing the order.** An outwork line can be edited like any sundry line, but stays with its
  job. Counted in another unit (1 LOT for 1,000 boxes) it still covers as much of the step; the
  unit is fixed once work has come back.
- **Cost.** What was received, at the PO price (times the PO's exchange rate, if it has one), shows on the
  job beside its material and labour, as do sundries bought for the job ("A sundry bought for a job adds to its cost").
  Finished stock still goes in at the order line's cost price, as before.
- **Due back** shows on the job, the order and the planning screen, and suggested plan dates for
  the steps after it start no earlier than that day.

The old-system import reads a step on a work centre that is also an outside process code as
outwork.

Why: go-live questionnaire P9 (2026-12-14): work goes out "not often, sometimes the whole box,
sometimes printed sheets", "we usually need a PO", "sometimes it is the whole item, sometimes a
step in the process". Linking the PO means receiving the goods is the only thing to do when they
come back. Approving POs waits for the owner (U5, U6, U13). Migration
`20261222100000_outwork_and_crew_labour.sql`; `OutworkRepo`, `outwork/returns.ts`,
`production/outworkSql.ts`.

## Hand work is booked by crew

**The old system** books hand assembly and stripping like a machine, with hours, but RL's work
centres for them carry a crew of 0 (and stripping a speed and rate of 0), so their time costs
nothing.

**RL One** books hand work by crew: who led it, how many people, and how many pieces; no hours.
A work centre whose only capabilities are Assembler, Stripper and Hand work is hand work (the
import ticks them for RL's "Hand Assembly", "Stripping" and "Labour only" work centres). Its
labour is worked out, not timed: crew size x (good quantity / the step's run speed) x the work
centre's labour rate, with no set-up. The booking shows those standard labour hours, the job's
labour cost uses them, and a correction is costed with the crew it corrects. Kit assembly books
its crew the same way ([Kits](#kits)).

In the production reports, crew bookings count their quantity but are left out of Production
efficiency and of good-per-run-hour totals: with no hours booked, the standard hours they earn
would lift every figure they are in. Production valuation values them with the crew booked and no
set-up, the same labour as the job shows.

Why: "they have a crew that we can add or subtract labour from. Time would be hard to track from
them" (go-live questionnaire P10, 2026-12-14). The run speed does not change with the crew, so
twice the people on the same quantity cost twice as much; a work centre with no run speed or
labour rate costs nothing until one is set. Migration
`20261222100000_outwork_and_crew_labour.sql`; `BookingService`, `LABOUR_COST` in
`production/rows.ts`.

## Fixed roles, not security groups

**The old system** ticks 12 security groups (IT, Director, Personnel, Sales, Accounts,
Purchasing, Engineering, Planning, Stores, Shopfloor, Supervisor, Team Leader) on each user
(`UTLm001`) and on each program (`UTLm002`); a user sees a menu entry when they share a group
with it. Spec Pricing Access (`PCKs026`) is a separate per-user setting, and some screens
(operation codes, credit-check overrides) ask for a password instead.

**RL One** has a fixed list of permissions (each area's view and edit, plus actions such as seeing
prices, seeing costs, approving quotes, booking production, adjusting stock, issuing invoices and
managing users) and thirteen fixed roles built from them: Admin, Manager, Sales/CSR, Order desk,
Quoting, Production/Planning, Shop floor, Purchasing, Warehouse/Shipping, Accounts, Read-only,
Driver (driver mode only, added with transport) and Outside designer. Admins give roles on Setup >
Users and roles; a user can hold several and their permissions add up. Every RPC names the
permission it needs, and the server refuses the call without it, so locking a menu entry is never
the only protection. Prices and costs are blanked on the server for users without permission to see
them, which replaces Spec Pricing Access. So are customer contact details (addresses, phone numbers,
emails, contact people, payment terms and credit standing) for the Shop floor role, which the old
system shows to anyone who can open the screen: the plant owner's rule is that operators see a customer's name, to label skids, and nothing else about it ([auth.md](auth.md)).
Approving prices (The old system's Approve Prices, `PCKt015`, limited by Spec Pricing Access) needs
`quotes.approve`: moving a spec to approved is refused without it (`setSpecStatus`), and a quote
approver must both be named in the quoting settings and hold it (while nobody named holds it, anyone
who does may approve, so no quote is stranded). Nobody signs in with a password: a new Microsoft 365
sign-in waits for an admin to give a role. There are no screen passwords.

The roles are sized to the jobs people do, so nobody needs Manager or Admin to do their own
work. With ten roles, the order desk (which takes an order from entry through its purchase
orders, paperwork and shipping to its invoice), the warehouse and the people who keep the
rates all needed Manager, which gave them everything. So:

- **Order desk** holds what an order passes through, and **Warehouse / Shipping** receives,
  issues board, keeps stock and ships, with customer addresses but no customers, quotes,
  invoices, prices or costs.
- **Quotes are split from items** (`quotes.view`). The floor and the warehouse need the
  item and its drawings; a quote carries prices and the customer.
- **Receiving is split from buying** (`goods.receive`): the warehouse books goods in and
  returns them without being able to raise or change a purchase order. Purchasing no longer
  ships.
- **The company's tax registration numbers are accounting's and an admin's** (`company.tax`): the GST
  number prints on every invoice, and accounting is who has it. The rest of Setup > Company stays with
  an admin, how to pay above all: a changed bank account there sends customers' money elsewhere.
- **Credit status, credit limit and payment terms are accounting's** (`credit.edit`), and so is
  how many orders a pro forma customer prepays. Sales keep the rest of the account and see
  those greyed out. The old system keeps them on
  Customer Details, open to anyone who can open the screen.
- **What quotes are priced from is quoting's** (`rates.edit`: rate tables, board prices,
  grades, supplier prices). The quoting settings, with the approver list, stay with managers.
  Machines and the floor's switches are the production office's (`machines.edit`), and the
  die and plate register has its own permissions (`tooling.view`, `tooling.edit`).
- **Deleting items for good and archiving old items in bulk are a manager's** (`setup.edit`);
  the old system leaves Delete Specifications (`PCKs004`) and Archive Specifications
  (`PCKs020`) to whoever has the menu entry.
- **An outside designer gets one page**: the design requests we send them ("Design requests are
  records"). They sign in with their own address, as a
  guest of the company's Microsoft 365, only after an admin adds them, and can hold no other
  role ([auth.md](auth.md), "People outside the company").

Why: owner decision (2026-12-14). A few fixed roles are easier to reason about and test than
a matrix of groups and programs that admins maintain, and permissions in code can be checked
at compile time. The roles were resized to the jobs (owner decision, 2026-12-30) after an audit
found nearly everyone holding Manager or Admin. `packages/domain/src/Permissions.ts` (roles),
`RpcPermissions.ts` (what each RPC needs), migrations `20261221100000_staff_roles.sql` and
`20270211120406_roles_fit_jobs.sql`; [auth.md](auth.md) describes it.

## Supplier buyers, nominal codes and order addresses

**The old system** gives a supplier a 2-character buyer code checked against its buyer table
(`ValidateBuyer`), shows the default nominal code (`defnom`) read-only, and never deletes a
supplier's numbered order address. The PO order book shows a buyer per line.

**RL One** keeps buyers as a reference code list (`buyer`, on Setup › Codes), like reps, and
checks a supplier's buyer against the active codes; a buyer is not
tied to a staff login. The buyer belongs to the supplier, not to each purchase order, so the
PO order book shows and filters by the supplier's buyer. The default nominal code is free
text that staff can edit, since the ledger lives in QuickBooks. An order address can be
deleted while no purchase order uses it; one that is used can only be made inactive. A
contact is marked main on the contact itself, and marking another clears the old one.

Why: buyers who order but never sign in still need a code, and a separate buyers table would
duplicate Setup › Codes. RL One has no chart of accounts to pick a nominal code from. An
address added by mistake should not stay on the list forever, but one a PO names must stay
so the PO still reads true. Migration `20261222000000_supplier_details.sql`.

**Country.** The old system gives a country to import suppliers only (`homeimp` I), keeps the
rest of an address as free lines, and gives an order address no country. RL One keeps a
two-letter country on every supplier and order address: CA unless changed (a new order address
starts on its supplier's), set from a US state or Canadian province as it is typed, and the
supplier and address forms refuse a state with the wrong one of the two ("WA is a US state: the
country is US"). With any other country the province (still two letters or blank) is not checked
against it, since RL One keeps no list of other countries' regions. The country shows on the supplier's page and its printed PO
when it is not CA. The check is on the forms only: a supplier's country decides no tax.
Why: a US or other import supplier's printed PO address should give its country, and one
address shape serves customers and suppliers alike.

## Sundry and stocked-product purchase orders

**The old system** raises a sundry PO on `POPt001` and a stocked-product PO on `PCKt016`, then
adds lines on `POPt001b` and `PCKt016a`. A sundry line takes a department, cost centre and
nominal (`expdept`, `expcc`, `exp1`) and, on a foreign PO, a local price next to the currency
price. A stocked-product line asks "THIS IS NOT LATEST VERSION - USE LATEST INSTEAD??" for an
older spec version, and resets the price to the supplier's price on file (0.00 when there is
none) every time the quantity changes. Pack size is ignored on a new line, and saving a
completed line reopens it.

**RL One** uses one New PO dialog for both types: it raises the header, then lines are added
on the PO's page.

- **Expense coding:** department, cost centre and nominal are free text on sundry lines
  only. The nominal defaults to the supplier's default nominal code.
- **Exchange rate:** a foreign PO holds one optional rate (home currency per supplier
  currency, CAD today) on its header. RL One shows each line's local price and value from
  that rate. It keeps no rate table, and refuses a rate on a CAD PO.
- **Stocked-product lines:** a line must be a bought-in, receive-to-stock spec's finished
  part ("not a purchased product" otherwise). An older version is refused with
  `NotLatestSpecVersion`, which names the latest part, until the buyer passes
  `acceptOlderVersion` ("Order version N anyway" on screen).
- **Product prices:** they are kept per supplier and part, on the supplier's Product prices
  tab. A new line takes the price, unit, pack size and supplier reference on file only for
  fields the buyer leaves blank. The price is taken only when its unit matches the line's
  unit. A quantity change never resets the price.
- **Pack size and supplier reference:** these exist on stocked-product and back-to-back lines
  only, and are saved on a new line too.
- **Completed lines:** saving one leaves it complete unless its quantity is raised above what
  was received, which reopens it.
- **Sales order on a sundry PO:** the old sundry PO header has one optional **Manual Order**
  box (`manorder`), which the functional doc reads as the sales order or job the PO is for (an
  order and its first job share a number there) and which nothing checks on screen. RL One
  has **Sales order** on a sundry PO's header, in New PO and Edit, and checks the order
  exists. It is a reference: the PO shows on the order, fills the PO order book's Sales order
  column and prints "Our order", but adds nothing to a job's cost and holds no stock. The job
  goes on the line, for something not kept in stock ("A sundry bought for a job adds to its
  cost"). A PO raised for a job (outwork, kit parts) has no Sales order field: its lines
  already name the job, and so its order.
- **Stocked items that aren't sold:** tape, pallets and other stock parts are bought on a PO of
  the type Stocked products, not on a sundry one, so receiving them adds to their stock.

Why: one dialog keeps the entry flow the same for every PO type. RL One has no chart of
accounts or department table to check codes against, since the ledger lives in QuickBooks.
A per-PO rate records what the buyer agreed without building currency tables. Asking once
about an older version, and keeping prices the buyer typed, avoids silently changing what was
ordered. Migration `20261222020000_sundry_and_stocked_pos.sql`. The old system's docs show
the Manual Order number used only as a reference, so RL One keeps it one.

## Standard PO notes are picked into the PO's notes

**The old system** keeps four standard purchase notes, A to D (`PCKm013`). **Std Narr** on the
sundry PO (`POPt001`) inserts one into the PO's narrative, and the PO notes popup at order
entry (`PCKt001en`, 6 lines of 47 characters) offers them for the board PO raised with the
order. Whether the notes on bought-in and back-to-back POs offer them is not documented, nor
whether a note replaces what is typed. A PO has a narrative and, on board and bought-in POs,
that separate notes block.

**RL One** keeps any number of notes in the Standard PO notes code table, each a block of text
of any length. **Add standard note** on New PO, on a PO's Edit and on the back-to-back dialog
copies one into the PO's single notes field, after what is already typed. The PO keeps the
text, not the note's code, so changing a note later changes no PO. A PO raised elsewhere
(Board to order, "Order the board now" at order entry, rolls, kit parts, outwork) gets a
standard note through Edit before it is printed. Nothing is added automatically.

Why: every PO type has one notes field and one Edit dialog, so one button covers them all.
Adding after the typed text never loses what the buyer wrote and lets two notes go on one PO;
the old system's docs do not say which it does. `standard-note-picker.tsx`,
`_staff/setup/codes.tsx`.

## Order book reports and PO acknowledgements

**The old system** runs Outstanding Orders (`PCKp050`), Outstanding Orders by Customer
(`SOPp022`), Outstanding P/Orders (`PCKp025`) and P/Orders by Supplier (`PCKp040`) through
Print into a CSV or PDF spool file. On the PO Order Book (`PCKt008`) staff toggle a
supplier acknowledgement (`OrderAckn`) behind a "Change Order Acknowledgment Status?" prompt
and type an expected value (`Value`) on each row.

**RL One** shows the four reports as screens under Reports that filter, print landscape and
download CSV, like the production and stock reports.

- **Free stock** on the outstanding orders reports is the part's stock not held for a job or
  kit right now, as the stock lists count it, not as at a past date.
- **Routing** lists each operation of the line's job: sequence, machine, operation code, and
  its planned date or "done".
- **By customer** shows the outstanding value by default, or free stock when asked; staff
  without `prices.view` see free stock only.
- **PO report dates** apply to the date the report sorts by: the due date, or the PO's order
  date. A report of every line, not only outstanding ones, needs a range of at most 366
  days. A due-date range leaves out lines with no due date; with no range they sort last.
- **Acknowledgement** is a tick on each PO line, without a prompt. RL One records who ticked
  it and when; unticking clears both.
- **Expected value** left blank means the line's own value. It is a cost, so entering one
  needs `costs.view` as well as purchasing edit. The received value is the received
  quantity at the line's price after discount.
- **Customer and spec** on an order-book line come from its sales order line, else its job,
  else the finished part it buys; the customer can also come from the PO's sales order.

Why: there is no report runner. The shared report screens print and export the same rows. A
tick is easy to undo, so a prompt adds a click and protects nothing. Who and when tell the
buyer who spoke to the supplier. The supplier invoices, invoiced value and "Inv comp" on each
line are worked out from matching ("Supplier invoice numbers come from matching", below).
`OrderReportRpcs` (`packages/domain/src/OrderReport.ts`),
`OrderReportRepo`, `apps/web/src/routes/_staff/reports/`, `po-lines.tsx`; migration
`20261223000000_po_order_book.sql`.

## Slotted blanks: glue tab on the width panel, closing panel short

**The old system** lays a regular slotted box out from its style formula (`PCKm003b`), its
panels in the order width, length, width, length, glue flap, with the end width panel carrying
1/8" less allowance than the others ([01-sales-estimating.md](functional/01-sales-estimating.md)
3.3).

**RL One** lays out RSC, HSC, FOL and sleeve blanks from the glue tab as glue tab | W | L | W
| L: the tab joins a width panel, and the closing length panel, which glues over the tab, is
one board caliper (the flute's allowance table) shorter than the other length panel. The blank
length is short by the same amount, and the job sheet draws the blank in that order from the
spec's stored scores.

Why: the general manager asked for the glue tab on the smaller width panel and for the last
panel to be reduced by about the board's thickness (December 2026 docket review). Specs
already on file keep the scores they were made with; the drawing follows the spec, so the
CAD always matches what the slotter is set to, and a docket whose glue tab joins a length panel
says to check the spec. `blankOf`, `scoreLayout` (quoting geometry).

## Styles follow FEFCO

**The old system** works a spec's blank out from its style's components and their element
formulae (`PCKm003b`/`PCKm003c`: up to twelve elements per component, each a sum of factors of
L, B, H, F and other elements plus an allowance), a formula set per style and flute.

**RL One** gives a style the FEFCO family the quote engine lays out (`blank_layout`: 0201 RSC,
0200 HSC, 0203 FOL, sleeve, tray, 5-panel wrap, pad, die cut) and works the blank and scores out
from that and RL One's per-flute allowance chart (the quoting rates' `allow` table), the same
geometry quotes use. A style keeps its components (up to five, with a quantity a box) and
the old system's three dimensions modes; no formula language is stored. A style with no layout,
or with manual dimensions, has its blank keyed. FEFCO styles the engine does not draw (0204
CSSC and others) have no layout until it does.

Why: the owner decided (2026-12-15) that box styles follow FEFCO with RL One's allowance chart,
with the glue tab on the smaller width panel ("Slotted blanks" above); one geometry for quotes
and specs keeps a spec's blank equal to the quote's. Migration
`20261230040000_styles_flutes_spec_costing.sql`; `seedSpecCosting`, `SpecCostingRepo.fillNew`.

## Edit item recalculates the blank unless it is typed over

**The old system** works a specification's blank out again when staff press `Dimensions`, and
its costing screen has `UpdateComponents` ("Update Blank Sizes - Are You Sure?") to override the
blank sizes and `UpdateScores` / `ResetScores` for the scores
([01-sales-estimating.md](functional/01-sales-estimating.md) 2.7, 3). Scores are typed as text.

**RL One** works the blank, scores and ordered sheet out again on Edit item whenever the style,
a size, the glue flap, the number out or the trim changes, on the quote engine (`specBlankOf`,
so an item and a quote for the same box agree). A value staff type over is kept and flagged
manual (`spec_versions.blank_manual`, `scores_manual`, `sheet_manual`), with Recalculate. A
flag is NULL on versions saved before RL One kept it: Edit item shows such a value as manual
where it differs from the calculation, and saves the flag. An item with no ordered sheet keeps
none (the job sheet already works it out from the blank). Scores are a row each.

Why: staff asked (Trello, Edit item) for the blank never to be left out of step with the box by
accident, without losing a blank they set on purpose. Existing items keep their stored blanks:
this release changes none of them by itself. Migration
`20270122000000_spec_calc_overrides.sql`.

## Specs are costed on the quote engine

**The old system** costs a spec from its board's price per 1000 ft² band (in the supplier's
currency at the spec's exchange rate), the route's machine labour and overhead rates
(`WIPm002`), cost centre percentages, and a standard markup on cost (`stdmargin`).

**RL One** costs a spec made without a quote on the quote engine (docs/quoting.md, "Costing a
spec"): the board from the supplier price books (tiers, adders and upgrades, US$ books at the
quoting FX), process cost from the quoting rates' machine rows that the route's machines map to,
and the price from the engine's gross-profit margin, rounded as a quote's unit price. A row whose
machine has an hourly rate on Setup › Machines takes it from there ("Quotes read machine rates from
Setup › Machines", below). The cost centre on a route row is not used for costing.

Why: rl-erp is the source of truth for prices, rates and formulas (owner, 2026-12-15), and a
spec costed differently from the quote that won it would disagree with it.

## Quotes name their ink colours, and an item holds six

**The old system** keeps up to five colour names on a specification, typed there; its quotation
carries what the specification says, and nothing marks an ink as a special one.

**RL One** prices the quote first, so the colours are named on the quote (docs/quoting.md, "Ink
colours"), each marked stock or custom, and converting it names them on the item and so the job
sheet. An item holds six colours (migration `20270114300000_quote_inks.sql`), as many as a quote
prints. A custom ink can carry a set-up cost (Setup › Quoting rates); it is 0 until staff set it.

Why: office feedback asked which colours a quote is for, and a custom ink costs more than one
kept in bulk. With five on the item, converting a six-colour quote dropped the last one.

## Die and plate locations come from the tooling register

**The old system** keeps a location (10 characters) on each spec's origination record
(`PCKt001o`), one per tool type, beside its status, suppliers and charge.

**RL One** keeps where each cutting die and print plate is kept on its entry in the tooling
register (`tooling.location`), matched to the spec by the die or plate reference as the
register matches specs (kind, case and spaces ignored). Every spec and version using a die
shows its place; it can be set or moved from the register or, on any spec status, from the
spec's Tooling panel (`setToolLocation`, which adds a reference the register does not have
yet), and the job sheet prints it in the DIE CUT and PRINTED bands.

Why: the floor asked for the die and plate location on the docket so tooling can be found
before a run, and a die shared by several specs is in one place. Moving a die is not a design
change, so it must not need a new spec version. `SpecRepo.setToolLocation`,
`spec-tooling.tsx`, `JobSheetRepo`, `job-sheet-document.tsx`.

## Board top-ups, cancelled receipts and PO sends

**The old system** shows a job's board shortage on Board Shortages (`PCKe009`) until it is
covered, deletes a goods receipt with "CANCEL Receipt" on `PCKt006`, and locks a PO once it is
printed (`orderslocked`).

**RL One**:

- **Top-ups.** Board to order counts what already covers a job, in sheets: still to come on its
  board PO lines, on pallets held for it, and issued to it net of returns. A job with none is
  proposed in full; a job with some is proposed for the rest only once it is short by more
  than its board supplier's shipping tolerance (default 10%). Sheets are counted whatever their
  size, so board ordered at another sheet size is taken at face value; only a spec with a
  second component splits them, board of the second component's sheet size covering that
  component's line and the rest the first's.
- **Jobs with no board.** A job whose spec names no grade or stock sheet cannot be proposed;
  Board to order lists it apart, linking to the spec, so the page never reads as if every job
  had its board.
- **Cancelling a receipt** keeps the GRN, marked cancelled with who, when and why (the Goods
  received list shows it marked Cancelled, its quantity struck through), and undoes what it
  did: its pallets are emptied with a `goods_receipt` movement the other way, its
  quantities come off the PO lines (which reopen), its supplier follow-ups are cleared, and
  outwork it booked comes off the job step, which reopens. It is refused once any of its stock
  has been issued, moved, allocated, adjusted or despatched, or when the job it booked onto is
  no longer open (reopen the job first).
- **A whole PO** can be cancelled, whether or not goods have come on it ("Cancelling a PO that goods
  have come on", below).
- **Sending.** A PO is emailed to the supplier, printed or saved as PDF from its own page.
  Emailing it records the send; "Mark as sent" records how it
  went (email, phone, post, other), to whom, a note, who and when, and locks the PO ("Printed
  POs lock", below). Once unlocked and changed it can be sent again, and each send is kept, as
  quotes do.

Why: a job that got part of its board (a short delivery, a quantity raised later) has to be
ordered again, but a few sheets short within the supplier's tolerance is normal and would keep
the job on the list for good. Deleting a receipt loses the record of what happened; refusing
when stock has moved keeps the ledger true. The send log tells the buyer whether the supplier
has the latest version. Migration `20261228150000_purchasing_gaps.sql`;
`BoardPurchasing`, `PurchasingRepo.cancelGoodsReceipt`, `cancelPurchaseOrder`, `recordSent`;
`apps/web/src/routes/_staff/purchasing/$poNo_.print.tsx`.

## Whose turn it is

**The old system** has no queue of work per person: each step has its own enquiry (unapproved
specs, board shortages, overdue POs, the despatch list) that someone has to think to open. An
order line's "Prt Ackn" flag says an acknowledgement printed, not whether the order changed
after. Saving a sales order for a bought-in spec raises its 40xxx supplier PO with the order.

**RL One** puts a "Waiting on you" panel on the dashboard (`workQueues`): quotes to approve,
specs to approve, orders to acknowledge, jobs needing board, bought-in lines to order, overdue
PO lines, board in but not issued, jobs to book to stock, lines ready to ship and despatches
missing proof of delivery. Each count links to the list behind it, and each shows only to the
roles whose permission acts on it. An order is "to acknowledge" until it is marked sent, and
again when its PO, delivery address, instructions, lines (part, quantity, price, due date,
line PO) or charges change after that: the sent version is kept as a digest
(`sales_orders.ack_sent_digest`) and compared on read. Each job shows where its board is (to
order, ordered and due, late, in, issued, from stock) on its page, the planning board and the
tablet, worked out from its POs, receipts and issues (`jobBoardStatus`). Order entry can
raise a bought-in line's supplier PO with the order, for staff who may raise POs ("Raise the
supplier PO now"). Otherwise the line waits on Board to order with the cheapest supplier price on
file for the item, and the buyer raises one back-to-back PO per supplier and order
(`raiseBoughtInPurchaseOrders`).

Why: each person should see when it is their turn without checking every list
(docs/quote-to-invoice-gaps.md, "Across every step"). Bought-in POs follow job board, which the
owner asked to be proposed and confirmed by a buyer (go-live questionnaire U1). Migration
`20261228100000_order_ack_digest.sql`; `packages/domain/src/Queues.ts`, `apps/server/src/queues/`.

## A despatch can be cancelled until its invoice is issued

**The old system** has no screen that undoes a confirmed despatch: a wrong one is invoiced, then
credited, and the stock and order are put right by hand.

**RL One** cancels a despatch with a reason ("Cancel despatch" on the despatch note, the
`despatch.edit` permission that creates one) while its invoice is still pending. The stock
goes back on the pallets it came from, each order line's despatched quantity is worked out
again from its other live despatches and the line (and its order) reopens whenever anything
is left to ship, whichever despatch closed it; one-off order charges go back on the order and
the pending invoice is voided. Once the invoice is issued the despatch stands: the screen says
so and points to a credit note, and the server refuses.

Why: a despatch typed against the wrong line or a truck that never came is common, and
crediting it leaves the stock and order wrong (docs/quote-to-invoice-gaps.md 5.1, 5.2). An
issued invoice has gone to the customer, so it is corrected the way any issued invoice is.
`DespatchService.cancel`; `cancel-despatch-dialog.tsx`.

## Invoices are corrected before they are issued, and amended with a reason until posted

**The old system** amends a printed invoice on Maintain Printed/Updated Invoices (`PCKs025`):
customer PO, price, per, VAT code, cost price, date and narrative, each behind a confirm, and
keeps no record of what changed.

**RL One** corrects a pending invoice or manual invoice freely ("Edit" on the invoice,
`updatePendingInvoice`, the `invoicing.edit` permission that raises manual invoices): the customer
PO and notes, each line's price, tax code and PO, and a charge's quantity (how many pallets), and
adds a charge that was forgotten. The invoice date is set when it is issued (`issueInvoices`). Once
issued and until posted, it is amended ("Amend", `amendIssuedInvoice`, the `invoices.amend`
permission) with the same values as `PCKs025` and each line's quantity, which the old system only
shows, and a reason is required: every changed value is kept with the old and new value, who and
when (`invoice_amendments`). A posted invoice is corrected by a credit note (one marked posted by
mistake can be put back, "Marking an invoice posted can be undone"), and a credited line keeps its
quantity, price, per and tax code. An amended quantity changes what is billed only: the
BOL, the order and stock keep theirs. An issued credit note is amended or voided under the same
rule, a reason kept and nothing after posting: its quantities and price credits stay within what the
invoice has left to credit, and a line that put goods back into stock keeps its quantity.

Why: in RL One the pending state is the one the old system's "printed, not updated" stands for,
and an issued invoice has reached the customer ("Invoices are issued, not printed"). Amending it
leaves the customer's copy and ours different, so RL One says who changed what and why, and
stops once accounting has posted it ([finance.md](finance.md)). The quantity was added because
accounting needs to correct it before posting, without a credit note (2026-12-17).

## An issued invoice keeps the account's details

**The old system** reprints an invoice from what it holds (`SOPp043`). Our notes don't say whether
the address and terms on a reprint are the invoice's own or the account's of that day.

**RL One** keeps them with the invoice when it is issued: the billing and delivery address, the
payment terms (so the due date), the customer's tax number and its rep (`rep_code`). Changing the
account later changes no invoice already issued. A pending invoice follows the account. Issued on
the wrong details, an invoice takes the account's again with **Amend** and a reason
(`accountDetails`), kept in its history, until it is posted; its rep stays. A credit note takes the
rep of the invoice it credits, so it comes off the sales of whoever had them. The register and the
export file still name the customer as it is called now.

Why: moving a new customer from prepaid to 30 days gave every old invoice a new due date, and a
reprint for an auditor no longer matched what was sent. Decided 2026-12-30 (owner delegated the
choice): the rep is kept too, because moving an account to another rep must not move its past sales.
See "Sales by rep and the commission base". The database keeps them, whatever issues the invoice
(the `keep_invoice_account` trigger). Migration `20270211171922_invoice_account_snapshot.sql`, which
gave the invoices already issued the details they showed that day: nothing older was on file.

## A forgotten charge is added to a pending invoice

**The old system** bills a shipment's charges from its order, and seems to let pallet charges be
added to an invoice before it is printed (`PCKm012p`, inferred). Any other charge missed at shipping
needs a manual invoice (`SOPe002`).

**RL One** adds it to the invoice while it is pending: **Edit**, then **Add charge** (a charge item
from Setup > Codes, or typed; `updatePendingInvoice`, `addLines`). A line added this way can be taken
off again until the invoice is issued; the lines the shipment raised stay. It bills its quantity
times its price and marks no charge on the order as invoiced.

Why: the customer gets one invoice for one shipment, not a second one for the die charge.

## A credit override lets one order or one despatch through

**The old system** keeps a password-protected list of customers whose credit check is overridden
(`PCKs017`: customer, user, date), which stays until someone deletes it.

**RL One** gives an override for one order (and the lines later added to it) or one despatch,
with a reason, to staff with `credit.override`. The order or despatch it lets through uses it
up and is recorded with it; an unused one can be cancelled. Nothing is deleted.

Why: the task is letting one shipment or order through for an account on stop; an override
that stays open lets every later order through unnoticed. Keeping the reason and what it let
through is the record credit control needs ([finance.md](finance.md)).

## Each invoice line carries its own order and PO

**The old system** prints one customer order and PO per invoice, from the despatch's order.

**RL One** lets one despatch ship several orders of a customer to one address, so each
invoice line keeps its sales order and the customer's PO for it (the order line's, else the
order's). The header names the order when there is only one, and the PO when every line shares
it; the printed invoice then shows each line's order and PO under it. Migration
`20261228160000_invoice_corrections.sql` fills both for existing lines.

Why: an invoice for two orders had no PO and no order number on it at all, which the customer
needs to match it (docs/quote-to-invoice-gaps.md 6.4).

## Make-only lines ship without an invoice line

**The old system** has the order type W "Works Only" (made without invoicing); the functional
docs do not record what its despatch does.

**RL One** despatches a make-only (`works_only`) line like any other (stock off its pallets,
the line closed) but gives it no invoice line, and a despatch with nothing to bill raises no
invoice. Order charges are billed with an order's lines that are invoiced. The line is no part of
the money still to come, so the acknowledgement's total and the outstanding value (order book,
dashboard, Outstanding orders report, order page) leave it out; the order's own value counts it.

Why: the order type exists to make goods that are not billed through the order
(docs/quote-to-invoice-gaps.md 6.6). Check this against the old system's live behaviour when a
works-only order is next despatched there. `DespatchService.raiseInvoice`.

## Transport follows the reference app, not the old system's zones

**The old system** has a transport module (drivers, vehicles, zones, post codes, delivery and
collection trips) that RL Packaging has switched off. A despatch records its carrier as free
text, and an account has a delivery code, a zone and delivery restrictions but no delivery
method, window, freight terms or call-ahead.

**RL One** builds transport the way the reference app rl-erp, written with the owner, does
([transport.md](transport.md)). Each customer has delivery terms: how its goods go (our truck,
a carrier, or customer pickup), a delivery window (any time, morning, afternoon or set times),
freight terms (prepaid, collect, third party) and whether to call ahead, with a note. A new
despatch copies them, and they can be changed on the despatch; the despatch note prints them.
The free text stays as the carrier's name. Collection trips are trips of kind collection
("Collection trips are trips, planned, out or done", below); zones and post codes price
freight ("Freight is off until the owner picks how", below).

Trips are also rl-erp's. A trip's stops are despatches going on our own truck, made when the
goods are loaded; order lines can be planned onto a trip before they ship (from the delivery
schedule), and **Ship** on a planned line makes its BOL and invoice and puts the BOL on the trip
as a stop. The trip as a whole does not raise its despatches in one go. A trip is planned, out or
done, where the old system steps through planning, picking, loading, ready, en route, drops made,
drops confirmed and complete. The load is checked against the truck's floor spots (a pallet takes
one unless set by hand) and maximum weight, and Plan the day packs the day into the
fewest trips, morning deliveries first, each in driving order. Distances are straight lines
times a road factor; RL One calls no map service, and links to Google Maps for directions.

Changing the due date of a line planned on a trip asks, in the old system, "ORDER PLANNED -
AMEND AND DELETE FROM TRIP?". RL One asks the same on Amend an order line, as a tick (**Take
it off RT-…**, ticked) beside the job's choices, so one Save settles the date, the job and
the trip. It differs in two ways: a trip that has left keeps its lines, and rescheduling
several lines at once from Delivery requirements leaves them on their trips and says how
many, because the day a line is planned for is the planner's and that screen is theirs.
`OrderLineAmendments.apply`.

Deliveries are confirmed by the driver at the door, on their phone, where the old system's
office confirms drops after the trip. Driver mode records who received the goods, whether any
were short, damaged or refused, a signature, a photo and where it was signed, and the signed
receipt becomes the despatch's proof of delivery. It works without signal and sends later.

Why: the owner decided on 2026-12-15 to build transport, and wants RL One to follow the
decisions made in rl-erp: most deliveries go on RL's own truck, some customers need a call
before the truck arrives, and trips are planned by truck spots and weight rather than by zone.
Despatches made before this read their method from the carrier text ("pickup" means pickup,
another name a carrier, none our truck). Migrations `20261229010100_delivery_terms.sql` and `20261229010330_driver_mode.sql`. The
owner has yet to say whether BOLs should be made before the goods are loaded
([transport.md](transport.md), "Decisions still open"); until then the shipper ships the planned
lines from their trip as they are loaded, or puts BOLs already made on a trip.

## Freight is off until the owner picks how

**The old system** adds a delivery charge for accounts that tick Apply Delivery Charge, priced by
the delivery code, the zone or the delivery post code (each with a price per unit), and keeps
default pallet transport costs (PCKm019) that feed costing. Its post codes map to delivery
codes. At RL Packaging every one of those prices is 0, so no freight is ever charged.

**RL One** builds the same three ways of working freight out, behind one setting on Setup >
Freight that starts at *No automatic freight*: no invoice changes until the owner picks a
method ([transport.md](transport.md), "Freight"). The tick is the account's (the old system's
order screen has no tick of its own). Post codes map to **zones**, not delivery codes, because
the zone is what RL One's transport screens already group deliveries by and RL's delivery
codes are themselves areas. The default delivery cost per pallet can be the freight method
(pallets times the single or double wall cost), where the old system uses it only for costing.
A fifth way, the zone rate card, is RL One's own ("Freight is proposed from a zone rate card", below).
The shipper sees the proposed freight in the despatch dialog and can change or remove it,
and can change it on the despatch until the invoice is issued; the old system gives no such
step.

Why: how RL Packaging charges freight is an open owner decision (go-live questionnaire A14,
D3; [quote-to-invoice-gaps.md](quote-to-invoice-gaps.md), decision 2). Building the mechanism
off by default lets the owner switch it on without another release, and showing the line
before it is invoiced keeps a wrong price off a customer's invoice. Migration
`20270101090000_freight.sql`.

## Collection trips are trips, planned, out or done

**The old system** runs collection trips (PCKm031) beside delivery trips, with their own
statuses: planning, en route, collections made, booking in and complete. The quantity on a
trip's line opens goods-in, and the collection schedule (PCKe019) keeps each PO line's
collection status.

**RL One** makes a collection trip a trip of kind collection in the same table as delivery
trips: the same trucks, drivers, RT- numbers and three statuses, planned, out and done
([transport.md](transport.md), "Collection trips"). Done records what each line collected
and marks it Collected once nothing is left to collect. Booking in is not a trip status: the
goods are received on goods-in as before, and the trip's page links to Receive by supplier
for each of its suppliers. A PO line is on at most one trip that has yet to collect it; the
rest of a line collected in part goes on another trip, and each done trip keeps what it
collected. A collection trip has no estimated times
or Google Maps route; a supplier's map position is used only by a collection stop on a
delivery trip. The collection statuses are the old system's
four, set by staff; Late is not worked out from the due date.

Why: the owner asked on 2026-12-15 for the programs left for later to be built, and transport
already follows rl-erp's three trip statuses. Keeping booking in on goods-in means one way to
receive goods. Migrations `20270101080000_collection_trips.sql` and
`20270104300000_collection_trip_quantities.sql`.

## Delivery notes over several POs, and back-to-back orders

**The old system** books one supplier delivery note against lines of several POs on `PCKt029` as
one receipt, and enters a back-to-back sales order and its PO on `PCKt018` together, with later
changes to the sales line's quantity carried to the PO line.

**RL One** does the same, with three differences:

- **One GRN per PO.** Receive by supplier books the delivery note in one transaction, but as one
  goods receipt per PO, each carrying the delivery note number. A GRN belongs to one PO
  everywhere else in RL One (cancelling a receipt, the supplier's credit flags, costing), so
  keeping that rule is simpler than a receipt that spans orders.
- **Staff confirm what changes on the PO.** Amending a back-to-back line's quantity shows its PO
  line at the new quantity, ticked, and changes it in the same save; unticked, only the sales
  line changes. Board on order for the line's job is offered the same way, scaled with the job.
  Cancelling the line cancels its back-to-back PO line with it once confirmed. Changing or
  cancelling a PO line needs purchasing permission. A PO line with goods received on it, or on
  a PO printed and locked, is never changed from the sales side: the dialog says why, and a
  cancel is refused while it stands. Where nothing is asked (a quantity edited without the
  amend dialog), only an open PO line with nothing received, on an unlocked PO, still ordering
  the old sales quantity follows. A PO line the buyer has changed (another unit, a different
  quantity) is left for the buyer, so a sales change never undoes a deal agreed with the
  supplier, and a printed PO never differs from what the supplier holds.
- **Foreign-currency costing uses the PO's rate.** Stock received on a foreign-currency PO is
  costed at the PO price times the exchange rate held on the PO. A PO is never received
  without a rate: a US$ PO with none takes the latest Bank of Canada daily rate (at most a week
  old) when goods are booked in and keeps it; any other is refused until the buyer enters the
  rate. Costed unconverted, US$10,000 of board would go into stock as $10,000 CAD.

## CSV exports read as they open in Excel

**The old system**'s Special Routines exports (`PCKs011`, `SOPs016`, `PCKs023`, `PCKs027`) write
the stored fields as they are: spec sizes as raw binary numbers that need decoding, and a
marketing export that relies on staff to remove the contacts who asked not to be mailed.

**RL One** writes every CSV through one encoder (`packages/domain/src/Csv.ts`): sizes in decimal
inches, codes with leading zeros kept as text (`="007"`), UTF-8 with a byte-order mark so
accents survive, and text that would start a formula made safe. The marketing export leaves out
contacts marked exclude from mailshots and accounts marked no further contact, and "lapsed"
means an account with a lapsed reason recorded. Every staff list (customers, suppliers, orders,
quotes, stock) downloads the rows it shows the same way, so which lists staff export to Excel
(go-live questionnaire R4) needs no answer before go-live.

**Why**: an export is for a spreadsheet; a file that needs decoding or hand-cleaning before use
is the reason staff kept their own copies.

## Supplier invoice numbers come from matching

**The old system** has staff type a supplier invoice number (`InvNo`) on a PO order book row
(`PCKt008`), apart from matching the supplier's invoice to receipts on Allocate PO Invoice
(`PCKt017`).

**RL One** records the number once, when the invoice is matched to receipts on Supplier
invoices. The order book shows each line's invoices (linked), what they billed and "Inv comp",
worked out from the matching. A receipt on an invoice cannot be cancelled until it is cleared
from the invoice; goods on one can be returned ("Returning goods a supplier has billed"). A return reopens the PO line only when the supplier is
to send the goods again; otherwise the line keeps its state and a follow-up asks for credit.
Returns on lines that pay for outwork or a back-to-back job are refused: cancel the receipt.

Why: a number typed in two places drifts apart, and a receipt that is billed or partly sent
back can no longer be undone as if it never happened. The old system's effect of a return on the
outstanding PO quantity is unknown (docs/functional/03-purchasing-inventory.md section 2.11), so
the buyer says which applies. Migration `20270101030000_supplier_returns_and_invoices.sql`,
`apps/server/src/purchasing/PurchaseInvoices.ts` and `SupplierReturns.ts`.

## A supplier's bill for more than came

**The old system** matches a supplier's invoice to receipts (`PCKt017`); how it took a bill for more than
its receipts isn't known.

**RL One** first refused one, so a bill for 1,000 against 600 received could not be entered as it was
sent. Now:

- The quantity on the bill is typed as it is. What is above the receipt is an invoice line of its own
  against the PO line (`purchase_invoice_lines.po_line_id`), said on the form before it is saved and kept
  only once somebody ticks that it is right (`acceptNotReceived`). A bill that comes before any of the
  goods is entered the same way (`orderLines`).
- A follow-up asks the supplier for a credit. Goods that come later are on the bill already: they are not
  offered to be billed again, and the follow-up goes by itself (`followUpSync.ts`).
- The PO order book has columns for what is credited, left to invoice, and billed and not received. Price
  differences apart, received + billed not received = invoiced - credited + left to invoice, on every
  line. **Unmatched receipts and supplier invoices** lists both kinds with a total each.
- A credit for goods returned, damaged or not received is not a change of price: Supplier price
  differences adds it up apart. Goods credited as damaged and then sent back are not asked for again.

Why: a bill has to be entered as the supplier sent it to agree with their statement, and paying for goods
that never came, or asking twice for one credit, both came of figures that left the difference out.
Migration `20270213191224_buying_week.sql` (`purchase_receipt_billing`, `purchase_billed_ahead`).

## Cancelling a PO that goods have come on

**The old system** deletes a PO's lines one by one; what it does with one part received isn't known.

**RL One** cancels the rest of the PO in one go and asks what becomes of the goods: keep them, which
closes their lines at what came, or cancel their receipts too, by the rules of cancelling each receipt,
all or none. Either way the supplier is asked for nothing more: an open "send the rest" goes. A credit
still owed stays.

Why: cancelling a receipt first and the PO after took a dozen presses, and the PO left behind went on
asking the supplier for goods nobody wanted. `PurchasingRepo.cancelPurchaseOrder`.

## Several suppliers are asked at once, and the price picked is kept

**The old system** makes one request to one supplier (`PCKp023`) and leaves the prices on it.

**RL One** makes the same request to up to eight suppliers and shows their answers side by side, the
lowest marked in Canadian dollars on one unit. A PO is raised from the one picked, linked to its request.
Its price is then kept, unless the buyer unticks it: for board, the supplier's price for orders of that
size, which purchase orders start from, and the same tier of its price list, which quotes start from; for
a bought-in product, the supplier's price on file. A cheaper price on the supplier's printed list still
wins for quotes, and the form says so. The other tiers are left alone: an answer for 500 sheets says
nothing about 10,000. Keeping a price takes `purchasing.decide` or `rates.edit`.

Why: buyers were ringing round and typing the winner in three places, and the next quote still used the
old price. `SupplierRequestOrders.ts`, `BoardList.keepAnswer`.

## Returning goods a supplier has billed

**The old system** returns goods from their receipt (`PCKt001err`); what it did about goods already billed
isn't known.

**RL One** first refused it until the goods were cleared from the invoice, which a posted invoice never
allows. Now the return goes ahead, the invoice stays as the supplier sent it, and its credit note is
asked for:

- Goods of the receipt that no invoice bills go back first. The rest count against the latest invoice
  that billed the receipt, then the one before (`supplier_return_billing`).
- A follow-up asks for the credit, at what those goods were billed. It is raised even when the supplier
  sends them again, as the replacement is received and billed on its own.
- Whoever may record a supplier's credit note is offered it straight away, filled in. Closed for now, it
  waits as **Credit note** on the return and under **Waiting for credit from** on Supplier invoices.
- The credit note is keyed when it comes, not made by RL One: only the supplier can say its number,
  date and amount.
- Once the follow-up is cleared, by the credit note or by hand, the return can't be cancelled.

Why: Decided 2026-12-30 (owner delegated the choice): bad board is often found after its bill is posted,
and the bookkeeper corrects a bill with a credit note, not by unpicking it. `SupplierReturns.ts`, migration
`20270212164033_accounting_follow_ups.sql`.

## Supplier invoices: expense accounts, terms and corrections

**The old system** keeps an expense nominal on a sundry PO line only, no payment terms on a supplier,
and a due date typed on each invoice (`PCKt017`).

**RL One** gives every supplier invoice line an expense account: the PO line's, else the supplier's
default nominal, else as typed. Charges are picked from a short code list (`supplier_charge`) that
names each one's account. A supplier has payment terms, which fill the due date, read as a
customer's are. An entered invoice's number, dates, reference, notes and accounts can be corrected
until it is posted, by whoever matches invoices or by Accounts; History keeps what they were.

Why: most of what is bought is board, which had no account to key it to; bills are paid by due date;
and correcting a mistyped number meant clearing the invoice and matching it again. Accounts stay
free text for the reason given in "Supplier buyers, nominal codes and order addresses".
`PurchaseInvoices.update`, migration `20270211102221_supplier_bills_and_accounts.sql`.

## Supplier invoices are matched in RL One

Decided 2026-12-30 (owner delegated the choice): supplier invoices are matched to receipts in RL One,
not in QuickBooks (go-live questionnaire A5), and accounting may do it.

**The old system** matches them on Allocate PO Invoice (`PCKt017`), with no tax and no credit notes:
those were keyed only in the accounting system.

**RL One** keeps the matching, and adds what the bill itself says:

- **Who.** Purchasing or Accounts allocates an invoice, clears a line and corrects one
  (`purchasing.edit` or `invoicing.edit`, and `costs.view`). Marking one posted stays with Accounts.
- **Tax** is recorded on the invoice as the supplier printed it, an amount for each tax code. It
  starts at the supplier's own code and that code's rate, and can be typed over: a supplier's
  rounding is not ours. The Sales tax screen shows the tax paid beside the tax charged.
- **A supplier's credit note** is a document of its own, whose lines and tax count below zero in every
  total and file. It may name the invoice it corrects and settle the follow-ups asking for that
  credit. It moves no stock: goods go back from their receipt.
- **A closed period is closed.** An invoice or credit note dated before the open period starts is
  refused, as is moving one there. One entered before the period closed can still be corrected and
  posted. A sales invoice with such a date
  goes into the open period instead, because its period is stamped on it; a supplier's date is the
  only thing that says which period its bill is in.
- **Control totals** (docs/finance.md) say what a batch comes to by day, account and tax code.

Why: the people who key the bills are the bookkeepers, who could not match them, and some suppliers'
goods come in on a slip with the bill later, which only the receipts in RL One can tie together.
QuickBooks still gets a file, not a posting: sending invoices to it needs the company's own Intuit
connection. `PurchaseInvoices`, `finance/periods.ts`, migration
`20270211112222_supplier_tax_credits_and_charges.sql`.

## Landed cost

**The old system** has a purchase order's lines and nothing else: a tariff, freight, ink or setup a
board supplier adds is not on the PO, and duty or a customs broker's bill is in no job's cost.

**RL One** records both, and charges them to the jobs:

- **Charges on a purchase order** (`purchase_order_charges`) sit beside its lines, picked from the
  Supplier charges code table. They are in the PO's value, print on it, and wait to be billed: the
  supplier's invoice offers them, bills each once, and shows a difference as a variance.
- **A charge on any supplier's invoice** may name a PO (duty and brokerage, whoever bills them) or one
  job.
- **A job's cost** includes a charge that names it, and its share by value of the charges on the POs
  that buy for it: the billed ones, and those expected once some of the PO has come in
  (`job_landed_costs`). Cost so far, Margin and Gross profit by job all show it on its own line.
- **Reports › Landed costs** lists the POs with charges and what their goods landed at: the goods at what
  suppliers billed for them (the PO price until they do), and the charges.
- Stock keeps the PO price, for the reason in "Supplier price differences are a report". A PO for
  stock has no job, so its charges are on the report only.
- A foreign invoice's charge counts at the rate of the PO it names, else the Bank of Canada's for its
  date. With neither it is in no job's cost, and the control totals list it. A PO in another currency with
  no exchange rate shows **No rate** on the report and is left out of its C$ totals and of its jobs' cost,
  as goods received not invoiced leaves it out: counting US$ as C$ is wrong by a third.

Why: imported and tariffed board cost more than its PO price said, so its jobs looked better than they
were. By value rather than by weight or area, since every line has a value and freight and duty are
mostly charged on it.

## What accounting was given is kept

**The old system** marks a batch of invoices posted and writes its file (`PCKs013`). It has no list of what
changed after that.

**RL One** keeps each file noted as given to accounting and each batch marked posted, sales and supplier
invoices alike, with the documents in it (**Files given to accounting** on Finance > Invoice export). It
says which have changed since, so the control totals say "changed since export" with both dates and not only
that a document was once amended. Decided 2026-12-30 (owner delegated the choice): a supplier invoice
counts as changed only when what accounting keys did (number, date, currency, tax, a line's account or value),
and whoever may mark invoices posted (`invoices.issue`) notes and corrects them. Files made before this
aren't in the list. `AccountingExports.ts`, migration `20270212164033_accounting_follow_ups.sql`.

## Stock adjustments are totalled for the journal

**The old system** lists stock movements one by one on its stock audit, with no totals by account.

**RL One** also totals them by stock asset account and cause between two dates, on Inventory value, for the
period-end journal. Decided 2026-12-30 (owner delegated the choice): adjustments are the corrections staff
key, stocktake variances, warehouse use and trim. Receipts, issues to jobs, BOLs and returns have documents
of their own to journal from. `StockRepo.adjustmentTotals`.

## Supplier price differences are a report

**The old system** matches a supplier's invoice to receipts within a tolerance (`PCKt017`) and
does nothing more with a difference.

**RL One** lists them on Reports › Supplier price differences: each invoice line billed off the PO
price, each charge with no receipt behind it (delivery) and each credit, grouped by supplier, PO or
job, with the total in CAD. Stock stays at the PO price. A charge for a PO or a job is in the job's
cost ("Landed cost"); a price difference is not.

Why: an invoice usually arrives after the board has been issued, so putting the difference into
stock would load it on whatever is left, not on the jobs that used it, and a charge often covers
several POs. `PurchaseInvoices.variances`.

## Bulk price changes and recosts

**The old system** has a Special Routine per kind of bulk change: Supplier Prices - Global
Change (`PCKs010`) moves bought-in product prices on specs by a %; Costing Material Prices -
Global Change (`PCKs021`) sets each material's costing price to the dearest supplier's price
per break; Spec Rate Change (`PCKs008`) writes a new exchange rate on the latest version of
every spec; Material and Pallet Import Costs (`PCKm009`, `PCKm010`) hold transport cost
adders; Stock Board Prices (`PCKm007`) and Machines (`WIPm002`) can recost every spec using
a board or machine; Delete Specifications (`PCKs004`) deletes one spec. None keeps the old
values.

**RL One** works on what its pricing reads (docs/quoting.md):

- *Supplier price changes* (`PCKs010`) move a supplier's purchase prices, its supplier
  materials' area bands (what board purchase orders price from), by a % or an amount per MSF,
  over the grades matching a text (or a flute, which only the Claude tool offers), rounded
  none, nearest, up or down, previewed first and applied with a reason. RL One's specs carry
  no bought-in supplier price, so there is nothing on a spec to move; what a supplier charges
  for a bought-in part (`supplier_part_prices`) is changed a part at a time on the supplier's
  page. Supplier material prices do not cost specs (the price books do), so "Recalc Sell
  Price", "Raise Spec Version" and "Set as Unapproved" have no counterpart. Every replacement
  of a supplier material's bands, by hand or by a change, keeps its old and new bands with who
  and when, and a change keeps its reason too (`PCKm001` keeps none).
- *Costing prices* (`PCKs021`) are not built. RL One has no costing price apart from the
  suppliers': quotes and specs cost from the chosen supplier's price book, or the cheapest
  one that makes the board (Auto). A whole book is raised by a supplier increase (`PCKs005`).
- *Spec rate change* (`PCKs008`). RL One has one quoting FX (Quoting rates), not a rate per
  spec. Changing it, a price book or a quoting rate and then **recosting** does what Spec Rate
  Change does: the latest version of each costed spec is costed again on the quote engine
  with its saved inputs, at today's books, rates and FX, without a new version. A recost can
  cover every costed spec, a customer's, those whose route runs on a machine (Recost specs on
  the machine screen, `WIPm002`'s `recostspecs`) or those made from a stock board (Recost
  specs on the board's page, `PCKm007`'s Recost). It previews each break's cost and price
  before and after, and keeps them with who, when and why.
- *What a recost touches.* Only a version that can still change: pending or unapproved, never
  ordered, as `costSpec`. Approved and live versions keep their prices, which follow customer
  price increases (go-live questionnaire Q1, "An item is edited in place" above). A pinned break
  price stays.
- *Stock board sheet prices and machine rates* are what RL One values stock at and plans
  with; specs are costed from the price books and the quoting rates' machine rows, as rl-erp
  does, and those rows read a machine's hourly rates from Setup › Machines once it has any.
  Changing a sheet price or a machine's rates changes no spec's cost by itself: the Recost action
  there recosts the specs that use the board or machine.
- *Import costs* (`PCKm009`, `PCKm010`) are not built. The price books are the suppliers'
  delivered prices (a book can carry its own freight adder or surcharge), freight to the
  customer is quoted from pallets and trucks, and rl-erp has no import-cost adder to carry
  across. A supplier material's transport cost stays on file for reference.
- *Deleting specs* (`PCKs004`) takes many at once and refuses any spec still in use: an order,
  job, purchase, stock or price list on any version, a quote converted to it, a kit using it
  as a component, or a price increase that changed its prices. A deleted spec is kept in the
  deletion log with every version's rows, who deleted it, when and why. Archiving
  ("Spec clean-up" above) stays the usual way to retire a spec.

Why: a second store of prices would drift from the price books the quotes use; the owner
wants pricing to follow rl-erp's data (2026-12-15). Recosting a won price would undo the
customer increases it carries. A record of every bulk change answers "what did this cost
before". Migration `20270101050000_price_changes_and_recosts.sql`; `SpecRecostRepo`,
`SupplierPriceChangeRepo`, `SpecDeletionRepo`.

## Printed POs lock

**The old system** marks a board order printed when `PCKp005` prints it, and a printed PO is
locked (`orderslocked`) until an administrator clears it on `PCKs016` Unlock Printed PO.

**RL One** locks a PO when Print board orders marks it printed or when it is first recorded as
sent (printed, emailed or phoned through), since either way the supplier holds a copy. A locked
PO's header and lines cannot be edited and no line can be added; the PO page says when it was
printed and offers Unlock. The one exception is the job a sundry is bought for, which isn't on the
supplier's copy ("A sundry bought for a job adds to its cost"). Receiving, completing and
cancelling lines stay allowed on a locked PO, and outwork can still be called off against a locked
blanket PO. Anyone who can edit purchase orders can unlock one, and the PO records who unlocked it and when; printing it again
locks it again.

Why: the lock is there so the supplier's copy and RL One's agree, which only edits break.
Receiving and cancelling are what happens after the supplier has the order, and a blanket PO is
sent once and called off many times. RL One has no separate administrator for purchasing, and
the unlock is recorded. Migration `20270101020000_po_documents.sql`.

## Delete board orders cancels them

**The old system** `PCKs003` deletes board orders in bulk by customer ledger and code range and
order date.

**RL One** cancels them instead, by the same rules as cancelling one line: only open board
lines with nothing received, ordered before the date, whose job and sales order are finished,
cancelled or gone. Staff see the list before they confirm. The range is by customer code.

Why: a deleted line takes its history with it, and a line with goods received against it must
be completed, not removed. RL One keeps one customer ledger, so a ledger range adds nothing.

## Lead times

**The old system** keeps a sales and a purchase lead time on `PCKs014` (both 0 at RL).

**RL One** keeps them with the system parameters (Setup › Document numbers), in calendar days.
A new order line in order entry proposes the order date plus the sales lead time as its due date
("A new order line is due from the order date", below), as does an order raised by converting a
quote, and a PO line saved without a due date
gets today plus the purchase lead time. With 0, the order line is due on the order date and the
PO line's due date stays blank.

Closed days are skipped. A closure or holiday on the plant's calendar (Setup › Production calendar)
is not counted in the sales lead time, and a date proposed, for a sales or a PO line, never lands on
a day the plant is shut, weekends included: it moves to the next day it is open (a catch-up day is).
A day more than half of the machines are closed on by rows of their own is a closure too: the old
system keeps a calendar per machine, so the import brings each holiday over machine by machine
(`plant_machines_shut`). A plant row for the day wins over them.
Weekends inside the lead time still count, so it stays in calendar days. Staff can type any date over it.

Decided 2026-12-30 (owner delegated the choice): the shop calendar's closures and holidays, already
skipped by planning capacity and suggested dates, are skipped by proposed due dates too. Closures
matter most: a two-week shutdown otherwise proposes dates nobody can make. Each person's time off is
not kept. `plant_due_on` and `plant_open_day` (migration
`20270212093109_cad_ready_tooling_keep_due_dates.sql`), `LeadTimesRepo.proposedDueOn`.

## Board needed by

**The old system** keys a board required date on the order (`PCKt001`) and lists board shortages
by the job's required date (`PCKe009`); a job with no board date has its board wanted on the day
its boxes are due.

**RL One** shows **Board needed by** beside **Customer due** on Board to order and Board
decisions, from one rule (`BOARD_NEEDED_BY`, `apps/server/src/queues/boardSql.ts`): the board
required date the order was entered with, else the day of the job's first planned step not done
yet, else an estimate, marked as one: the board lead days (Setup › Production calendar, 3 to
start with) of the plant's working days before the customer's due date (the order line's).
Catch-up days and days the company calendar closes don't count. The estimate is also the board
PO's proposed due date.

Why: the board decider asked to see the customer's due date when choosing when board is due, and
it was not clear what "Wanted" meant; board wanted on the day the boxes are due leaves no time to
make them (Trello card 112). Migration `20270209171303_board_needed_by.sql`.

## A record of changes on every document

**The old system** keeps a stock audit, a booking history and a price history for customer
special prices, but no general change log: an edited order, spec or invoice overwrites what it
was, and the record says only who created it.

**RL One** records every insert, update and delete on the business tables (customers,
suppliers, specs, quotes, sales orders, jobs, purchase orders, despatches, invoices, stock
pallets, parts and the setup tables) with who, when, and each changed field before and after,
and shows it under **History** on each record's page. Triggers write it, so no write path can
skip it; the server names the signed-in user for each write call's transaction.

Why: specs, bookings, invoices, orders and POs can all be edited after the fact, and the
functional spec asks for an append-only audit on money and stock documents
(docs/functional/04-despatch-finance-reports-admin.md, 5.5). docs/change-history.md;
migration `20270102200000_change_history.sql`; `asActor` in `apps/server/src/Authentication.ts`.

## Board sizes are width and length, in inches

**The old system** names a board sheet's two sizes deckle (across the corrugator, the way the
flutes run) and chop (along it), on screens, dockets and machine limits. RL One's first board
part numbers carried the size in zero-padded sixteenths of an inch (`ECT 32 C-0768x1280`),
and dockets printed each sheet size in millimetres beside the inches.

**RL One** says **width** (was deckle) and **length** (was chop) everywhere staff read it, and
writes a sheet size width × length in inches (`48 × 80 in`, `39.25 × 78.5 in`; "Sizes in decimal
inches" below). A machine's chop limits are its **cut length** (the sheet length it
cuts or feeds), apart from its sheet length limits. Wherever board parts are listed (the Board
stock panel, the stock list and part page, PO lines and prints, receiving, valuations) the size
leads and the part number is muted beside it (`PartNo` in
`apps/web/src/components/stock/part-no.tsx`). Where staff choose a board (Move to trim, Board
decisions, a PO line, issuing and reconciling a job, a quote's stock sheets) it is named by grade
and size alone, `ECT 32 C · 48 × 96 in`, and typing `48 x 96` finds it. New board parts are numbered in inches,
`ECT 32 C-48x80` or `ECT 32 C-39.25x78.5` (`newBoardPartNo` in `StockRepo.ts`); existing and
imported part numbers keep their sixteenths, since they are keys other records and the
old-system import match on, and adding a part for a grade and size that already has one,
whatever its number, is refused. Board sheet sizes on dockets and the floor screen are inches
only; a box's own sizes (dimensions, blank, scores) keep millimetres beside the inches for the
Jumbo.

Why: the shop does not say deckle or chop, and the sixteenths in board part numbers read as
millimetres; RL Packaging buys and stocks board in inches (business feedback, 2026-12-16).
Internal names (`deckle16ths`, `numberOutChop`, the database columns) keep the old system's
words so the import and the contract stay as they are.

## Sizes in decimal inches

**The old system** takes a size as whole inches and a sixteenths list (18 and 5/16). RL One first
showed a quote's sizes, board sheets, flutes and machine limits as fractions (18 5/16) and an
item's and a docket's as decimals.

**RL One** shows every size in decimal inches, to four places with no trailing zeros (14.25,
18.3125, 8): on screens, documents, emails, generated descriptions and what the Claude connector
says. Sizes are still kept to the sixteenth, and a size between two shows as the nearer (a
partition's cells and a size worked out from millimetres show unrounded). People may type a
fraction anywhere they type a size, and ⌘K, the quote, item, order entry and job searches and
the board pickers find a size typed either way. Text saved earlier is not reworded: a title, a
note or an item description with 12 1/4 in it keeps it. A quote's printed size lines are worked
out from its inputs each time it is opened, so a quote sent before the change now prints
decimals there; its sizes, prices, approval and status are untouched.

Why: office staff work in decimals, and a size typed as 14.25 turned into 14 1/4 (business
feedback, 2026-12-17). `packages/domain/src/Inches.ts`.

## Board sourcing is decided, then processed

**The old system** settles a job's board where the order is keyed: "Use Stock Board" on order
entry, or the spec's supplier, then the buyer raises board POs from Board Shortages (`PCKe009`).
Production can substitute stock board later (`NewMaterial`). Nothing records who chose the
board, or why.

**RL One** adds a hand-off between them. The office sends a job for a board decision from the
job's page, or ticks "Send for a board decision" on the order line. Whoever holds
`purchasing.decide` (the Purchasing role by default; no person is named anywhere)
works the Board decisions queue and chooses:

- stock sheets: any stock sheet with free stock, of any grade, and the sheets to use. The stock
  board picker lists every stock board, filtered by grade (ECT), flute and liner, by whether the
  blank fits and by whether there is enough free stock, and marks a sheet whose board is not
  the item's ("44 ECT, not 32 ECT; B flute, not C"). For each sheet it shows the number up,
  the **% of the sheet used** (the area of the blanks cut from one sheet over the sheet's area;
  the rest is trim), the sheets the job needs and, with `costs.view`, what they cost at the
  free pallets' cost. Best use first;
- or an order: a supplier of the grade, the sheets, price and due date, prefilled from Board to
  order's proposal;

with a note, or sends it back to the office with a question. The office then processes it:
an order raises the board PO for the job through the same path as Board to order (refused
if the job's board is covered by then, so it is never ordered twice), and a stock decision
opens the job sheet, which prints the stock sheet, its size, number up and sheets. Each step
is kept with who and when on the job's page. A job on a stock decision leaves Board to order
at once (not when its board is issued) and shows as from stock. Cancelling the job cancels its open
decision. Completing it cancels one still waiting for an answer or for its board to be ordered, but
keeps a decision for stock sheets as processed: it is what the job was cut from, so its docket,
number up and costs go on saying so.

Board to order offers the same choice on each job's line: "Use stock board" opens the stock
board picker, and saving it sends the job for a decision (or takes its open one) and decides
stock sheets in one step, so it needs `purchasing.decide` like deciding on Board decisions.
The office processes it as any other stock decision. A job decided onto a stock sheet takes
that sheet as its own board: it is issued without being a substitute, and the sheets it needs
(on the job, the issue dialog and the job sheet) are the sheets decided. The decision records
the sheets the job needs with no overs; any overage is added when the board is issued. For
costing, a decided sheet of another grade still costs the job as board other than the item's
(see "Board issued costs the job").

The choice is for the item's first component. The dialog names each other component still short
of board (a second component, a laminated item's inner sleeve) with its sheets, and "Order this
too when the office processes it" is ticked to start with: processing then orders them as Board
to order proposes them, on the same PO when it is the same supplier, or holds free sheets that
cover them. Unticked, or when one has no supplier or size, they stay on Board to order, which
goes on listing them after a stock decision. Decisions made before this existed order only the
first component. "Use stock board" on Board to order is for the first component's line.
Migration `20270210083845_board_decision_other_components.sql`.

**Too few stock sheets.** The decider may use fewer stock sheets than the job needs, to use up what
is there. The dialogs say how many are short. More than the receipt tolerance short (10%, the rule
for board everywhere), the job stays on Board to order for the item's own board that makes the
rest, the job needs both boards, and the job sheet prints both. Within it, nothing more is
ordered. Before this the job left Board to order whatever number was typed, and its docket printed
that number as all it needed. `DECIDED_REST_SHEETS` (`apps/server/src/production/rows.ts`).

**Issuing while processing.** Processing a stock decision offers to issue its sheets to the job
before the docket opens, so the docket prints the quantity issued: the sheets decided and the
usual extra (see "Stock board is issued with an overage"), from the oldest PO first, each
changeable. "Print docket without issuing" leaves the board to be issued later, as before. The
issue and the processing are one transaction: an issue that is refused leaves the decision to
process, and nothing prints. So is one from a dialog opened before the decision was changed or
sent back: the sheets it would issue are not the ones decided now. It is not offered for board ordered from a supplier, which is not
here yet, nor for a job with board already issued, and it needs what issuing from the job page
needs (`production.book` or `stock.edit`), so the Order desk role prints without it.

Not done: the stock sheets are not issued to the job by the decision itself, nor held on its pallets
(they are promised to it: see "Stock sheets are promised to one job at a time"), and the order
takes the item's grade and sheet size:
changing either means changing the item. Who processes a stock decision is
`purchasing.edit`, as for a board order.

**Sent back** (Trello card 113): the question is required (refused on the server too, as
`ValidationFailed`), the job shows on the office's dashboard (**Board decisions sent back**,
with the question, who and when, and the customer's due date) until the office answers it, and
whoever sent the job is told on the bell. The office's answer sends it for a decision again,
and whoever sent it back is told the answer; the questions and answers stay on the decision.

**The docket**: each job on Board decisions says whether its job sheet is printed, not printed or
void, and **View job sheet** opens it. The decision comes first, because a stock decision changes
the board the sheet prints; the decider asked for dockets that were not due yet (2026-12-30).

Why: RL Packaging's office asked that one person decide whether a job runs from stock sheets or
from board ordered for it, and from where, then hand it back to the office to raise the PO or
print the docket. The decider asked for the % of the sheet used to choose the best stock
sheet, for every stock board with flute and ECT filters, and to switch a job to stock board
from Board to order (Trello cards 16 and 18). Migration `20270104200000_board_decisions.sql`; `BoardDecisionRpcs`
(packages/domain/src/BoardDecision.ts).

## Stock sheets are promised to one job at a time

**The old system** nets stock board by grade and size on Board Shortages (`PCKe009`), by required
date as far as the screen shows; nothing found in it stops one order being put on sheets another
is counting on.

**RL One** promises free stock sheets to a job when a board decision chooses them, or when a job
is raised for an item cut from that stock sheet. The sheets stay free stock until they are issued
(what the owner asked to reserve is board bought for a job, go-live questionnaire U4), but they
count for one job only:

- A decision is refused past what is free less what other open jobs are promised, and the message
  names the jobs. The stock board picker shows the free sheets left and how many are promised.
- A job shows its board in stock (production plan, machine schedule, job list, order stage, stock
  on order) only from what the jobs promised before it leave. The order is when each was promised:
  the decision's time, or the job's raising for an item on a stock sheet. A due date does not
  move a job in it, so a rush job does not silently take another's board: change the other job's
  decision to free its sheets.
- A promise is what the job still needs of the sheet, less any issued to it, held for it or on
  order for it. It ends when its board issue is complete, or the job is completed or cancelled.

A job whose item names the stock sheet is never refused for being short of it: the sheet is
re-ordered against its minimum. Issuing board is not blocked by another job's promise either: the
floor may have to run what is there. `apps/server/src/production/boardPromises.ts`.

## Free stock is promised to one delivery at a time

**The old system** shows an item's whole free stock against every order line that wants it, and
leaves it to whoever ships to see that three lines count on the same boxes.

**RL One** gives an item's free pallets to its open deliveries in due order (then order, line and
call-off), each taking what its line's own job pallets leave short. A line the supplier ships
direct takes none. What is **ready** is what a delivery gets that way, so it adds up to what is
there on Shipping, the dashboard's "Lines ready to ship", the order page, the production stages, the
Delivery schedule and the customer's status page. Nothing is held: a line due later can still ship first. Shipping lists it
with what is in stock, and the BOL takes any free pallet.

The BOL form starts each line with what the lines above it leave, and a BOL that wants more of an
item than there is, all its lines together, is refused whole, naming the item, what they want and
what is there. `apps/server/src/shared/freeStock.ts`; `checkStock` in `DespatchService.ts`.

Why: with 70 in stock and four lines wanting the item, the order said 280 were ready and the form
filled in 70 four times (staging click-test, 2026-12-31).

## Gaps between invoice lines

**The old system**'s printed invoice, as staff marked one up, leaves a blank gap between the
product lines and the extra charges below them (die charge, delivery). Neither docs/functional
nor the screen dumps show any way to move, add or remove it, and staff asked for the "ability
to add/remove extra spacing b/tw items".

**RL One** keeps the gap as a per-line mark, `spaceBefore` on each invoice line: the printed
invoice leaves a blank row above a marked line. A new invoice marks its first charge when goods
come before it, so it prints like the old system's. While the invoice is pending, **Edit** has a
**Gap above line …** tick on every line but the first, to move, add or remove gaps. Gaps are
layout only: no value, total, the accounting export or a credit note reads them, and an issued
invoice keeps the gaps it was issued with.

Why: staff asked to control the spacing. Pending invoices are the ones staff still correct
freely; an issued invoice is amended only with a reason, which spacing does not warrant.
Migration `20270106100000_invoice_line_spacing.sql`; `InvoiceStore.insertLine`;
`InvoiceService.updatePending`; `components/invoices/pdf/invoice-pdf.tsx`.

## Income accounts on invoice lines, and charge items

**The old system** has no account on an invoice line: its manual invoice (PCKt007) takes a part
or free text, and the posting export (PCKs013) leaves accounting to decide which ledger account
each line goes to. Its charge types are only a code list.

**RL One** charges every invoice line to an income account, a code table accounting keeps on
Setup > Codes, with one default for goods. Charge types become charge items, as QuickBooks and
Sage keep service items: each can name its account, usual price, unit and tax code, and picking
one on a manual invoice line fills the line. The account shows on the staff invoice screens and
in the export file, never on the printed invoice. Accounting (`invoicing.edit`) edits these two
code tables without needing `setup.edit`.

Why: accounting asked which account a typed charge ("Admin Fee", "Tariff code charge") goes to,
to be able to add and change accounts themselves, and to pick charges rather than type them; the
owner chose QuickBooks-style charge items (docs/finance.md, "Income accounts and charge items").
Migration `20270116200000_charge_items_income_accounts.sql`; `InvoiceStore.insertLine`;
`InvoiceService.createManualInvoice`; `ReferenceHandlers`.

A shipment's lines name no account, so a second table on the same screen says which account each
style's items, bought-in items, pallets, order charges, freight and deposits go to, and the rest take the
default. Why: with one account for every shipped line, accounting re-coded each one by hand to
split sales by product. It goes by style number, not by style and flute, as accounts are split by
what is sold. `income_account_rules`, migration `20270211102221_supplier_bills_and_accounts.sql`.

An **order's charge** can be one of the charge items too: picking one fills its description and price,
and its invoice line goes to that item's account. The description stays free text, and a charge that is
no charge item goes to the account set for Charges on an order.

The **one-time charges a quote puts on an order** are charge items too. Each item says which of them it
takes (**One-time charges of a quote**: plates, die, tooling, set-up, freight, anything else), one item to a
kind; converting the quote, or a first order of its item, picks it. Decided 2026-12-30 (owner delegated the
choice): what kind a typed charge is comes from its words ("Print plates", "Delivery"), and tooling when
none fit. Migration `20270212164033_accounting_follow_ups.sql` ships items for plates, die, tooling, set-up
and freight where Setup had none by that name, with no account named, so nothing moves account until
accounting names one. `quoteChargeItems.ts`.

**An item can have its own accounts**, before its style's: income, stock (asset) and cost of sales
(`item_accounts`). The same screen gives each style a stock and a cost account, and so board, rolls and
other supplies. Why: the accounting system keeps three accounts on every item and a few differ from the
rest of their style. Loading stock from its item list keeps them, and both the load and the screen say
which differ, rather than choosing one (docs/inventory-import.md).

## Lists have no pages

**The old system** shows an enquiry a page at a time, stopping at each user's Max Search Results.

**RL One** keeps adding rows as the list is scrolled, with the search box, filters and column
headings held in view (office feedback: scrolling a list is quicker than clicking through it).
The user's setting became **Rows to load at a time**: how many rows appear at once, never how
many there are. A list whose query does stop at a number of rows says so under the table.
Where: `apps/web/src/components/data-table/` (`infinite.tsx`, `frozen.tsx`); how to build one is
in [ui.md](ui.md#tables-tanstack-table-v9).

## The quotes list shows the smallest quantity

**The old system** has no list of quotes with prices: a spec's quantity breaks show only once the
spec is opened.

**RL One** lists each quote with the price at its smallest quantity (quantity, unit price, margin
and total of that one break) and opens the others under it. A margin under the approval minimum at
any of them is flagged on the closed row, so a weak price does not hide. The totals above the list
still value each quote at its largest break.

Why: office feedback asked for a condensed list that reads as one price a line, like an ERP.
Where: `quote-list.tsx`, `pageQuotes`; docs/quoting.md, "CRM".

## Looked at and kept

- **Despatch note number = invoice number.** One number for both is unusual, but accounting
  and customers know it and it makes a despatch and its invoice easy to match. Changing it is
  an accounting decision, not a design fix.
- **Two price sources.** A line is priced from the spec's break quoted for exactly its quantity,
  else from the customer's price bands once staff have set them (else the nearest of either:
  "A quantity between or below the breaks takes the nearest price"); both are raised by customer
  price increases, as in the old system: "quantity breaks first and then adjusted with future
  price increases" (go-live questionnaire Q2, 2026-12-14).
- **Field lengths.** the old system caps many fields (names, references, address lines) because
  its documents print them in fixed boxes. RL One does not copy those caps; it will set limits
  from its own document layouts when they are designed.

## Fixed pallet quantity is a mark, not a lock on a calculation

**The old system** works a spec's pallet quantity out from the style's stack factor and the
flute's stack height unless "Fix Pallet Qty?" is ticked.

**RL One** has staff enter the quantity per pallet, so the spec's "Fixed pallet quantity" says
the quantity is the customer's: the job sheet prints "(fixed)" beside it so the floor does not
change it. The other packing fields (labels and straps per pallet, maximum pallet height,
overhang, shrink wrap, shroud) and hand holes print on the job sheet, and pallet labels print
the spec's labels per pallet by default.

Why: the old system's stack-factor formula is not known (docs/functional/01-sales-estimating.md
section 4, "stack factor" [?]), and a calculated quantity nobody can check would be worse than
the one the estimator enters. Migration `20261230050000_spec_packing_and_charge_breaks.sql`.

## A quote's pallet quantity is whole bundles

**The old system** keeps a bundle quantity on the spec (bundled?, bundle qty) with defaults from
its parameters by wall (single wall 25 a bundle, double wall 10), and works the pallet quantity out
from the style's stack factor; nothing says the pallet quantity is whole bundles
(docs/functional/01-sales-estimating.md, "Pallet/packing").

**RL One** sets the bundle quantity on the box quote, in the pallet area (Trello card 44, sales,
December 2026): boxes are bundled in 15s or 25s, so the estimator picks; flat work (pads, sheets,
trays, wraps, die-cut blanks) is bundled in 25s. Blank takes the boxes rate table's default for how
the piece ships: **Bundle qty, boxes** (knocked down) starts at none and **Bundle qty, flat** at
25. The worked-out quantity per pallet rounds down to whole bundles (487 in 25s is 475, 19
bundles), and the pallets per quantity and per truck follow from it; a typed quantity per pallet
stays as typed. Converting the quote makes the item bundled in that many.

Why: a pallet is built from bundles, so a quantity per pallet that is not whole bundles cannot be
packed. Boxes default to none rather than to the old wall defaults because sales say the choice
between 15 and 25 depends on the box; a wrong default would quietly change every box quote's
pallets and freight. The plant can set one on Quoting rates. Code in
`packages/domain/src/quoting/pallet.ts` (`wholeBundles`) and `types/boxes/shipping.ts`.

## No sales coordinators

**The old system** gives a customer or prospect a sales coordinator beside its rep, from a code
table of their own (`SLPm001?progtype=C`), and a user a default one (`UTLm001`). RL Packaging
has no coordinators on file.

**RL One** has reps only. The new customer dialog, the customer's record, user preferences,
Setup › Codes and the RPCs have no sales coordinator. The columns stay
(`customers.sales_coordinator_code`, `staff_preferences.sales_coordinator_code`), as does the
`sales_coordinator` code kind in the database, and the old-system import still carries the
codes and a prospect's coordinator, so nothing on file is lost and the field can come back.

Why: sales feedback. It duplicated the rep, nobody used it, and it was one more choice in a
dialog that is meant to be short.

## Buyers and delivery contacts are typed where the customer is set up

**The old system** adds an account first and its contacts afterwards on a screen of their own
(`SLPm011`). A delivery address (`PCKm015`) has a phone but nobody to ask for.

**RL One** takes the buyer's name, email and phone in the new customer dialog and saves them as
the account's first contact (job title "Buyer") in the same transaction, so the contact is there
to pick on the first quote. Each delivery address has its own contact name and email beside its
phone. The name and phone print on the BOL, the draft BOL and the trip's drop list, and the
driver sees who to ask for; the email prints nowhere. A blind BOL prints them too, as it already
printed the address's phone: they belong to the consignee, and it still shows none of the
customer's own contacts or details. BOLs read the address as it is now, so a reprint shows its
current contact, as it does its phone.

Why: sales feedback. The person who orders is known when the account is opened, and a customer
with several warehouses has a different person at each. Migration
`20270114500000_delivery_address_contacts.sql`.

## Customer locations are RL's stock at the customer

**The old system** moves a customer's finished stock between "customer locations" with Transfer
Customer Location Stock (`PCKt019`) and reports it by location and sales area (`PCKp048`) and by
warehouse bin (`PCKp078`). At RL multi-location stock was off and the location lookups empty, so
how the old system invoices such stock (on transfer or on use) cannot be read from the docs.

**RL One** keeps one stock system. A customer location is a stock location (Setup, Code tables,
Locations) with "Customer site of" set to the customer's account: a site of the customer's own
where RL keeps that customer's finished stock. Transfer Customer Location Stock moves pallets
between any location and the customer's locations, free pallets first and oldest first; a whole
pallet moves and keeps its history and job, part of a pallet splits onto a new pallet. Stock at a
customer location:

- holds only that customer's finished parts (Transfer Spec Stock and Transfer Customer Location
  Stock refuse anything else);
- stays RL's stock: it is in physical stock, the stock valuation and the finished-stock
  valuation, and a transfer changes neither quantity nor value;
- is left out of despatch: Despatch does not count it as stock to ship and does not pick it
  automatically, nor does an invoice raised from stock, since it is already at the customer.
  Staff can still choose such a pallet by hand on a despatch.

Why: the brief for this work asked for customer locations as a kind of location the stock screens
already understand, not a second stock system. Invoicing is not built: whether RL invoices stock
when it goes to the customer's site or when the customer uses it is the owner's decision (see
"Waiting on a decision"). No migration: the customer is a `customerCode` attribute on the
location code.

## AI-converted items and quotes

**The old system** has only what staff keyed in. RL Packaging's older quotes and spec sheets
live as Excel quote letters and PDFs in the shared drive, outside the old system.

**RL One** can take items and quotes an AI read from those files, marked as converted by AI
(`aiConversion` on `createSpec` and `createQuote`): the file it came from, when, how sure the
AI was, and its notes on what it guessed. Until someone compares one with its file and marks
it checked (`markSpecAiReviewed`, `markQuoteAiReviewed`), an item cannot be approved (so it
cannot be ordered), and a quote cannot be submitted, approved, sent, marked won or converted;
the screens also hold back printing a quote for the customer. A copy of an unchecked record is
unchecked too. Once checked, the record still says where it came from, and its history records
who checked it. The notes can quote prices read from the file, so they need `prices.view`.

Why: the owner wants years of quotes and specs in RL One without keying each one, and says
what the AI read is not approved until a person has checked it (2026-12-16). The old won quotes
are loaded as **quotes**, not items (the owner, 2026-12-29): the item list stays what RL makes
now, and the history is there to look up and make an item from. Each keeps its old number, and
so does the item it is converted to, which also takes its price history, its original files and
the note of where it came from and who checked it (`ConvertQuote.carryOldQuote`). Unchecked ones
have their own tab on the Quotes list and are not counted among the drafts. The importer
for the won quotes on the shared drive is [docs/quote-import.md](quote-import.md)
(`pnpm import:quotes`); this is the flag it sets. `SpecRepo.setStatus`, `QuoteRepo`
(`refuseUnchecked`), `ConvertQuote`.

## Stock is split by the stock team's types, with Trim and Overrun

**The old system** lists stock by part type: finished (spec) stock, board and other material. It
has no type for board offcuts kept to use again, and finished goods left over from a job are
plain free stock once released.

**RL One** splits the Stock list into the types Purchasing and Stock asked for (2026-12-16):
Stock sheets, Finish stock, Rolls, Trim, Overrun, Custom sheets, Finish customer's product
and Other (`stockCategories`, in the stock team's order). One
SQL expression works a part's type out (`PART_CATEGORY` in `apps/server/src/stock/categories.ts`).
Stock sheets and custom sheets are board with and without `is_stock_board`; "custom sheets" is
the stock team's name for what the code calls job board. Two types are new:

- **Trim** is reusable offcuts: a board part with `parts.is_trim`, never a stock sheet. It is
  board everywhere else (issuing, booking, job costing), so nothing there changed; finding the
  board part for a grade and size to order or import skips trim, and Board stock's re-order list
  leaves it out (it is never bought). Its number is `TRIM ` and the board number. Since Move to
  trim (see "Trim is reused at $0") new trim goes on tracked trim parts (`parts.trim_tracked`),
  one per grade and size; any generic trim part already on file stays as it was but is never
  offered for new trim.
- **Overrun** is a job's leftover finished goods released to stock when it is closed out: the
  pallets `job_leftovers` names with disposition `stock` (`OVERRUN_PALLET`), not a column. A
  finished part with overrun is on two rows, its overrun pallets under Overrun and the rest
  under its own finished type; the part itself stays one part.

Finished goods are two types (the stock team, 2026-12-16): **Finish stock**, RL's own generic
boxes sold to any customer, and **Finish customer's product**, boxes made to one customer's
spec. The line is who owns the item: a finished part of the house account is finish stock (see
"Stock items belong to a house account any customer orders from").

Why: the stock team works with these types, not with the old system's part kinds. Migration
`20270106000000_stock_categories.sql`; `StockRepo`, `apps/web/src/routes/_staff/stock/index.tsx`.

## Stock items belong to a house account any customer orders from

**The old system** keeps RL's own generic boxes as "stocked specs" of a customer account named
`STOCK` (Customer Specs `PCKp004` extracts "Customer and Stocked Specs"; its stock jobs carry
customer `STOCK`).

**RL One** keeps the same shape: one customer row is the **house account**
(`customers.house_account`, at most one, set in the customer's Edit window with `setup.edit`;
the old-system import marks `STOCK`). Its items are ordinary specs, so item numbers, joins
and reports work unchanged, and are **stock items**:

- Any customer orders them. Order entry lists a customer's own items, then the stock items,
  marked **Stock item**; a single-line order (`createOrderFromSpec`) names the ordering customer
  (`customerCode`), and a repeat line (`addOrderLine`) and a manual invoice accept a stock
  item's part. The order, despatch, invoice and status link are the ordering customer's.
- The part stays the house account's, so its stock is one pool under **Finish stock**.
- Prices are each ordering customer's own: orders are priced from the item's quoted breaks until
  that customer has a price list set (the first order starts one, with no customer part number);
  a customer's
  last order and its increases are theirs alone. A stock item's quote charges and usual
  delivery address are the house account's and are not offered to other customers.
- The house account never orders and is not invoiced: placing an order for it is refused, and
  order entry and manual invoices do not offer it. Stock jobs make its items for stock.
- Customers do not see stock items on their order-status link's request form (it lists the
  customer's own items only); staff order them.

Why: the stock team sells RL's generic boxes to any customer (2026-12-16) and the owner chose a
house account with full ordering by any customer. Migration `20270108000000_house_account.sql`;
`apps/server/src/shared/houseAccount.ts`, `SalesOrderRepo.placeLine`, `OrderEntry`.

## Quoted price history per item

**The old system** keeps an item's current price breaks and its orders' prices, but no history of
the prices it was quoted at.

**RL One** keeps one, from three places read together (`priceHistoryOf`): the dated prices of old
quote letters, the prices of every quote of the item sent from RL One, on the quote's date, and
the prices each applied customer price increase put on it, on its effective date. Undoing an
increase takes its prices out again. When two give a price for the same day and quantity, the
quote sent last wins, then the increase, then the letter. `spec_price_history` holds only the
letters: a price per item, or per old quote nobody has
made an item of yet, date and quantity (with its unit, currency, the increase the source applied
that day, and the source). The item page, and the quote's History tab, show it under
**Price history**, with the latest date and the customer's approved price increases
since (`customerIncreasesSince`, the same rules as the last order), compounded and applied to
the latest date's prices only. A USD price shows what it is in Canadian dollars today beside it ("A US
dollar price shows its Canadian one"). Prices are hidden
without `prices.view`.

Why: RL's old Excel quote letters carry dated price columns, often with an increase on each
(e.g. a price, then +12% on a later date, then +8%), and staff tell customers which increases
have taken effect since the last price they were given. The quote-letter importer fills the
table; there is no screen or RPC to edit it. A quote's own History tab still shows only the
letters it came from. Migration
`20270109100000_spec_price_history.sql`; `apps/server/src/specs/priceHistory.ts`.

## Delivery trips call at suppliers

**The old system** keeps collections and deliveries apart: Collection Trips (`PCKm031`) are runs of
their own, and a delivery trip only drops goods.

**RL One** lets a delivery trip stop at a supplier on the way and bring PO lines back: a collection
stop, placed among the drops, on the printouts and in driver mode, using the same collection
records as a collection trip ([transport.md](transport.md#collection-stops)). Collection trips work
as before.

Why: despatch asked for it ("Can we add a collection stop to a delivery route"). A truck passing a supplier on a delivery run made a second trip, or
the collection was arranged outside the system.

## Deliveries are planned on a board

**The old system** plans deliveries from the Delivery Schedule (`PCKe014`): a line is put on a
load from its row. The shop did the day-to-day planning outside it, on a Delivery Trello board:
holding lists (To be scheduled, Hold, Customer pick-up/courier and others), a list per weekday
with a date card and a card per delivery or a free-text note ("pickup 10am ish"), and labels
such as RUSH and Appointment.

**RL One** puts that board in the Delivery schedule (**Board**, beside **Table**): Unscheduled,
Hold and Customer pick-up / courier, then a lane per weekday of this week and next, each with its
trips and a "No trip yet" part. A card is a delivery still owed (an order line, or a call-off
instalment); dragging it to a trip plans the line onto the trip (`planOrderLines`), to a day
plans it for that day without one, and to a holding lane takes it off its trip. A drop on a day
with trips asks which one, or makes a new trip. Notes and the Rush and Appointment labels are
kept by RL One (`delivery_board_notes`, `delivery_board_places`); the Trello board's other lists
(Next week, Cross border, Daily courier, carriers) and product-type labels are not copied: the
next week is on the board, and a customer's usual delivery method shows on its cards.

Why: the owner asked for it (Trello card 62), "like the production planning" lanes, so the plan
lives with the orders and trips rather than in a separate Trello board that nobody keeps in step.
[transport.md](transport.md#delivery-board).

## Stops that are not deliveries go on the delivery board

**The old system** has no record of a trip's stops that are not orders: a run to pick up empty
pallets or drop off a sample was arranged by phone or written on the Trello board, and PO
collections went only on Collection Trips (`PCKm031`).

**RL One** lets staff add them on the delivery board (**Add stop**): a quick pick-up or drop-off
(an address typed in or filled from a customer's or supplier's, what it is, who to ask for,
phone, pallets, notes), or a PO pickup made from a sundry or board PO's lines. Either sits in a
lane, on a day, or on a delivery trip, where it is one of the trip's stops: on the pick and drop
lists, in the clock and route when its address is on the map, and in driver mode, where a quick
stop is ticked **Done**. They are stored with collection stops (`trip_pickups`, kind `pickup`,
`dropoff` or `collect`) so the trip's order, clock, load and printouts take them without a second
mechanism. A PO pickup on a trip is that trip's collection stop: its lines are collected and
booked in exactly as at any collection stop; off a trip its lines wait on it
(`trip_pickup_lines`).

Why: the shipping office asked for it (Trello card 77: "a place to assign quick pick ups like pallets …
sample drop offs or other items not in the system … a sundrie PO or a board PO for pickup"), so
those runs are planned on the board with the deliveries and reach the driver's phone.
[transport.md](transport.md#board-stops).

## Supplier on-time is a dashboard panel

**The old system** prints P/O Supplier Performance (`PCKp018`): a supplier's deliveries on time and
late for a range of due dates, with a number of days' tolerance.

**RL One** shows it on the dashboard (**Supplier on-time**) and on each supplier's page, always
over last month and this month so far: the share of purchase order lines on time, the average
days late, and the average days from ordering to the last delivery, worst supplier first. There
is no tolerance: a day after the due date is late. Each line counts once:

- A line is received once it is complete (all in, or closed short), on the day of its last
  delivery. A part delivery alone isn't "received". Cancelled receipts, cancelled lines and lines
  closed with nothing received are left out.
- A line past its due date and not all in counts as late now, in this month's figure, however
  long ago it was due.
- A line with no due date counts only towards the days to deliver.
- Outwork counts the same way: received is when the work came back.

Why: office feedback. Staff want to see who has been late lately without asking for a report;
the report itself was not used (go-live questionnaire R1). On-time shipping, our own figure,
counts deliveries the same way (latest despatch, no tolerance). `supplierOnTime`,
`SupplierOnTimeRepo`, `components/dashboard/supplier-on-time.tsx`.

## Close-out checks

**The old system** books a finished job's stock as it is counted, and a job is closed by marking
it complete. Nothing compares what went to stock with the board issued, the order or the item's
packing, so a miscount shows up later as wrong stock, a short shipment or a wrong invoice; paper
bookings and a board switched at the machine were put right by hand, move by move.

**RL One** checks the booking to stock that finishes a job, and gives the office one screen to
reconcile it (the user guide's `production/book-to-stock.md` and `production/reconcile-job.md`):

- **Soft checks, on the floor tablet and in the office alike** (`stockBookingWarnings`). The
  booking says whether it is the last of the job (ticked when it takes all that was made and the
  run is over). Only the last one is checked against what the board issued should give (sheets ×
  number up, within the tolerance in Setup › Company, 5% unless changed), the order's
  under-allowance, the pallet count the item's packing makes, and the last-off check
  (initials; a photo for a sample or a new item). Every booking is checked against the order's
  over-allowance and pallets fuller than the item's. Each check only warns: a reason lets the
  booking through, and the reason and the warnings stay with the receipt and on the job's History.
- **The shop floor may add a photo to a job** (`production.book`), but not rename or delete one
  ([attachments.md](attachments.md)).
- **Reconcile job is the office's** (`production.edit`), the last step before Complete job.
  Planned against actual (board, number up, sheets, good, scrap, pallets), and saving makes the
  moves in one transaction: board issued or returned, a board switch returned and issued as a
  substitute (yield then uses its number up), scrap booked, the finished goods' count corrected
  on the job's receipts. A variance over the tolerance, a board switch or any other warning
  needs a reason. Each reconciliation is kept (`job_close_outs`) and shown on the job's History.
- **Good on the last step is only raised to match the count**, never lowered: what the machine
  was booked with stays as it was booked. Stock booked beyond it (as when the floor booked on
  paper) is booked on the last step, and names who ran it when nothing was booked there.
- **Stock already shipped is not taken back.** The count can come down only by what is still in
  stock from the job; beyond that the reconciliation is refused and nothing changes. Goods that
  have left come back through a customer return, which keeps the despatch and invoice right.
- **Not done: saving the actual figures to the item.** Raising a new item version needs the
  number out across and along the new sheet, not only a total up, and a new version goes back
  through approval; the item's production sheet is edited in Edit item.

Why: a Trello card from the office asked for a final check before booking to stock, and for
planned against actual with paper bookings and board switches put right in one step.
`CloseOut.ts`, `JobCloseOutService`, `components/production/reconcile-job.tsx`.

## Samples are made on a job of their own

**The old system** keeps a Samples List (`PCKe023`): what was asked for and the customer's answer.
Nothing links a sample to production, so one was made on a stock job, whose boxes then had to be
written off, or on an order at no charge.

**RL One** raises a job from the request (**Make sample**), and the job points at its sample
(`works_orders.spec_sample_id`). It is an ordinary job on the item's route, planned, issued and
booked like any other, with these differences:

- **The item need not be approved**, since a sample usually comes first. Orders and stock jobs
  still need an approved or live item. The version's finished part is created for the job, as its
  first order would create it, but a part only samples have used does not count as ordered
  (`shared/sampleParts.ts`): it does not freeze the version's design or open it to stock jobs.
- **Nothing it makes goes into stock.** `bookToStock` refuses it. Goods enter stock only by that
  booking, so there is no pallet to sell, allocate, value or write off. The board issued and the
  time booked stay on the job as its cost. Lists of stock to book leave it out.
- **To make, being made and made are read from the job**, not stored. The request's own status
  stays the customer's answer. One sample has one job that is not cancelled (a unique index), so a
  second press finds the first job, and a cancelled one lets the sample be made again.
- **The job follows its request**: a new quantity until work starts, a new due date until it is
  complete. After that the change is refused, rather than leaving the two disagreeing.
- **The version's design holds while its sample is being made**, so what the customer approves is
  what the item says.

- **Sending is recorded on the request**: when, by whom or what courier, the tracking number and
  where to, with a packing slip to put in the parcel. A sample is not shipped on a BOL: it is on
  no order, nothing is invoiced and no stock leaves. One made elsewhere (a bought-in item's, or
  one cut by hand) can be marked as sent with no job.
- **Whoever asked for it is told when it is made** ([notifications.md](notifications.md)).

Raising the job takes `estimating.edit`, as the rest of the request does: whoever asks for the
sample raises its job, as whoever enters an order raises the order's.

Why: staff asked for a way to produce samples. `SampleJobs`, `makeSpecSample`,
`sendSpecSample`, `components/specs/sample-job.tsx`, `components/specs/send-sample-dialog.tsx`.

## One stock by location screen

**The old system** has two programs that show where stock is: Location Stock (`PCKp046`), each
part's stock summed per location, and Located Stock (`PCKp078`), stock per warehouse and bin
with the oldest pallet.

**RL One** shows both on one screen, Inventory by location (`/stock/locations`, the **By location** tab of
Inventory → **Finished stock**), with
a **By part** / **By warehouse bin** switch. Both views take the same filters (stock, location,
customer, part); the bin view adds the warehouse filter and the **Oldest pallet** column, and
marks a location at a customer's site. The old `/stock/located` address opens the bin view.
The two RPCs stay (`locationStock`, `locatedStock`); `locatedStock` gained the customer and part
filters so both views filter alike.

Both views, and Customer location inventory (`PCKp048`), list every row (`pageLocationStock`,
`pageLocatedStock` and `pageCustomerLocationStock` fetch a page at a time, with no cap),
download the rows as CSV and print from the browser, landscape, with a line saying what the
report was run for. The old CSV is the download; the old PDF is the browser's Print or Save as
PDF, as on the other reports.

Why: staff feedback (Trello card #26, "What is the difference between Location Stock and Located
Stock?"). Two screens with near-identical names and nearly the same columns read as one screen
twice. `apps/web/src/routes/_staff/stock/locations.tsx`.

## One BOLs screen

**The old system** has Despatch History (`SOPe018`), a row per despatched line.

**RL One** lists every shipment on one screen, Delivery and invoicing → **BOLs**
(`/despatches`), with a **By BOL** / **By shipped line** switch. By BOL is a row per BOL, with
its invoice and proof of delivery; By shipped line is the old system's list, with what went
early, on time or late. Both take the same customer, order and dates. `/despatch/history` opens
the shipped lines with the filters it was given, so saved links work.

Why: RL One had grown three lists of the same shipments (BOLs, Shipping history, and a History
tab on Shipping), each with different filters, so finding one meant knowing which to use. The
RPCs stay (`listDespatches`, `pageDespatches`, `listDespatchHistory`); `pageDespatches` gained
the order and missing-proof filters. `apps/web/src/routes/_staff/despatches/index.tsx`.

## Finished stock has a cover review

**The old system** holds a minimum and a re-order level on a finished part and lists those below
them (`PCKp042`). It shows no usage and has no maximum.

**RL One** adds an optional **Maximum stock** to finished parts and Reports › Finished stock cover:
what each stocked item used a week over 4, 13 and 52 weeks, how many weeks the stock lasts, and
which are below their minimum, due to re-order or over their maximum, with a stock job a click
away. It follows the stock sheets' review ("Stock sheets are re-ordered from usage"): cover is by
the 13-week average. Usage is what shipped on BOLs not cancelled plus what went into kits, with
every version of the item counted together. Available is free stock plus stock on order and stock
jobs still to make. The suggested quantity fills to the maximum, or without one to the higher of
the minimum and re-order level. Nothing is raised by itself.

Migration `20270210080633_part_max_stock.sql`; `StockReportRepo.finishedStockCover`.

## A customer's own sheets are received against the job

**The old system** has no receipt for sheets a customer sends in to be worked on: goods in needs a
purchase order.

**RL One** receives them on the job's page when the job's item names no board of ours, is not
bought in and is not a kit: how many sheets, what they are, the customer's slip, where they were
put and the day. They stay the customer's, so a receipt makes no stock and no cost and holds
nothing back: the job can run whether or not one is entered. One entered by mistake is taken off
and kept on record as removed. `customer_sheet_receipts`, migration
`20270210090851_customer_sheets.sql`.

## Goods received are split over the item's pallets

**The old system** asks for each stocked line's pallets on the receipt form (up to four groups of so
many pallets at so many each) and suggests none, and prints load tags only for an order's pallets.

**RL One** fills in a stocked line's pallets at goods in from the item's pallet quantity: 1,000 of an
item kept 300 to a pallet goes in as 3 pallets of 300 and 1 of 100. The receiver can change the
breakdown or make it one pallet. An item with no pallet quantity goes in as one pallet, and so does
a line that would make more than 200. Receive by supplier fills them in and lets the receiver change
them the same way. **Load tags** on the receipt prints a tag for each pallet received, on the job
load tag's layout, with **Received** in place of **Made**. Board prints one for each stack, from the
sheets in a stack typed on the print page; nothing about stacks is kept.

Decided 2026-12-30 (owner delegated the choice): filled in by default, and nothing else required. No
location, pallet type or tag has to be given to book goods in. Board stays one total of sheets
("Board is tracked by the sheet, by PO"). `palletFill` (`packages/domain/src/PalletCharge.ts`),
`PurchasingRepo.receive`, `ReceiptTags`, `receipt-pallets.tsx` and `receipt-tags.tsx` in
`apps/web/src/components/purchasing/`.

## Dies are found by size and listed when unused

**The old system** shows when a forme was last used on each spec's record, and nothing across them.

**RL One** finds a die or plate by size, its own or the inside size of an item that uses it, within
an inch a side and either way round; counts the jobs run with it; and lists those no job has run
with for a time that no open order or job needs. One never used counts from the day it was added.
The list only suggests: staff retire each one themselves. Jobs run in the old system are not
counted.

Decided 2026-12-30 (owner delegated the choice): dies and plates are kept 2 years after their last
run, as RL's standard terms and tooling notes have it. **Disposal list**
on Dies and on Printing plates starts at that time, which is a setting (Setup › Die types, **Keep
after last run (months)**, 24 to start with, `system_parameters.tooling_keep_months`). Staff can
still pick another time for one look. `ToolingSettingsRepo`,
`apps/web/src/components/tooling/tooling-page.tsx`.

## A quote under the minimum margin needs approval

**The old system** has no approval of quotations.

**RL One** asks an approver to approve a quote when approvals are on, and lets a small one approve
itself (**Auto-approve under**). A quote with any priced quantity under the **Minimum margin** needs
approval whatever it is worth, so a small order can't go out under target unseen. Both numbers are
on Setup → Quoting rates, Approval; a minimum of 0 asks for none. As before, a quote priced by an
approver needs no approval, and one already approved stays approved.

A quote with a **cost missing** (no board price, say) has no margin to compare, so it needs approval
at any size and never reads as above the minimum. The approver sees which cost is missing in place of the margins, and
approves only by ticking that they know the margin isn't known. The quote keeps saying so.

Decided 2026-12-30 (owner delegated the choice): the margin rule applies at every size, because the
profit improvement plan asks for approval of anything below target. Before, approvers were only
warned of a low margin on the quotes that reached them. To go back to that, set the minimum to 0.
`apps/server/src/quoting/approval.ts`.

## A supplier's whole reply goes on the quote

**The old system** keeps a supplier's answer to a request (`PCKp023`) apart from the quotation:
someone types it across.

**RL One** puts every line the supplier priced on the quote at once with **Use these prices**: board,
outside work, a bought-in part, or a die, plates or tooling. Staff say what each is for and can leave
one out; board is checked on the board form first, because its grade decides more than its price.

Outside work and a bought-in part keep each quantity's own price. Board, roll stock and a one-time
charge have one price on a quote, so staff pick which.

Decided 2026-12-30 (owner delegated the choice): all priced lines carry over, not only board, so
nothing a supplier charges is left to be typed again, or forgotten.

## A quote can be won before it is converted

**The old system** has no quote status: the quotation is the spec, and Create Order raises the
order.

**RL One** lets a rep mark a quote **Won** and leave the item and the order to somebody else. It
waits on the Quotes list's **To convert** tab and in the dashboard's **Waiting on you**; converting
it takes it off, and **Not won yet** undoes it, as **Not lost** undoes a quote marked lost. Both are
in the quote's status, on the quote and in the list. A sample can be asked for from a quote with no item
yet, and goes on the item when the quote is converted.

Decided 2026-12-30 (owner delegated the choice): the status sits between Sent and Won's item, and
samples need no item, because reps' quotes stayed drafts after the customer said yes, and reps hand
over samples before there is an order. A won quote is counted as won from the day it is marked.

## An approver answers each price

**The old system** has no approval of quotations.

**RL One** lets an approver approve some of a quote's quantities and not others, and give each a
lowest price. The rep may then change a typed price down to that without asking again. An approver
can also take an approval back.

Decided 2026-12-30 (owner delegated the choice): approvals are given a price at a time with a floor
today, and a whole-quote yes or no sent the quote back over one quantity. Approving with nothing
typed still approves the whole quote.

## Several quotes can be one multi-part quote

**The old system** prices one item a quotation; items sold together are separate ones.

**RL One** joins a customer's quotes as parts A, B, C, priced a part or a set, with a part's price
included in another's. A part is still a quote, with its own number, approval and item.

Decided 2026-12-30 (owner delegated the choice): parts are whole quotes, not lines, so each keeps
its quote type and costing. The parts go out together or not at all, and a set price missing a
part's price is not sent rather than guessed.

## A sent quote keeps its terms

**The old system** prints one set of terms on every quotation, as they are on the day.

**RL One** lets staff change the terms on one quote, keeps every wording Setup has had, and
reprints a sent quote with the terms it was sent with.

Decided 2026-12-30 (owner delegated the choice): what the customer was sent is what a reprint must
show. Quotes sent before this kept no terms, so they go on printing Setup's.

## Quotes start at the preferred board supplier

**The old system** leaves the board supplier on a quotation to whoever prices it.

**RL One** starts a quote's board at the supplier Setup › Board grades prefers, by grade, sheet
size, the order's MSF or customer: the same list purchasing buys from. Without a rule it takes the
cheapest, as before.

Decided 2026-12-30 (owner delegated the choice): one list for both, so a quote is priced on the
board that will be bought. The quote says when another supplier is cheaper, and staff can pick it.

## Items keep a minimum, a lead time and how often they are ordered

**The old system** keeps none of these on a spec.

**RL One** keeps them on the quote and the item, prints the minimum and the lead time on the
customer's copy, and shows all three in order entry. An order under the minimum warns and is taken.

Decided 2026-12-30 (owner delegated the choice): a warning, not a refusal, because staff agree
short runs with customers.

## Quote requests ask for the details of the job

**The old system** has no quote requests.

**RL One** has a box on a request for each thing an estimator otherwise goes back to ask: size,
board, first and later quantity, print, use and weight, delivery limits, budget, the price now paid,
and one-time or repeat. The quote started from the request takes them.

Decided 2026-12-30 (owner delegated the choice): all of them are optional, so a request can be
recorded during the call.

## A quote's margin can start by customer type

**The old system** has no starting margin.

**RL One** starts a new quote at the margin Setup › Quoting rates gives the customer's
classification, for one quote type or all of them, in place of the rate table's.

Decided 2026-12-30 (owner delegated the choice): the margins are a setting, empty to begin with, so
nothing changes until somebody types them; the figures are the owner's to set.

## A customer can ask to be told, or invoiced, before goods leave

**The old system** keeps such rules in the account's notes, which whoever ships has to read and
remember. A note for the driver goes in the narrative, which prints on the receiver's copy.

**RL One** keeps **Notify before shipping** and **Invoice before shipping** on the customer and on a
delivery address, and won't ship until whoever ships ticks that it was done; the BOL keeps that they
did. A **Driver only** note goes to the trip sheet and driver mode and is never printed on a BOL or
an invoice ([transport.md](transport.md), "Before it ships").

Why: the audit of the order desk's mail (2026-12) found goods sent before the customer's broker had
the invoice, and notes for drivers read by the receiver. It is a tick rather than a check of the
invoice, because the invoice is made with the BOL and most often sent by email.

## Invoices for goods going to the United States say where they were made

**The old system** prints no origin on an invoice; staff type it in the narrative.

**RL One** prints it by itself on an invoice whose goods ship to a United States address: the origin
("Product of Canada") and the maker ("Manufactured by …"), in the words kept on Setup > Company, and
the weight per pallet (the BOL's gross weight over its pallets). An item whose Customs name another
country says that country, goods bought in name no maker, and one bought in with no origin says
nothing (`originMarks` in `packages/domain/src/Customs.ts`). It is on the customer's invoice, apart
from the commercial invoice that prints with the BOL. The wording is looked up as the invoice is
printed, so a reprint has today's. Credit notes and manual invoices say nothing.

## Waiting on a decision

- **Partitions outside the four layouts** (Trello card 121). RL One quotes partitions slotted or
  die cut, the pieces together or separately. Whether any partition RL makes fits none of the
  four is open; no fifth layout is built.
- **Corrugator sheet limits for partitions** (Trello card 121). A custom partition sheet is cut
  down from the stock sheet size on Quoting rates; each corrugator's minimum and maximum, and
  keeping close to 40 × 48, are not applied, since RL One holds no corrugator sheet limits for
  quoting yet.
- **Partition spoilage** (Trello card 121). Stock sheets add 5% to the sheets to order and custom
  sheets none; the price carries rl-erp's waste on the layout (10%), not the 5%. Whether the 5%
  should also be priced, and whether Board to order should add it to stock sheets bought for a
  job (it orders exactly), is the owner's to confirm.

- **Credit status codes.** RL One keeps the old system's keyed credit statuses (clear, refer,
  on stop). Working credit out from the balance and limit needs customer balances from
  accounting (left for later in [api-phase-1.md](api-phase-1.md)).
- **Planning timestamps.** Operations are planned by day, as in the old system. Planning by
  time of day belongs with the scheduler (left for later).
- **Invoicing stock at a customer location.** RL One moves stock to and from a customer's own
  site and keeps it in RL's stock and valuation until it is despatched. Whether RL invoices it
  when it is transferred to the site or when the customer reports using it (and then how use is
  recorded) is for the owner; until then a customer location's stock is invoiced only through a
  despatch that picks its pallets by hand.

## Orders are followed, not looked up

**The old system** shows where an order is on the screens of each department: the order, Job Status
(`PCKt024`), the delivery schedule (`PCKe014`) and the despatches, each searched in turn. A rep
is a code on the account, tied to no user, and the order, job and despatch lists are everyone's.

**RL One** lets each person star an order in any of those lists. The star follows it everywhere, the
dashboard shows its lines from PO to delivery, and they are told when it is made, shipped and
delivered. An admin can link a user to a rep code, and every one of those lists can then be narrowed
to "My customers", or to any rep's ([sales.md](sales.md#following-orders)).

Why: sales feedback. A rep answers for a few customers' orders, and looked each one up in four
places to say when it would arrive.

## Stock sheets are re-ordered from usage

**The old system** keeps a minimum stock and re-order level on each stock sheet size, typed in
by hand, and proposes nothing (Maintain Stock Board, `PCKm007`; Board Stock Orders, `PCKt005`).

**RL One** proposes the re-order back to the minimum or re-order level (see "Board stock"), and
on Board stock's Re-order panel, and on a stock sheet line added to a board PO by hand, also
works out on the server (`reviewStockBoardOrder`, `packages/domain/src/StockBoardCover.ts`):

- **Usage**: sheets issued to jobs, less returns, a week over the last 4, 13 and 52 weeks.
  While RL One holds less history than a window (counted from the first board it issued), the
  average is over the history there is. Cover and suggestions go by the 13-week figure.
- **Weeks of cover**: available (on hand less held for jobs, plus on order for stock) ÷ usage.
- **Suggested order**: enough to cover the supplier's lead time plus the weeks to order, less
  what is available, rounded up to a bundle. Shown beside the next price break and the re-order
  level proposal, each with its MSF and weeks of cover, one click each; an order past the
  maximum weeks of cover is flagged.
- **Price tier and next break**: from the supplier's area bands (as Board to order), with the
  MSF more that reaches the next cheaper break and what it saves per MSF and on the order; the
  supplier's minimum and small-order premium against each PO's total MSF.
- **Suggested minimum and re-order level**: the minimum covers the lead time plus a week, the
  re-order level the lead time plus the weeks to order. Only applied when a buyer clicks **Use
  these** and saves.

Settings: a supplier's **board lead time** (blank: the company purchase lead time), **weeks to
order** (blank: 4), **most weeks of cover** (blank: 8) and whether its **price breaks count the
whole order's area**; a size's own weeks to order and most weeks of cover over its supplier's,
and **sheets per bundle**.

Why: the purchasing team asked for MSF, price breaks and a suggested quantity from usage while
re-ordering stock sheets (Trello card "Re-ordering stock board: show MSF and price breaks, and
suggest an order quantity from usage"). Choices made where the card left it open: usage is the
13-week average (the 4-week reacts to a spike, the 52-week lags); defaults of 4 and 8 weeks are
the card's own examples; a supplier's breaks count each line's area unless it is set to count
the whole order, so existing board POs are priced exactly as before, and Board to order for job
board keeps counting each line's area; suggestions round up to a bundle only once one is set.
Migration `20270123000000_stock_board_cover.sql`; `StockBoardPurchasing`,
`apps/web/src/components/stock/stock-board-review.tsx`.

## Stock sheets: MSF, a price from the price book, and a standard order

**The old system** orders stock sheets in sheets at the price on the supplier's price record
for the material (ten square-foot breaks, Adjust Material Prices `PCKm011`), and keeps no
standard order.

**RL One** (Trello card 66) also takes the quantity as MSF on Board stock's Re-order panel and
on a board PO's stock sheet line, rounding up to whole sheets or bundles
(`stockBoardSheetsForMsf`); shows the price per MSF, per sheet and the line total, or "No price
on file"; and keeps a **standard order** per stock sheet size (sheets and supplier, its MSF and
price worked out), set in the size's re-order settings, which re-ordering starts from.

A supplier with no price bands of its own for a stock sheet's grade is priced from the rl-erp
price book linked to that supplier (Setup › Board prices), one band per tier of the book, read
through the quotes' board pricer (`bookPriceBands`, `packages/domain/src/quoting/stock-sheet-prices.ts`).

Why: the owner asked to order stock board by MSF as well as sheets, to see the price to compare,
and for a standard order (sheets, MSF, price and supplier) changed through the settings button.
The price "wasn't coming up" because no supplier price bands were loaded from the old system,
while the real board prices live in the rl-erp price books quotes already use (all pricing
follows rl-erp's data). A grade a book can't be read from (HEX, chipboard, WRA or other special
board) still needs the supplier's own price or one typed. Migration
`20270204100000_stock_board_standard_order.sql`; `StockBoardPurchasing`;
`apps/web/src/components/stock/stock-board-review.tsx`.

## A new order line is due from the order date

**The old system** proposes a new sales order line's due date as today plus the sales lead time
(`PCKs014`), and with a lead time of 0 proposes none.

**RL One** proposes the order date plus the sales lead time, so with 0 the line is due on the
order date (or the next day the plant is open, see "Lead times"), and the proposal follows the
order date until staff type a due date of their own. **Required by**, at the top of a new order,
sets the due date of every line that has none of its own, and the order date stays today.
Lines added to a saved order are due when its open lines are, if those share a date that hasn't
passed, else today plus the lead time. They are typed on the order's own page, under its lines,
where the old system opens a window for each. Order entry can also make a new
(Pending) item for the customer without leaving the order; it still goes on an order only once
approved (see "Only approved and live specs are ordered"), and then joins it by itself.

An order dated after today shows a warning, on the new order and when its date is edited, and still
saves: due dates were being typed as order dates, which prices the order as of the wrong day.

Why: staff asked that new lines take the order date (2026-12-18), to add a new item from the
order's lines, and that an added line take the order's PO and due date (Trello, December 2026). `apps/web/src/components/orders/entry/use-entry-lines.ts`, `lines-editor.tsx`.

## Staff's words for three screens

**The old system** calls steps planned before today and not done **arrears** (Reschedule Works
Order Arrears, `PCKt020c`), and its menus speak of stock.

**RL One** says:

- **Overdue steps** for arrears: the button on Planning, its **Reschedule overdue steps**
  dialog, the dashboard queue and the Claude tool descriptions. A step overdue on the plan is not
  the same as a job past its due date, which planning cards still flag **Overdue** and the
  dashboard counts as late jobs.
- **Order schedule** for the screen RL One first called Order lines (`/order-lines`): every line
  of every order with what is outstanding and when it is due. A line on an order is still an
  order line.
- **Inventory** for the Stock sidebar section and its screens: Inventory, Board inventory,
  Inventory by location, Customer location inventory, Inventory audit, and the Inventory reports
  group. Trade terms keep the word: stock sheets, stock items, stock board, free stock, finish
  stock, in stock, Adjust stock, Stocktakes.

Addresses (`/stock/…`, `/order-lines`), RPC and tool names (`planArrears`,
`rescheduleArrears`) and permissions (`stock.view`) are unchanged, and the command palette still
finds each screen by its old name.

Why: staff asked on the Trello board (cards 63, 65 and 71, 2026-12-21): "arrears" is not a word
the shop uses, "order lines" did not say what the screen is for, and "inventory" is clearer than
"stock" for what RL holds. `apps/web/src/components/app/nav.ts` and the screens' titles.

## Item flags

**The old system** has no way to mark what kind of product an item is beyond its style. The
shop has kept that on its Trello boards instead, as coloured card labels: Box yellow, Pad pink,
Die Cut green, Partition blue, Laminated purple, Printed sky.

**RL One** has item flags (Setup › Item flags): a name and a colour from a fixed palette (flags
may share a colour). Each quote sheet type gives its items flags, and an item can carry extra
flags of its own (its page's **Flags** button). An item's type is the quote sheet its latest
costed version was costed on, else its latest quote's, else its style's FEFCO layout. The
flags show as small dots next to items, quotes, order lines and jobs: the items and quotes
lists, the item, order and job pages, the Order schedule and Production lists, the planning board
and the dashboard's overdue lists. The migration starts with the Trello labels on their types
(Printed on none).

Why: the owner asked for a flag of the item's type throughout the app, set up per type, with
several flags allowed and colours shared (Trello card 70). Migration
`20270204120000_item_flags.sql` (SQL functions `spec_item_type` and `item_flag_ids`);
`ItemFlagService`, `apps/web/src/components/item-flags.tsx`.

## Warehouse use is its own stock movement

**The old system** has no way to record stock RL's own warehouse team uses: stock boxes they
pack with never ship on a BOL, so someone writes them off with Adjust Pallet Stock (`PCKt010`),
or the count goes wrong.

**RL One** has **Used in warehouse** on Finish stock parts and on any part ticked **Used in our
warehouse** (`parts.warehouse_use`, set on Edit part). It takes the quantity from free stock,
oldest pallet first or from a chosen pallet, never from stock allocated to a job, and writes a
`warehouse_use` movement for each pallet, reference "Warehouse use", with an optional note, who
and when. The parts used in our warehouse list together under Inventory's **Warehouse use** tab.
It needs `stock.adjust`, like an adjustment. The stock valuation drops by each pallet's own unit
cost; like adjustments, nothing posts to QuickBooks.

The audit now names who made each movement (`stock_movements.created_by`, the **By** column).

Why: staff asked for it on the Trello board ("Stock boxes: Used in warehouse button",
https://trello.com/c/ujTEnorx), so warehouse use stays apart from count corrections and customer
shipments. Migration `20270206100000_warehouse_use.sql`; `StockRepo.recordWarehouseUse`,
`apps/web/src/components/stock/warehouse-use-dialog.tsx`.

## Board is tracked by the sheet, by PO

**The old system** keeps board in stock bins (pallets) with locations, as it does finished goods:
a board receipt (`PCKt016`) is broken into pallets, each with a bin and a location, and issuing
(`PCKt011`) picks bins. Nothing ties a sheet back to the PO it was bought on once it is issued.

**RL One** keeps sheet board as one total of sheets per size, with no pallets or locations:

- A board receipt is one number per PO line (a pallet breakdown or a location on a board line
  is refused). It becomes one lot (`pallets` row) that keeps the PO it came in on
  (`pallets.po_ref`; NULL is "PO unknown"). Board already in stock kept its pallets as lots,
  with no change to what is on hand: each took the PO of the receipt it came from where there is
  one, else PO unknown (migration backfill).
- A size on two POs shows as one total, with the sheets per PO underneath (the part page's
  **Sheets by PO**). Issuing takes the oldest PO first; the issue dialog can pick another PO or
  split a line across two. Each issue records the lot it came off, so the job page shows the PO,
  and a return goes back to the same PO.
- **Trace a board PO** (Inventory › Trim, tracing and audit › Trace a board PO, or **Trace this PO** on a board PO) lists every
  job and customer order that used the PO's sheets, as sheets, tracked trim or rack trim, what is
  left in stock and what went to trim: recall tracing from the PO on a load tag.
- Held for jobs, minimums and re-order levels, the issue overage and Close out job work on the
  totals as before. Finished-goods pallets are unchanged. A roll is still one pallet record, but
  keeps the PO it was received on too, so the trace works on a roll PO: its figures are pounds,
  not sheets, and a return to stock is in the unit that was issued.
- A finished pallet can be **split** (Pallets, the part page or the job page): some of its boxes
  go on a new pallet with the same job, location and cost, with `transfer_out`/`transfer_in`
  movements "Split pallet N" in its history, and both load tags print. It is still the stock its
  job made, booked in when the first pallet was, so it is written off, amended and aged with it;
  so is part of a pallet moved to a customer's location. Shipping part of a pallet
  already leaves the rest on it; the despatch page then offers its new load tag.

Why: board is bought and used by the sheet, and tracing a bad PO to the jobs that used it is
what matters, not which pallet (Trello card 98, https://trello.com/c/omDgHnEF). Migration
`20270207160000_board_by_sheet_and_trim.sql`; `BoardLotRepo`, `StockRepo.splitPallet`,
`apps/web/src/routes/_staff/stock/board-trace.tsx`.

## Trim is reused at $0

**The old system** has no trim: offcuts big enough to use again are either thrown away or kept
on a rack nobody counts, and a job that runs on them books nothing.

**RL One** tracks trim worth keeping, at no cost:

- **Move to trim** takes sheets into trim stock at $0, as a tracked trim part for the grade and
  size (in inches), keeping the PO they were bought on. A job's leftovers (the job page, or
  Reconcile job) stay costed to the job: they are not a return, so the job's cost does not
  change. The unused sheets they were cut from (as many as the trim, unless staff say
  otherwise) are no longer counted as with the job, so reconciling it, then or later, does not
  also return them to stock. Stock board excess (Inventory › Trim, tracing and audit › Trim) is taken out of stock and its cost written off, with
  a reason, shown on the move.
- **Add trim** (the Trim screen) puts in trim that was never on a job or in stock in RL One,
  such as the full count loaded at go-live or sheets found on the floor: size, grade, sheets, the
  PO on the load tag or PO unknown, and a reason, which is required. It goes on the same tracked
  trim part at $0; nothing comes off a job or stock board and nothing is written off. It needs
  `stock.adjust`, as an adjustment does, and follows the same cut-off. The form sends sheets RL
  One still has to Move to trim, which takes them out of where they were, so nothing is counted
  twice. The Trim history lists each lot added with who, when and why, and tracing its PO finds
  it and the jobs that used it. Lots are entered one at a time: a list can't be imported.
- The **trim cut-off** (the Trim screen's Settings; default 50 sheets, and an optional minimum
  sheet Width and Length, blank for no check) warns before tracking less: under it, trim
  normally goes to the rack, and moving it anyway needs a tick. A trim lot run down to a few
  sheets is moved to the rack with **Move rest to rack**.
- **Rack trim** is never counted. A job that ran on it is marked **Used rack trim** with the PO on
  the load tag, or PO unknown: no stock moves, the job counts as having its board (it can be
  booked, and is not shown short of board or on Board to order), and recall tracing finds it.
- Planning (Board decisions, Board to order) offers tracked trim of the job's grade first, at
  $0, and picks it when it covers the job. Quotes keep pricing board at full cost: trim is never
  a quote's stock sheet.

Why: the owner wants usable trim reused and traced like any board, with no cost because the job
it came from already paid for it (Trello card 100, https://trello.com/c/vfuHOyVV). Migration
`20270207160000_board_by_sheet_and_trim.sql` (`trim_moves`, `job_rack_trim`, company
settings `trim_min_*`) and `20270212213927_trim_added_by_hand.sql` (`trim_moves.source` `added`);
`BoardLotRepo.moveToTrim`, `BoardLotRepo.addTrim`, `apps/web/src/routes/_staff/stock/trim.tsx`.

## Dies and plates can be flagged for repair

**The old system** has no repair state for a forme or stereo: its origination record
(`PCKt001o`) is No Action, Enquired, Ordered, In Stock, Supplied or Scrapped, with free-text
notes, and nothing warns an order or job that its die is damaged.

**RL One** lets staff flag a die or plate set **Needs repair** with what is wrong (who and when
are recorded), separate from its condition. While it is flagged, every open order line to make
and every open job whose item's version names it (its die or print reference) shows a warning:
on the sales order, on the job page and its badges (planning cards, the jobs list, the shop floor
tablet), on Tooling to order's **Repairs** tab, and in Waiting on you's **Tooling to repair**
(those with no repair PO yet, for `purchasing.edit`). It is worked out from the open orders and
jobs each time, so an order taken before the flag was set shows it too. The flag clears when
someone presses **Repaired**, when a tooling PO line that repairs or replaces the tool is
received, or when the tool is retired; each flag stays as the tool's repair history. A tooling
PO line can be a **repair** of a tool in the register: receiving it puts the tool back in Good
condition without changing its maker.

Why: the owner asked for "a flag on dies that need repair that would trigger [when] an item is
ordered" (Trello card 105, https://trello.com/c/6qSwH12C). Plates got the same flag because they
share the register. Migration `20270207110000_tooling_repairs.sql`; `ToolingRepo.flagRepair`,
`markRepaired`, `listRepairs`, `toolingSql.ts` (`TOOL_USES`, `jobTooling`),
`apps/web/src/components/tooling/tooling-repair.tsx`.

## CAD revisions follow the tool

**The old system** keeps no files with a forme or stereo, no CAD revisions and no approval, and
receiving a die on a sundry PO asks for nothing but the quantity.

**RL One** lets a file on an item, quote, job, tooling PO or die or plate be marked as a die's
**CAD** or a plate's **artwork**, with its revision, and approved (who and when are kept). The
latest approved drawing of a record (and, on a PO, of a line) is **current**; one approved before
it, or added before it was approved, is **old** and kept, marked "don't use"; the rest wait
for approval. Files follow the tool without being uploaded again: Tooling to order opens the
item's and quote's files, the raise PO window ticks their current CAD or artwork (and takes new
files, uploaded to the PO for their line), the PO page offers the items' drawings to add, and
receiving a line copies its files onto the die or plate. A copy keeps its drawing, revision and
approval, names the file it came from, and shares the stored content. A tooling line also tells
the maker the die's number up, die size, press sheet and board grade and flute, or the plates'
print size, filled in from the item where it has them and printed on the PO with the CAD
revision. A line going out without a current, approved CAD or artwork warns on the PO and in
**Mark as sent**, which lists the files that go (old revisions left out) to download and
attach; each send records the files and revisions that went. Receiving a die or plate line asks
for its number, shelf, whether it matches the CAD or artwork, a note or photo and its condition;
a repair asks only for the check and condition. The shelf, condition, number up, die size and
maker go on the record. One that does not match is still received, and flagged **Needs repair**
with what is wrong, so the jobs that need it warn until it is sorted. The shop floor's CAD banner
opens the current, approved CAD (the die's, then the item's) and marks old revisions.

Why: Mike asked for a place to add CADs and other files when ordering tooling, for the file to
follow the die into the register, and for the right details when ordering and receiving (Trello
card 114, https://trello.com/c/SwY1EFFo): a die cut from an old CAD is an expensive mistake,
better caught before the die is on the press. The PO and its files are emailed from RL One, or
sent the usual way and the send recorded (approving POs waits for the owner, U5, U6, U13). Migration `20270209171453_tooling_cad_revisions.sql`;
`apps/server/src/attachments/drawingSql.ts`, `toolingLines.receiveToolingLine`,
`apps/web/src/components/purchasing/tooling-receipt.tsx`.

## Die-cut sheet sizes: die size, press sheet and order sheet

**The old system** keeps a blank, a number out and a die-cut trim (default 1" each way,
`dietrim`; a trim of 0 is not kept) and works the sheet out as the blank times the number out
plus trim. Its die record (`PCKe021`) has one size, meant for the sheet, so the die's cutting
size is easily typed there by mistake. It has no idea of a sheet holding several press sheets,
nor of the sheet sizes a board supplier can make.

**RL One** names four sizes the same everywhere (Trello card 101, docs/sheet-sizes.md): the
**blank**, the **die size** (the die's overall cut size, all pieces included, with its number up;
typed in or taken from the die record, never worked out from the blank), the **press sheet**
(die size plus trim) and the **order sheet** (what is bought: press sheets across and along,
plus an optional cut-down trim). Width and length trim are separate and each can be 0. A
die-cut type sets the starting trim: a full die cut trims both ways, a partial one none (staff
pick width, length or both), a box with die-cut features (hand holes, vents) runs on its blank
with no trim. Edit item works the die size out from a typed press sheet and the press sheet from
a typed die size. Setup › Supplier sheet limits keeps each board supplier's smallest and largest
sheet and the order sheet to aim for (40 x 48); Edit item suggests order-sheet layouts near it
and checks the order sheet against the item's supplier, width to width and length to length,
never turning the board. Board to order and the board PO buy the order sheet (quantity over the
number up over the press sheets on each); the job sheet shows both sheets.

An item saved before the change keeps its sheet as both its press sheet and its order sheet;
nothing is recalculated. The die record's two sizes are now labelled die size width and length.

Why: blank × number up + trim is wrong for nested multi-up dies, partial dies that trim one
edge, boxes with hand holes, and small items that need several press sheets on one order sheet
to meet a corrugator's minimum (Mike's request, Trello card 101, Dec 23, 2026). Migration
`20270207145000_die_cut_sheet_sizes.sql`; `packages/domain/src/SheetSize.ts`,
`SheetSizeRepo`, `apps/web/src/components/specs/spec-order-sheet.tsx`,
`apps/web/src/routes/_staff/setup/sheet-limits.tsx`.

## A price each is to 3 decimals

**rl-erp**, whose quoting RL One took over, rounds a unit price to 3 decimals under $10 and to the
cent from $10, and its editor shows costs to 4.

**RL One** rounds and shows every price and cost each on a quote to 3 decimals ($1.379, $13.120), on
staff screens and the customer's copy. US$ prices worked out from Canadian ones and customer price
increases round a price each the same way. Totals and prices per 1,000 on the customer's copy are to
the cent. A price kept to 4 decimals because its total is fixed (a minimum, an old letter's price)
stays exact underneath. Quotes already sent keep their Canadian prices.

Orders, invoices and item price lists follow the same rule (they kept 4 decimals before): see
[sales.md](sales.md#how-a-line-is-priced). Items priced per 1,000 or a lot keep dollars and cents, and
their price per piece is not rounded to 3, which would move a price per 1,000 to the dollar.
Purchase prices and stock costs keep their 4 decimals; a price each on a printed purchase order shows
at least 3. Prices saved before are not rewritten.

Why: prices with 2, 3 and 4 decimals side by side read as mistakes (business feedback, 2026-12-29).
`roundUnitPrice` and `unitPriceText` in `packages/domain/src/quoting/common.ts`; `roundLinePrice` in
`packages/domain/src/Spec.ts`.

## A price per 1,000 ft² is converted by the item's size

**The old system** lets a line be priced per any unit in its table (MSF, ft², pallet, pounds) and
values it as quantity / the unit's per-value x price, whatever the unit measures: $50 per MSF on
1,000 sheets of 32 ft² comes to $50.

**RL One** copied that at first. **Now** a price typed per area, weight or pallet on a sales line
or invoice line is saved as the price per 1,000 pieces it comes to ($1,600.00), from the item's
size, weight or pallet quantity, and is refused when that is not on file. Items, orders and
invoices are only kept each, per hundred, per 1,000 or as a lot.

Why: the money was wrong, from 1/32 of the right amount to 500 times it. Keeping one kind of unit
means every total, credit and price list goes on using the same `priced_value` rule, and the
printed price times the printed quantity comes to the amount. See
[sales.md](sales.md#how-a-line-is-priced); `packages/domain/src/PriceUnit.ts`.

## Quotes are emailed from orders@, and only from there

**The old system** prints quotations to PDF (`PCKp004`, `PCKp031` in a batch) and has a
right-click email (`PCKz002`) that sends the document from the person's own setup; it keeps no
record of who a quote went to (docs/functional/01-sales-estimating.md, 2.10).

**RL One** sends a quote itself: in the send dialog, **Email from orders@** mails the quote text
(editable), with the customer's copy attached as a PDF, through Microsoft Graph and, once Microsoft has taken it, records the
send exactly as **Mark sent** does (`emailQuote`). It always sends as the shared mailbox
orders@rlpackaging.ca: the sender is a constant in the backend, never read from a request, a
setting or the signed-in user, and the Entra app may send as no other mailbox. Whoever presses
send is copied and gets the replies (Reply-To), at the address they sign in with. Every attempt is
kept (`email_sends`), with its outcome: sent, logged only (no mail keys on the site, or staging
held back every recipient) or failed; one that did not go out records nothing on the quote.
Staging emails only @rlpackaging.ca addresses, and a site without the keys (local, CI) sends
nothing. Staff can still send from their own mailbox and record it (**I sent it myself**).

Why: the owner's rule, "Everything sends as orders@rlpackaging.ca, never anything else", so
nobody's own mailbox speaks for the company; and functional question 15 asked for email from the
app with a log. Decided 2026-12-30 (owner delegated the choice): the email still comes from
orders@, with the sender copied and replied to, because reps otherwise never saw what went out or
the replies. Migration
`20270209213433_email_sends.sql`; `apps/server/src/mail/Mailer.ts`, [email.md](email.md).

## Staff email invoices, acknowledgements, POs and pickup notices

**The old system** prints each document and can email one by hand from the person's own setup
(`PCKz002`, `POPt001e`). It keeps no record of who got what, and nothing about a pickup.

**RL One** emails six more documents from orders@, each from a button on its own page: an issued
invoice or credit note, an order acknowledgement, a purchase order, a notice that a pickup is
ready, a supplier quote request, and an approved price increase's letter to a customer. **Nothing is ever sent by itself.** The dialog shows who it goes to, the subject, the
message and the PDF as it will go, and nothing leaves until someone presses **Send email**.

- **Several at once** go one email for each customer or supplier: invoices ticked in the register,
  POs or orders (their acknowledgements) ticked in the list or in a print run, and all the letters of
  an increase. Each email is
  shown in turn, to send or skip. Nothing sends the lot unseen.
- **Who gets it** is the contact marked for that document: a customer's contact for invoices and
  credit notes, acknowledgements, pickup notices or price letters, a supplier's for purchase
  orders or quote requests. With nobody
  marked, RL One offers the order's own contact or the account's address, and staff can change it
  ([email.md](email.md), "Who gets which").
- **The sender** is copied and gets the replies, as for a quote.
- **An invoice goes with its signed BOL**, in one PDF, to a customer who requires it: the server
  refuses it without. Any other shipment's invoice can take it along.
- **It is recorded as sent** with who, when, to whom and which files, only once it has gone.
  An acknowledgement is then marked sent, and a PO's send is recorded, which locks it. An attempt
  that didn't go out is kept with why.
  A quote request is marked sent the same way.
- **Files over 2.2 MB in all** can't be attached (Microsoft takes 3 MB in one request, and the
  app may only send mail), which a few scanned BOLs reach. The largest go as links instead, each
  opening that one file for 30 days without signing in. A PDF over 12 MB is still refused: send
  fewer at once, or from your own mailbox.
- **A price letter** waits for the increase to be approved: a draft's prices can still change.

Why: decided 2026-12-30 (owner delegated the choice): yes, by a person's button and never
automatically. The PDFs and the mailer were there, and staff were emailing the same invoices with
their signed BOLs, and the same pickup notices, by hand. Batches, quote
requests, price letters and links were decided the same day, on the same delegation. This settles
"Telling the customer a pickup is ready", which waited on the owner. Migration `20270212071456_document_emails.sql`;
`apps/server/src/mail/DocumentEmails.ts`, `apps/web/src/components/email/`, [email.md](email.md).

## The customer is emailed the proof of delivery, from our trucks only

**The old system** keeps no proof of delivery: the signed bill of lading stays on paper, and
nothing tells the customer their goods arrived. rl-erp planned to email the signed BOL to the
customer but never sent it.

**RL One** emails it, under the owner's rules of 2026-12-29. A customer is emailed only when
its **Email proof of delivery** switch is on (off by default). Only a delivery our driver
confirmed in driver mode is emailed (despatch staff covering for a driver count), never a
carrier's signed BOL uploaded as a scan. The email attaches the customer's copy the phone draws
beside the receipt: the BOL number, PO, when, who received it and the signature, never the
driver's photo, the location or the note. An all-good delivery is emailed by itself once it is
saved; a short, damaged or refused one is not, and the BOL's **Email proof of delivery** sends
it once the office has spoken to the customer (and sends an all-good one again). It goes to
the delivery address's contact email, else the order's contact; with neither, nothing is sent
and the BOL says so. The message carries no prices, costs, notes or staff names, and goes from
orders@rlpackaging.ca like every email RL One sends.

Why: the owner wants customers told their goods arrived, with the signature as proof, without
sending photos of their dock or telling a customer about a problem before the office has
spoken to them; carriers send their own paperwork. RL One sales orders have no contact of their
own unless staff pick who placed them (**Ordered by**), so "the order's contact" is that person,
else the contact on the item ordered (the spec's contact).

Decided 2026-12-30 (owner delegated the choice): one a person sends copies them and takes the
replies to them, like every email staff send. One sent by itself takes its replies at orders@, not
at the rep: the whole order desk reads that mailbox, and a rep may be away or have left.
Migration `20270210000556_proof_of_delivery_emails.sql`; `apps/server/src/despatch/ProofEmails.ts`,
[transport.md](transport.md) ("Emailing the proof of delivery"), [email.md](email.md).

## An invoice can wait for the signed BOL

**The old system** keeps no proof of delivery and issues an invoice whether or not the signed
bill of lading came back; staff who must send both keep a pile of paper.

**RL One** has a switch on the customer, **Signed BOL required to invoice** (off by default,
`customers.signed_bol_required`). With it on, a shipment's invoice can't be issued until the BOL
has its proof of delivery, whether a scan or our driver's receipt; a batch leaves it out and says
so. Manual invoices and credit notes, which bill no shipment, never wait. The invoice's print page
puts the signed BOL after the invoice in one PDF; a driver's receipt goes in as the customer's
copy, with no photo, location or note, as for the emailed proof.

A batch does the same, each BOL after its own invoice, and names the invoices that have none.

Why: some customers don't pay an invoice without the signed BOL. The two are emailed together
("Staff email invoices, acknowledgements, POs and pickup notices"). Migration
`20270211024033_signed_bol_required.sql`; `InvoiceService.issue`,
`apps/web/src/components/invoices/pdf/append-proof.ts`.

## Customer documents are PDFs that fit their pages

**The old system** spools each document as a PDF on the server (`PCKp004` quotations, served by
`masterplanspool.pl`) and lays it out at a fixed size; a long quotation runs onto more pages
wherever the text happens to break (docs/functional/01-sales-estimating.md).

**RL One** makes the document itself as a PDF, in the browser, with no print dialog and no
server: the quote's customer's copy is the first (`/quotes/$quoteNo/print`, `/quotes/print`).
The page shows the PDF, and **Print** and **Download PDF** give that same file. **Email from
orders@** attaches it too. The browser makes it with react-pdf (`@react-pdf/renderer`, pinned to
one exact version) and the fonts the app uses, so it looks the same on every computer. A
customer document follows one page rule:

1. One page at full size if it fits.
2. Otherwise the spacing tightens.
3. Otherwise the whole document shrinks, but never below 0.70 or below 6.5 pt body text.
4. A short document (a quote with four price rows or fewer) is always one page.
5. Otherwise it runs at full size over several pages:
   - the header repeats on every page;
   - a price row never splits;
   - an item breaks only between its prices and its pallet and charge rows, and its next part
     is marked "(continued)";
   - every page but the last is at least about two-thirds full;
   - the closing and the terms stay together;
   - the footer reads "Quote ZZQ1004 · Page 1 of 2", and only when there is more than one page.
6. Quotes printed together each start a new page.

The order acknowledgement (`/orders/$orderNo/acknowledgement`, the batch print
`/orders/acknowledgements`) and the invoice and credit note (`/invoices/$invoiceNo/print`, and
`/invoices/print` for picked documents, a range, a customer's or a reprint marked "Copy") follow
the same rule, and one that still needs several pages closes up its spacing, with the type at full
size, when that saves a page. Their layout is the HTML one they replace, set at the line height of the table
designs (1.5); a short one is ten lines or fewer. One that runs over:

- repeats the table's column headings at the top of each page;
- never splits a line;
- carries its last lines over with the totals (three on an acknowledgement, two on an
  invoice; fewer or more when that leaves a page too empty), so the totals never stand alone;
- reads "Order acknowledgement 1234 · Page 2 of 3" or "Invoice 500123 · Page 2 of 3" at the
  foot of each page.

A word with no spaces that is wider than its column (a pasted reference) breaks inside, as the
HTML's `wrap-anywhere` did. The acknowledgement's emailed text (**Copy text**) is unchanged.

Paperwork for the floor (job sheets, pallet labels, production tags) is made the same way, as
PDFs in the browser (`apps/web/src/components/production/pdf/`), but stays one page a docket,
label or tag and does not follow this rule. A laminated job sheet is two pages (outer, then
inner sleeve), and a batch puts each document on its own page.

Why: the owner wants documents that look the same wherever they are opened, printed or
emailed, without a browser's print settings deciding the margins, and without a quote that
runs a few lines onto a second page. Making the PDF in the browser keeps the server free of a
PDF engine, and the email can attach exactly what staff saw. Code:
`apps/web/src/components/pdf/kit/` (its README has the rules and react-pdf's quirks),
`apps/web/src/components/quotes/pdf/`, `apps/web/src/components/orders/pdf/` and
`apps/web/src/components/invoices/pdf/`.

## BOLs are PDFs that fit their pages

**The old system** spools the despatch note as a PDF on its server at a fixed size (`PCKt004`;
`SOPe018` reprints a batch), and a long one runs onto more pages wherever it happens to break.

**RL One** makes the BOL, a batch of BOLs and the draft BOL as PDFs in the browser, as it does
the quote ("Customer documents are PDFs that fit their pages"): `/despatches/$despatchNo/print`,
`/despatches/print` and `/despatches/drafts/$draftNo/print` show the PDF, with **Print** and
**Download PDF**. The layout is the HTML BOL's; what changed is how it meets the page:

- A BOL follows the customer document rule: one page at full size; else tightened; else shrunk
  to no less than 6.5 pt body text (0.73).
- A BOL of ten lines or fewer is always one page, shrinking further if it must.
- A longer one prints at full size over several pages. The table's headings repeat on every
  page, and a line never splits. The last lines (up to three) travel with the total and the
  signature boxes, so the signatures never stand alone. The footer reads "BOL 30002 · Page 2 of
  3", or "Packing slip 30002 · …" on a blind one.
- In a batch each BOL is fitted on its own and starts a new page; a cancelled one is left out.
- The draft BOL is floor paperwork, always one page: it tightens and shrinks as far as it takes,
  with the sign-off at the foot. The HTML draft was sized taller than the page and spilled onto
  a second.

Why: the owner's page rules for documents (2026-12-29): customer documents readable and on as
few pages as stay readable, floor paperwork always one page. Code:
`apps/web/src/components/despatch/pdf/` (`bol-pdf-fit.tsx` has the rule).

## Reports and lists are PDFs that run over pages

**The old system** spools each report through Print into a PDF or CSV on the server, at a fixed
layout. RL One first printed its reports and lists from the browser, landscape, with the
browser deciding where pages break.

**RL One** makes each report and printed list as a PDF in the browser, like the quote's
customer's copy: every screen report's **Print**, Delivery requirements' and Shipped lines'
**Print list**, Expected deliveries, Stock by location, Customer location inventory, the
delivery schedule and the schedule by day, a stocktake's count sheets, a machine's outstanding
jobs, the work-to lists, the balance list and the planning morning sheet. **Print** opens the
PDF in a window (or on the print page) with **Print** and **Download PDF**. How they differ from
the screen:

- A report runs onto as many pages as it needs at full size. The column headings repeat on
  every page, a row never splits, and every page says "<name> · Page n of m".
- Long text wraps in its column instead of being cut off with "…". A table too wide for the page
  is set smaller, never below 6.5 pt type.
- Rows are tighter than on screen (5 px of padding, not 8), so more fit a page.
- The balance list, once one page whatever its length, runs onto a second page when it must.
- The morning sheet is floor paperwork: always one Letter page, set smaller on a long day. Its
  columns keep the page's width; only the type and the rows get smaller.
- Steps not yet reached print muted rather than in italics: the PDF fonts have no italic.

Why: the owner wants every printout to look the same on every computer and printer, readable,
and without a browser's print settings deciding the margins or where a page breaks. Code:
`apps/web/src/components/pdf/report/` and `apps/web/src/components/pdf/kit/report-table.tsx`.

## A long board order prints over several pages

**The old system** prints each board order on one page (Board Orders, `PCKp005`), and RL One's
first print copied that: a board order was shrunk until it fitted one sheet, however many lines
it had, so a 17-line order printed at about half size.

**RL One** makes purchase orders, board orders included, as PDFs that follow the page rule for
customer documents (above, "Customer documents are PDFs that fit their pages"): one page at full
size, then tightened, then shrunk no further than 6.5 pt body text; an order of ten lines or
fewer always stays on one page. A longer order prints at full size over several pages: the
table's headings repeat on each page, a line never splits, the last lines go over with the
totals, notes and closing, and the footer reads "Purchase order 90101 · Page 2 of 3". On one
page a board order keeps the docket's quarter-inch top and bottom margins; over several pages
it has the letter page's half inch. A run of board orders (**Print board orders**) is one PDF,
each order starting a new page. Price increase letters follow the same rule, one letter per
customer, each starting a new page; a letter of ten prices or fewer always stays on one page.

Why: the owner's page rule for supplier and customer documents (2026-12-29): "readable and
smart". A board order printed at half size is hard to read on the mill's floor; full size over
two or three pages is not. Code: `apps/web/src/components/purchasing/pdf/` and
`apps/web/src/components/quotes/increases/pdf/`.

## A delivery that went wrong stays open until it is dealt with

**The old system** moves a trip as a whole from Drops Made to Drops Confirmed in the office. It has
no place to say that one drop was short, damaged or refused, and the invoice goes out as raised.

**RL One** keeps a delivery that was short, damaged, refused or not taken open until there is a
credit note, a customer return that is credited (or marked as needing no credit), or someone says
why nothing more is needed. Until then it is
counted under "Deliveries with a problem", the customer's rep and whoever entered the order are
told, and its invoice warns when it is looked at, issued or posted. The warning never stops the
invoice: accounts may have good reason to send it. Carrier and pickup deliveries are recorded on
the BOL by the office, with the customer signing on screen for a pickup. The empty pallets
collected at a delivery go straight into stock at $0.

Why: a full invoice for goods that never arrived costs a dispute and a credit later, and nobody in
the office hears of it from the driver's phone alone. Migration
`20270210072112_delivery_problems_and_pickup.sql`; [transport.md](transport.md) ("Deliveries with a
problem").

## Goods sent back wait for their credit

**The old system** has no customer return: a manual credit can tick "Return Goods" (`PCKt013`).

**RL One** keeps a return on a list for accounts until it has a credit note or a reason why it needs
none, tells them when one is recorded, and warns on the invoices that bill the goods. When the goods
ship again, the next invoice bills them a second time and says so until the first bill is credited.
Empty pallets drivers collect wait for accounts the same way, with each customer's balance.

Decided 2026-12-30 (owner delegated the choice): a collected pallet earns a credit at the price it
was billed to that customer, up to the number billed and not credited yet, the oldest billed first.
Pallets past that number, or never billed (the customer's own, or free), earn none. RL One says what
is due and from which invoice; accounts still raise the credit note. The standard terms bill pallets
when they ship and credit them when they come back.

Why: the audit of 2026-12-29 found that recording a return cleared the delivery problem with nothing
credited, and that nobody in accounts heard of pallets coming back. [transport.md](transport.md)
("Returns to credit"), [empty-pallets.md](empty-pallets.md).

## A pro forma customer's orders are held until paid

**The old system** can raise a proforma invoice for approval (`PCKt021`), but the module is off, and
a customer on credit status Proforma ships like any other.

**RL One** refuses the BOL of a pro forma customer's order until a payment is recorded on it, for
every order or the first few, as set on the customer ([sales.md](sales.md), "Prepayment"). There is
no proforma invoice; the payment is a release, not an accounting entry.

Decided 2026-12-30 (owner delegated the choice): a new customer pays for its **first two** orders. A
customer put on Pro forma gets that number, which is a setting (**Setup, Company**) and can be changed
on the customer; emptied there, it is every order. Two is what the new-customer email and package say,
and they are newer than the terms that say one.

Why: staff said new customers pay for their first orders before they ship, and nothing held them.
Customers already on Pro forma when this was built pay for every order until a number is set.

Decided 2026-12-31 (the cautious reading; the owner may say otherwise): the order ships once its
payments come to what was asked, which is its deposits when any are billed, else the whole order with
tax. Less than that leaves it held, unless somebody with `credit.override` lets it ship anyway with a
reason. Before, any payment released it. Payments recorded before this still release their orders.

## A moved date keeps the first promise

**The old system** has one due date on an order line. Moving it overwrites it, so a delivery we
postponed counts as on time against the last date we gave.

**RL One** keeps the day first promised, with why it moved and whether the customer has been told,
and measures on-time shipping against it. A date the customer asked for, or one entered wrong, is a
new promise ([sales.md](sales.md#moved-dates)). Orders moved later before this was built took their
first due date as the promise, so past on-time figures can read lower than before. The At risk panel
lists every line later than promised with its next step and whose job that is, so nobody has to
remember whom to call.

Decided 2026-12-30 (owner delegated the choice): the Production role may move a promised date too
(`rescheduleDeliveries`, which takes `despatch.edit`), always with a reason, as must anyone who moves
one without `orders.edit`, since planning the work and the shipments is one job here. The move is
kept in the history like any other, and the first promise still counts for on-time. Amending the
order line itself stays with Sales.

Why: the audit of 2026-12-29 (O-2) found late work hidden by rescheduling, and nobody could see
which customers still had to be told. `apps/server/src/sales/dateMoves.ts`.

## Rush is a flag on the order line

**The old system** has no rush mark on an order or a job; staff wrote it in the notes.

**RL One** has **Rush** on the order line, shown on its job, the plan, the tablets, the job sheet
and the delivery board. It changes no dates and no run order ([sales.md](sales.md#rush)).

Why: the audit of 2026-12-29 (O-8): the floor could not tell which jobs came first.

## A kit's job sheet lists its components

**The old system** prints a kit's docket like any box's, without what goes into it.

**RL One** lists the kit's components on it (per kit, needed, and the job, PO or stock they come
from), and a component's sheet says which kit job it is for. Several job sheets print grouped by
docket type, or one type at a time, since each type goes on its own coloured card. An order's
**Print all job sheets** prints them in the order's line order instead, in one click, as sales asked
(Trello, December 2026): they go out as one bundle for the order.

Why: the audit of 2026-12-29 (O-4, O-6): the assembly crew wrote the parts on by hand.
`apps/web/src/components/production/pdf/job-sheet-pdf.tsx`.

## An order can be repeated, and a line can ship elsewhere

**The old system** repeats one item at a time from its order history, and an order has one delivery
address for all its lines.

**RL One** also has **Repeat order**: a new order with the ticked lines of an earlier one, at today's
prices, with quantities and dates to set. The old price is never copied, since increases may have
come since. And an order line can have a ship-to of its own; it ships on a BOL of its own, one BOL
per address.

Why: the owner asked for both (2026-12-29). Customers reorder the same set of boxes, and send one PO
for goods going to several depots, which took one order per depot. See [sales.md](sales.md) ("A
ship-to per line", "Repeating an order"). Migration
`20270211014223_line_ship_to_and_customs.sql`.

## Shipments out of Canada print a commercial invoice for customs

**The old system** has nothing for the border: no mark on an order going to the US, and customs
paperwork is typed by hand.

**RL One** marks orders and BOLs that ship outside Canada and prints a commercial invoice after the
BOL, from the HS code and country of origin kept on each item and what the customer is billed for the goods, a line's surcharge
and discount included. It is modest on
purpose: no customs broker, no certificate of origin and no electronic filing. A blank is left for
what nobody has set, rather than stopping the shipment.

Why: the owner asked for it (2026-12-29). See [transport.md](transport.md) ("Cross-border").

## A job can be split, and jobs merged

**The old system** makes an order line on one works order for its whole quantity, and has no way to
split a works order or join two.

**RL One** splits a job nobody has started (**More → Split job**, `splitWorksOrder`): part of the
quantity goes onto a new job with the same steps and notes and a due date of its own, for the same
order line, or for stock when the job is for stock. **Merge jobs** (`mergeWorksOrders`) puts such
jobs back into one, due on the earliest of their dates, and cancels the others. How they behave:

- An order line keeps one job of its own, the first (`works_orders.sales_order_line_id` stays
  unique). A job split off points at it (`split_from_wo_no`), and what it makes is held for the
  line under the first job's number, so shipping finds all the boxes. Merging a line's jobs always
  keeps the first.
- Jobs of one order line merge, and jobs for stock of one item version. Jobs for different order
  lines do not, though they make the same item: each line's boxes, costs and paperwork follow its
  own job.
- Both are refused once a job has production, board, stock, rack trim or a running timer on it,
  while its board or outside work is on order or its board is with someone to decide, and for a
  kit's, a kit component's or a sample's job. Board already in stays with the first job; allocate
  the new job its share.
- A sheet already printed is void, and the job says so until it is printed again.
- While a line's job is split, changing the line's quantity leaves the jobs alone, and its item
  can't be swapped. A new due date moves the jobs due on the old one. Cancelling the line cancels
  its split jobs, or completes the ones that have started.
- The line's margin is on its first job, with the costs of every job that made it ("Job margin and
  gross profit by job").

Why: part of an order is often wanted early, or runs on another day or machine, and the owner
approved it (audit gap M-18, 2026-12-29). Migration `20270210140000_split_and_merge_jobs.sql`;
`JobSplits`.

## Pallet weights are in pounds

**The old system** keeps a pallet type's weight in kilograms (`PCKm030`), next to shipping weights in
pounds.

**RL One** shows and takes them in pounds: Setup > Code tables > Pallet types, and Empty pallets.
They are still stored in kilograms (`weightKg`), as they came over, and converted where they are
read and typed (`kgToLb`, `lbToKg`), so no stored weight changed and a bill of lading weighs the
same. The metric roll weights on the sheeter's quote stay in kilograms: they are the mill's.

Why: every other weight in RL One is in pounds, and a weight typed in the wrong unit puts a load out
by half (audit gap M-18, approved 2026-12-29).

## A small run is priced at the supplier's own small-order price

**rl-erp** priced the board of any run under 5,000 sq ft at the 5 MSF price plus 20%, whatever the
supplier's list said, and raised a typed $/MSF by the same 20%.

**RL One** uses the supplier's own small-order price and per-order set-up charge when its price book
has one. Only a book with neither falls back to the 5 MSF price plus the percentage on Setup ›
Quoting rates. A typed $/MSF is used as typed. The quote's **Small-run board price** row says which
rule priced it. [quoting.md](quoting.md), "Small runs".

Why: the suppliers' lists already charge more for small orders, so the 20% charged for it twice or
hid the real set-up charge (quoting audit, 2026-12-30). `smallBoardPrice`.

## Breaks by MSF round up

**rl-erp** priced the box types, partitions and roll stock sheets by sq ft as well as by quantity,
and rounded a band's quantity up. RL's written costing process rounds it down.

**RL One** prices every type by quantity or by MSF band, starting from the bands on
Setup › Quoting rates (5, 10, 25, 50 and 100 MSF, after a small-run column), and rounds each band's
quantity up. Decided 2026-12-30 (owner delegated the choice): a band's quantity always reaches the
band its price is for, because an order one piece short is billed by the supplier at the dearer
band. [quoting.md](quoting.md), "Breaks by MSF"; `withMsfBands`, `settings.msfBands`.

## An item with no blank or no pieces says so

**The old system** prints and orders from whatever an item holds. A partition kept there as a name
and one cell's size, with a count of cells for its number out, printed a small square and asked for
far too few sheets; a box with no blank printed 0.0625 × 0.0625.

**RL One** makes no figure up from what is missing. `ITEM_GAPS` (`apps/server/src/specs/itemGaps.ts`,
domain `ItemGap`) lists what an item made here has no record of: its pieces (a partition with no piece
list), its blank, its board, its route. The order line, the item, the job, Board decisions and Board
to order say so, and the job sheet prints "This partition has no pieces on file" or "No blank on file"
where its drawing would be. A partition's sheets are not known until its pieces are on file: 0 are
counted as needed, and the job stays on Board to order until board is ordered for it. The order is
still taken: the item can be completed while the job waits. Kits, bought-in items and hand work are
asked for nothing they don't use.

The pieces are typed on the item page (`partitionEntryDesign`), all cut from one sheet, and save what
a won partition quote saves; pieces cut from sheets of their own are requoted. An approved item with
no route can be given its first one in place.

The job sheet also shows a number out as across × along only when that is known to fit the sheet. An
old item often holds "1 × 30" for 30 on a sheet however they lie: the one split that fits is used, and
with none or several it says "30 from a sheet" and draws no layout (`sheetSplit`). A box with one
flap score is drawn half slotted, open at the top (`slottedGeometry`).

## A die cut quote says its number out, finished size and sheet size

**rl-erp** worked out how many blanks fit the largest custom sheet, or the stock sheet, and priced
that, with no trim round the die. A laminated quote's number out changed only the cutting time.

**RL One** has the estimator say how many the die cuts out, starting at 1, and shows the **finished
size** (the die), the trim and the **sheet size** they add up to. The trim is filled in at 1" (both
sides together, on Quoting rates) and can be typed over. Laminated quotes buy and laminate their
boards at that sheet size. A quote saved before keeps its sheet and its price until it is changed.

Why: the die has a set number out, which is not always the most that fit, and a sheet needs trim
round it (owner, 2026-12-30). [quoting.md](quoting.md), "Finished size and sheet size"; `DieSheet`.

## A supplier's insert charge is added when a quote ticks it

**rl-erp** kept each price book's insert charge (a % with a minimum an order) and added it to nothing.

**RL One** adds it to a quote when **Add the supplier's insert charge** is ticked under Board prices.
It is off by default, and shows as its own row in the costing. Decided 2026-12-30 (owner delegated
the choice): nothing on file says when the suppliers charge it, so whoever prices the quote decides,
rather than RL One guessing a rule. Accounts or purchasing can say if it should be automatic, and
for which orders. [quoting.md](quoting.md), "Board prices by supplier"; `insertChargeOf`.

## Converting a quote can add a style and set a rate's machine

**The old system** made the quotation on the spec itself, so its style, flute and route were
picked once. **rl-erp** did not make items.

**RL One** makes the item from the quote. Decided 2026-12-30 (owner delegated the choice):

- A style RL One has only in another flute is added in the quote's flute, copied from the nearest
  one, rather than left blank or put on the wrong flute. The estimator already chose it.
- A machine picked for a step while converting is kept on its quoting rate when the rate names
  none. It never replaces one somebody set.
- Steps an earlier conversion left off can be added to an approved item's route in place, with no
  new version, and to its jobs nobody has started. The quote had them all along, and the customer
  sees no change. Any other change to an approved route still takes a new version.

Why: staff converting a quote were asked for a style it already had, and its gluing never
reached planning. [quoting.md](quoting.md), "The quote's style on its item", "Machines for quoted
steps", "Steps left off the route".

## Pads are quoted from a roll on the Pads type

**rl-erp** priced a chipboard pad on the partition sheet, always die cut, or as a sheet on the
sheeter's, with a flat waste percentage whatever the size.

**RL One** has **Roll stock** on a Pads quote, sheeted or die cut. It picks the roll width that
wastes least and charges the pad for the trim across it. The two older ways still work, and quotes
saved on them keep their prices.

Why: staff look for a pad under Pads, and a flat percentage misses how much a size wastes (owner,
2026-12-30). [quoting.md](quoting.md), "Pads from a roll"; `calcRollPad`.

## A quote can be priced by the hour

**The old system** and **rl-erp** price by a margin on cost.

**RL One** also shows what each break earns an hour over board and bought-in cost, and can price a
quote to a target $ an hour instead of a margin. The margin then follows, and the approval rules
still read it.

Why: RL prices die cut work to an hourly rate as well as to a margin (quoting audit, 2026-12-30). [quoting.md](quoting.md), "Price an hour"; `withHourlyRate`.

## Quotes read machine rates from Setup › Machines

**The old system** keeps one table of machines and their labour and overhead rates (`WIPm002`).
**rl-erp** kept each quote type's own.

**RL One** had both, so the same machine could cost one thing on a quote and another on the job.
Setup › Machines is now the one table. A quoting-rates row that names a machine takes its $ an
hour, crew, wages, set-up and run speed from there, and shows them greyed with a note. Decided
2026-12-30 (owner delegated the choice):

- a machine counts only once it has an hourly rate, so nothing reprices until somebody enters one;
- a set-up or run speed left at 0 there keeps the row's own;
- a machine picked for a step while converting goes on its row, so later quotes take that machine's
  figures too;
- a row with no machine keeps its own figures, and glue, ink, dies, double-wall speeds and prices
  per piece stay on Quoting rates;
- a figure typed on a quote still wins.

[quoting.md](quoting.md), "Machine rates"; `packages/domain/src/quoting/machine-rates.ts`.

## Freight is proposed from a zone rate card

**The old system** prices a delivery by one price for a delivery code, zone or post code. **rl-erp**
took a truck's cost typed on the quote.

**RL One** keeps a rate card on Setup › Freight. Each zone has rates per pallet or per trip, by the
number of pallets and for standard, heavy and rush deliveries, with a minimum and a fuel %. An
address is in the zone of its post code, else the zone its city is listed in, else the zone on the
address or account. Decided 2026-12-30 (owner delegated the choice):

- a quote of any type gets a delivered price from the zone picked on it, and its unit price never
  changes;
- an order gets a freight charge when somebody clicks **Work out freight** and adds it;
- freight typed on a quote, order or shipment is used in place of the card's;
- a quote keeps the rates it was given, and says when the card has newer ones;
- a service with no rate is not offered, rather than priced at another service's.

The card can also work out freight on shipments, as one more method beside the old system's. That
stays off with the others. An order that already bills freight as a charge gets no freight from any
method, so it is not billed twice. [transport.md](transport.md), "The zone rate card";
`FreightRates.ts`.

## A quote with two prices can be sold at either

**rl-erp** quoted a partition assembled or unassembled.

**RL One** can show both on one quote. The customer's copy gives both, or one of them, and
converting asks which price the customer took. Decided 2026-12-30 (owner delegated the choice): it
starts on the price the copy gave, and on the quote's own when the copy gave both.
[quoting.md](quoting.md), "A partition's options"; `otherWayRun`.

## An old item is rebuilt from a quote of it

**The old system** kept the quotation on the spec, so an item was corrected field by field.

**RL One** can quote an old item again from what it has and apply that quote to the same item
(**Rebuild from quote**), so its docket is as full as a newly quoted item's. The number, orders,
history and files stay. Asked for by the general manager, 2026-12-30. Decided with it:

- it is always a new version, even when the old one was never ordered;
- the item's prices stay unless the quote's are picked, so kept prices need no approval;
- nothing is moved by itself: the person says whether stock goes to the new version, and jobs are
  switched one by one;
- it is done one item at a time, because old items leave out things only a person can fill in.

[quoting.md](quoting.md), "Rebuild an item from a quote"; `ItemRebuilds.ts`.

## A closed month's figures never change

**The old system** closes a period for good (`SOPs010`). It keeps a period on each document, and its
reports go by period or by date.

**RL One** reports sales, tax and stock by date, so a closed period takes nothing more: nothing can be
dated in it, moved out of it, amended or voided there ([finance.md](finance.md), "A closed period stays
as it closed"). Decided 2026-12-31 (the cautious reading; the owner may say otherwise):

- a sales invoice still to issue when its month closes is issued dated today, and its due date follows;
- a supplier's bill or credit keeps the supplier's own date and counts from the first open day;
- making the first calendar closes nothing unless the person picks a later first open period and types
  CLOSE under the list of months;
- an Admin, and nobody else, can open the last closed period again with a reason, and earlier ones by
  repeating it. The old system has no way back, and closing a month early by mistake would otherwise
  leave its sales nowhere to go.

## End-of-month terms count from the end of the month

**The old system** works a due date out from a terms code. **RL One** has no terms codes: terms are free
text on the customer or supplier, and the due date is read from the words. "Net 30 EOM", "Net 10th prox"
and the like count the days from the end of the invoice's month. The form says how it read them, or that
they give no due date. `PaymentTerms.ts`.
