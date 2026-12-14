# Where RL One departs from OrderlineBOX

RL One copies what OrderlineBOX does, not how it does it. OrderlineBOX has run RL Packaging for
years, but some of its design comes from the limits of an old system: fixed-width fields,
magic values, free text where a link belongs, one record overwritten where a history belongs.
This page lists each place RL One does it differently on purpose, and why, so nobody
"fixes" it back to match OrderlineBOX.

Each entry says what OrderlineBOX does, what RL One does, why, and where the change lives.
The last two sections list what we looked at and chose to keep, and what is waiting on a
decision.

When you change RL One away from OrderlineBOX on purpose, add an entry here in the same pull
request.

## Lot prices

**OrderlineBOX** marks a lot price (one sum for the whole quantity) with the magic unit value
99999.

**RL One** stores it as the `LOT` unit with `perValue` 0. Phase 1 read that 0 two ways: a sales
order line valued a lot price as a fixed sum, but the invoice raised by its despatch valued it
as quantity x price, so the invoice could be a thousand times the order.

**Now** one SQL function, `priced_value(quantity, price, unit)`, values every priced line:
sales order lines and order totals, invoice lines, and purchase order lines. A lot price is the
line's value whatever the quantity.

Why: a value is a business rule, and a rule written twice drifts. Migration
`20261213000000_priced_value.sql`.

## Account codes

**OrderlineBOX** accepts any character in an account code; one customer's code starts with
`#`.

**RL One** codes are upper-case letters and digits, so they work in URLs, file names and
document references without escaping.

**Now** the import drops a leading mark (`#ZZ100` becomes `ZZ100`) and reports it. If the
shortened code is another account's, the account is not imported and is reported.

Why: one code format everywhere beats escaping rules in every screen and export.

## Number ranges

**OrderlineBOX** tells document types apart by number range (bought-in POs 40xxx, sundry
50xxx, board 70xxx; despatch notes and their invoices 500xxx, manual invoices 700xxx, credit
notes 900xxx). Nothing stops one range growing into the next; the first sign is a duplicate
number.

**RL One** gives each series a ceiling (`number_sequences.max_value`). `next_number` refuses to
go past it with "number sequence X has used its range", and `setNumberSequence` refuses a value
past it. Ceilings: bought-in POs 49999, sundry POs 69999, despatch/invoice 699999, manual
invoices 899999. Credit notes and board POs are open-ended.

Why: a clear error months ahead beats a collision on the day. Raising a ceiling is a
deliberate migration. Migration `20261213000100_number_ranges.sql`.

## Job numbers

**OrderlineBOX** numbers the works order of an order's first line with the order number itself
(300052), and later lines order x 100 + line (30005202). Stock jobs take a number from the
sales order series.

**RL One** numbers every order line's job order x 100 + line, line 1 included (30005201). An
order holds at most 99 lines, which the database enforces. Stock jobs have their own 7-digit
series from 1000000.

Why: with one rule a job number always says which order line it is for, and a job number can
never be mistaken for an order number. Jobs created before the change keep their numbers.
Migration `20261213000100_number_ranges.sql`; `SalesOrderRepo.insertLine`,
`WorksOrderRepo.createStock`.

## Routing holds machine steps only

**OrderlineBOX** brackets every job's routing with two pseudo machines: ISM (issue material)
at the start and BTS (book to stock) at the end. Issuing board books quantity against ISM;
finished stock reaches a pallet by booking quantity against BTS.

**RL One** keeps only real machine operations on a route. Material issued is a
`material_issues` row (as it already was); finished stock received from a job is a
`job_receipts` row made by the `bookToStock` RPC, which puts the stock on pallets allocated to
the job and links each pallet to its receipt (`pallets.source_job_receipt_id`). A job shows
`issuedQty` and `bookedToStockQty` from those records.

Why: pseudo machines leaked into everything that lists machines or operations (schedules,
capacity, "next machine", planning pushes), and every one of those had to remember to skip
them. A receipt is its own kind of record with its own rules (pallets, cost, idempotency).
Existing BTS bookings were converted into receipts, and the ISM/BTS operations, machines and
operation codes removed. Migration `20261213000200_job_receipts.sql`.

## Addresses and tax

**OrderlineBOX** keeps an address as four free lines and a post code, and one tax code per
customer.

**RL One** adds `city`, `region` (province or state, two letters) and `country` (ISO 3166,
default `CA`) to customer, delivery, supplier and supplier order addresses. A delivery address
can carry its own tax code. A despatch invoice and a manual invoice with a delivery address use
that address's tax code, else the customer's; a manual invoice line can still name its own.

Why: Canadian sales tax follows the province the goods are delivered to, which free text cannot
tell, and reports by region need a field to group on. Migration
`20261213000300_structured_addresses.sql`.

## Contact log

**OrderlineBOX** has a "sales diary" on the customer: last contact date, contacted by (free
text), follow-up date, next contact date, outcome, and last quote and last order dates. Each
save overwrites the last, so there is no history, and staff keep the quote and order dates by
hand or not at all.

**RL One** logs each contact as a row in `customer_activities` (date, contact, outcome, notes,
who logged it) through `logCustomerActivity`, which can raise a follow-up CRM task in the same
transaction; `listCustomerActivities` reads the log. Follow-ups are CRM tasks only. The
customer's last contact, last quote and last order dates are worked out from the log, spec
versions and sales orders (`Customer.sales`). "No further contact" and the lapsed reason stay
on the account.

Why: a history answers "when did we last talk to them and what happened", and derived dates
are never stale. Each existing diary entry became one log row. Migration
`20261213000400_customer_activities.sql`.

## People are users

**OrderlineBOX** names people in free text: who a CRM task is assigned to, who made a contact,
and nothing at all for who created a document.

**RL One** assigns CRM tasks to a member of staff by work email (default: whoever raises the
task), and stamps `created_by` (the signed-in user) on customers, suppliers, specs and spec
versions, customer price changes, CRM tasks, contact log entries, sales orders and lines,
works orders, bookings, material issues, job receipts, purchase orders, goods receipts, stock
movements, despatch notes and invoices.

Why: "my CRM tasks" and "my unapproved specs" need a person to filter on, and an audit of who
did what needs a person, not initials. Old free-text assignees that were not staff emails were
moved into the task's notes. Migrations `20261213000400_customer_activities.sql` and
`20261213000600_created_by.sql`.

## Invoices are issued, not printed

**OrderlineBOX** moves an invoice from "awaiting print" to "printed" to "posted" (to Sage).

**RL One** calls the states pending, issued and posted, and the RPC `issueInvoices` (was
`markInvoicesPrinted`); `issuedAt` replaces `printedAt`. A pending invoice can be voided (manual
invoices) or its despatch cancelled; an issued one can only be credited.

Why: what matters is that the customer has the invoice, whether it went by post, email or a
portal. Printing is one way to issue it. Migration `20261213000500_invoice_issue.sql`.

## Account codes can change

**OrderlineBOX** has no way to rename a customer or supplier code once records use it; a
mistyped code stays.

**RL One** renames an account with `renameCustomer` and `renameSupplier`. Every foreign key to
an account code cascades on update, so specs, orders, invoices and everything else follow.

Why: codes are keyed by people and people make mistakes; customers merge and rebrand.
Migration `20261213000700_rename_account_codes.sql`.

## Spec versions are frozen

**OrderlineBOX** lets staff save over a spec version that a customer approved or that orders
were made to, so an old order can point at a design it was never made to.

**RL One** allows design, price, route and charge edits only on the latest version while it is
pending or unapproved and has never been ordered. An approved version with no orders can go
back to unapproved to be reworked; an ordered one cannot go back to pending or unapproved. To
change it, raise a new version (`raiseSpecVersion`).

Why: a version is what the customer signed off and what the factory made; editing it rewrites
history. `SpecRepo.findEditable` and `SpecRepo.setStatus`.

One exception: a customer price increase (below) changes the quantity-break prices of approved
and live versions in place, as OrderlineBOX's Selling Prices - Global Change does when "Raise
Spec Version" is off. The design is untouched, every old and new price is recorded with the
increase, and the increase can be undone. Raising a version per spec on every yearly increase
would bury the real design changes. `PriceIncreaseRepo`.

## Quotes are worksheets

**OrderlineBOX** has no quote record. A quotation is a spec version with approved prices,
printed from Quotations (`PCKp004`); a quote the customer turns down stays behind as a spec.

**RL One** keeps a quote as its own record: the quote type (slotted, pad, die cut, partition,
laminated, kitting, custom, ...), the costing inputs, the priced quantity breaks with any
manual prices, notes, sent/won/lost with a reason, and an approval step. The costing engine
for each type runs in the browser as staff type and again on the server when the quote is
saved. Only a won quote becomes a spec (and, if asked, a sales order) through `convertQuote`.

Why: estimators price many boxes that are never ordered, and the costing that produced a
price must stay readable afterwards. This is how the owner's earlier quoting app, rl-erp,
works. `packages/domain/src/quoting/`, `QuoteRepo`, `ConvertQuote`; design in
[quoting.md](quoting.md).

## Quote numbers

**OrderlineBOX** has no quote number of its own: a quotation is numbered by its spec (200xxx,
the spec series) and version.

**RL One** numbers quotes the way rl-erp does, on the owner's word (rl-erp CONTRACT-10 round
22): the customer's three letters + one sequence shared by every customer, CPP0001, then
AWP0002, then CPP0003. The letters are the customer's quote code (XXX while a quote has no
customer); a draft's letters follow its customer and a sent, won or lost quote keeps them. A
converted quote's spec still takes the next spec number and names the quote in its alternative
reference.

Why: a quote is its own record, not a spec ("Quotes are worksheets"), and estimators and
customers tell quotes apart by customer at a glance. `customers.quote_code`,
`quotes.quote_code`/`reference`, migration `20261217000000_quote_codes.sql`, `QuoteCodes`;
design in [quoting.md](quoting.md) ("Quote numbers").

## Board prices are supplier price books

**OrderlineBOX** holds one price record per supplier and material (grade and flute), each with
ten square-foot quantity breaks priced per MSF. Adjust Material Prices (`PCKm011`) edits them
one supplier at a time and keeps no history.

**RL One** costs quotes from one price book per supplier list, laid out the way corrugators
publish prices: a grid of grade by quantity tier, plus adders (coatings, colours), surcharges,
size adders and set-up charges, in CAD or USD. Every save keeps the previous book with a
reason, and an old book can be restored. The board grades and supplier prices used for
purchasing (`PCKm001`) are unchanged.

Why: a supplier's list change becomes one book edit instead of hundreds of records, and the
history shows what a quote was costed against. `quoting/board.ts`, `PriceBookRepo`.

## Price increases can be undone

**OrderlineBOX**'s global price changes (`PCKs005`, `PCKm004`) either print what would change
or update and print; an update cannot be reversed.

**RL One** saves an increase as a draft, shows its impact (customers, specs, old and new
prices) before it is applied, records every price it changes, and can undo an applied
increase if nothing has changed the prices since. A supplier increase raises a price book; a
customer increase raises the chosen customers' spec break prices and price bands, with a
reason in the price history.

Why: a yearly increase touches hundreds of prices, and a wrong percentage has to be put right
without rekeying them. `PriceIncreaseRepo`.

## Job sheets come in five dockets, in inches and millimetres

**OrderlineBOX** prints one job sheet layout for every job (`PCKt001ej` Print). Its spec keeps
scores as free text (`firstwayscores`, `secondwayscores`). The floor also keeps Excel docket
workbooks for jobs the OrderlineBOX sheet does not fit.

**RL One** prints one of five dockets: box, laminated, labour, pad / die cut and partition.
`getJobSheet` suggests one from the spec and route (partition or laminating in the
descriptions, hand work only, die cut or no depth, else box) and the print page can switch it.
Every size prints in decimal inches, to four places (18.3125″, not 18 5/16″), with
millimetres beside it (1 in = 25.4 mm, to 1 mm); the spec screens show decimal inches too. Scores are
stored as parts in sixteenths (`mill_scores_16ths`, `cross_scores_16ths`) so they can print in
both units; a quote converted to a spec carries its corrugator scores and slotter panels.
Printing records the print on jobs not printed before; a reprint keeps the first date.

A die-cut job says so in the docket's title ("Die cut docket", or "Die cut · Box docket" on
another layout), and a die-cut or printed job carries a bold band under the heading: DIE CUT
with the die and where it is kept, PRINTED with the plate, where it is kept and the inks, and
the instruction to take the print from the CAD and check the docket's scores against it. The
drawing of a printed box or tray has PRINTED stamped across its long side, and its flat
blank has PRINTED across it under the scores. Before printing, the print page can replace the
drawing of the finished box or tray with SEE CAD, for jobs where the CAD is the drawing to
work from.

A job sheet is always one letter page. It is laid out at the printed width, and one too long
for the page (long notes, a long route) prints scaled down just enough to fit. It prints in
solid black with static (not variable) fonts, so a laser printer draws crisp text rather than
dithered grey and rasterised glyphs.

Each docket carries a to-scale drawing made from the spec: a box its finished shape and its
slotted blank (glue flap, panels, flaps, slots and scores; drawn turned half a turn so the glue
flap is on the right, with the docket's scores listed in the order they are drawn), a die-cut tray its shape and its
floor-and-walls blank, a pad its piece, a partition its strip with the slots cut halfway down,
a laminated box two pages (below), and a labour
job the finished product; jobs several out show how the blanks sit on the board sheet. The
flat drawings are hatched along the flutes, marked "Flute direction": flutes run along the
deckle, and the blank's width (flap, depth, flap) lies along the deckle, so a box's flutes
run up its sides. The sheet prints only what the floor works from: no
addresses, set-up times, run speeds or estimated hours (those stay on the job screen), the
route has write-ins for good quantity and initials, packing has a blank box for pallet counts, and the notes box appears only when the
job has notes. A description that says divider pad is a pad, not a partition.

Why: the Jumbo works in metric, and one layout forced the laminated, labour and partition jobs
back onto the workbooks. Free-text scores cannot be converted. Operators read a drawing faster
than a list of sizes, and a sheet crowded with planning figures and empty boxes hid what they
need. Migration `20261216002000_spec_scores.sql`; `JobSheetRepo`, `job-sheet-document.tsx`,
`docket-drawings.tsx`.

## Laminated boxes: an inner sleeve cut to the outer's scores

**OrderlineBOX** has no laminated product: a spec has one board and one set of scores, and the
floor keeps laminated jobs on an Excel docket workbook. rl-erp's laminated quote priced an
inner box made to the box inside size with the outer fitted over it, a caliper bigger.

**RL One** makes a laminated box from an outer box and an inner sleeve glued flat to the back
of the outer's body and folded with it. The spec says only that it has a sleeve
(`inner_sleeve`), which board the sleeve is cut from (a supplier material ordered for the job,
or a stock sheet), and which route steps make it (`piece` on the route and the job's
operations). The sleeve has no size of its own: it is always the outer's blank length with
the outer's cross scores, part for part, and as tall as the outer's depth score
(`innerSleeveOf`). The docket prints two pages, each one page: the outer with the sleeve
hatched on the back of its body, then the sleeve flat with its board and the steps that make
it. A spec whose scores do not add up to its blank length gets no sleeve drawing and a warning
instead. The laminated quote prices both pieces at the same size, the inner always a sleeve
with the outer's glue tab, and a won quote's spec keeps only the outer's scores (placed on the
running total, so they add up to the blank) and orders the sleeve's sheets at the outer's
depth score by blank length. The spec page has a Lamination panel to turn the sleeve on, pick
its board and mark its steps.

Why: the sleeve is scored where the box is so the laminated blank still folds as a box; any
size kept apart from the outer's, or worked out with an allowance, can drift from it, and a
sleeve 1/8" off does not line up. Migration `20261217000400_laminated_inner_sleeve.sql`;
`Lamination.ts`, `lamination.ts` (quote), `laminate-inner.ts`, `spec-lamination.tsx`.

## Invoices print each tax on its own line

**OrderlineBOX** prints one VAT figure on an invoice.

**RL One** prints goods and tax by tax code, and splits a combined code into its components:
a tax code's attributes can list `components` (name, rate and registration number, e.g. GST 5%
and PST 7%) whose rates add up to its rate, and each prints with its own amount and
registration number. Printing changes nothing: a pending invoice prints marked as a draft and
stays pending until accounting issues it.

Why: in British Columbia GST and PST are separate taxes, and a customer claiming input tax
credits needs the GST amount and RL Packaging's GST number on the invoice.

## Acknowledgements are marked sent, not printed

**OrderlineBOX** prints an order acknowledgement from the sales order ("Prt Ackn") or in a batch
(`PCKp033`) and ticks the order line's "Prt Ackn" flag when it prints.

**RL One** shows the acknowledgement for one order (`/orders/<no>/acknowledgement`) to print or
copy into an email, and records when it was **sent** and by whom (`markOrderAcknowledgementSent`,
`sales_orders.ack_sent_at` and `ack_sent_by`). Printing records nothing. With no customer PO it
asks the customer for one. It follows rl-erp's acknowledgement (CONTRACT-10 round 22): bill-to
and ship-to, our quote, terms F.O.B. our plant, the one-time charges billed on the first
invoice, the total with taxes extra, and the over/under % (quoting settings, `overUnderPct`).

Why: as with invoices, what matters is that the customer has it, however it went. Migration
`20261217000100_order_acknowledgement.sql`.

## Quote charges are billed on the order

**OrderlineBOX** spreads a spec's LOT charges (steel die, print plates) into its cost per
1000; billing them takes a separate extra charge on the order (`PCKt014x`), entered by hand.

**RL One** does both when a quote is converted with an order: the quote's one-time charges
(plates, dies, tooling, freight billed separately) become the spec's LOT charges and the
order's non-recurring charges, so the order's first invoice bills them once. Orders raised later
from the spec, and repeat orders, get none. Converting without an order puts them on the spec
only.

Why: the owner asked for plates and dies to be invoiced from the quote (rl-erp CONTRACT-10
round 22), and keying them in again was how they got missed. `ConvertQuote.ts`.

## Planning board

**OrderlineBOX** plans every operation the moment a job is created: the first machine
operation on the order's due date, each later one on its machine's next working day. Planners
then drag jobs on the Works Order Plan board (`PCKt020`), whose Update re-saves the day and
run order of every job in the factory at once. It records a crew size per machine but not who
runs it.

**RL One** creates jobs **unplanned**. They wait in the planning board's drawer, earliest due
first, until a planner drags them onto a machine and day. Each drop saves that one operation:
its day, its place in the day's run order on that planning resource (JSP with JMP and JLP),
and, when it lands on another machine for the same operation (ROT to PFB), its machine and
that machine's speeds. Later operations of the job are pushed back as `planOperation` does. A
card dragged back to the drawer is unplanned. Each machine also has a **crew for the week**:
operators (the `operator` codes) chosen per Monday-to-Sunday week, compared with the
machine's crew size, and copied from the week before.

Why: the due date is not a plan. Planners pull most jobs off the date OrderlineBOX sets
([02-production-planning.md](functional/02-production-planning.md) 3.2), so a date set
automatically only hides which jobs nobody has planned yet. Saving one job at a time means two planners never overwrite each other's board, and the
crew roster is what the floor plans the week around (it was kept in a separate planner app
before). Jobs imported from OrderlineBOX keep their planned dates. Migration
`20261217000200_planning_crew.sql`; `JobFactory`, `WorksOrderRepo.move`, `CrewRepo`.

## Slotted blanks: glue tab on the width panel, closing panel short

**OrderlineBOX** lays a regular slotted box out from its style formula (`PCKm003b`), its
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
CAD always matches what the slotter is set to. `blankOf`, `scoreLayout` (quoting geometry).

## Die and plate locations are kept by reference

**OrderlineBOX** keeps a location (10 characters) on each spec's origination record
(`PCKt001o`), one per tool type, beside its status, suppliers and charge.

**RL One** keeps where each cutting die and print plate is kept in `tool_locations`, keyed by
the die or plate reference on the spec. Every spec and version using a die shows its place,
it can be set or moved on any spec status from the spec's Tooling panel (`setToolLocation`),
and the job sheet prints it in the DIE CUT and PRINTED bands. The rest of the origination
record is left for later with the forme and stereo lists (`PCKe021`, `PCKe022`).

Why: the floor asked for the die and plate location on the docket so tooling can be found
before a run, and a die shared by several specs is in one place. Moving a die is not a design
change, so it must not need a new spec version. Migration `20261217000300_tool_locations.sql`;
`SpecRepo.setToolLocation`, `spec-tooling.tsx`, `job-sheet-document.tsx`.

## Looked at and kept

- **Despatch note number = invoice number.** One number for both is unusual, but accounting
  and customers know it and it makes a despatch and its invoice easy to match. Changing it is
  an accounting decision, not a design fix.
- **Field lengths.** OrderlineBOX caps many fields (names, references, address lines) because
  its documents print them in fixed boxes. RL One does not copy those caps; it will set limits
  from its own document layouts when they are designed.

## Waiting on a decision

- **Credit status codes.** RL One keeps OrderlineBOX's keyed credit statuses (clear, refer,
  on stop). Working credit out from the balance and limit needs customer balances from
  accounting (left for later in [api-phase-1.md](api-phase-1.md)).
- **Two price sources.** A line is priced from the spec's quantity breaks on the first order
  and from the customer's price bands on repeats, as in OrderlineBOX. Whether the bands should
  be the only source is a question for the owner.
- **Planning timestamps.** Operations are planned by day, as in OrderlineBOX. Planning by
  time of day belongs with the scheduler (left for later).
- **Province to tax code.** A delivery address can name its tax code; choosing it from the
  region automatically needs the owner's tax table.
