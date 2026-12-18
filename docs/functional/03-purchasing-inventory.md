# 03. Purchasing and inventory

Functional record of the old system's buy side and stock: what each screen does, the rules behind
it, and what a replacement has to build. Written 2026-12-11 for the RL Packaging rebuild.

**Sources.** The old-system connector repository (`AGENTS.md`, `docs/COVERAGE.md`, module
docstrings in `writes/{suppliers,purchase_orders,board_orders,stock_orders,stock}.py`,
`screens/*.py`, `reports/definitions.py`, `reference/tables.py`, `subscreens.py` and the
crawled `screen_snapshot.json` on `origin/main`). Also read-only opens of the screens on
2026-12-11 (GET with no action; nothing pressed). Field inventories for 34 screens are in
`docs/screens/<PROGRAM>.md`.

**How sure each statement is.** Unmarked statements were verified live by the connector
project, usually on test supplier/customer `ZZTEST`. **[inferred]** means we worked it out from
field names, labels or prompts and never ran it. **[unknown]** means nobody has seen it.

---

## 1. Domain overview

RL Packaging converts corrugated board into boxes. The buy side has four streams:

| Stream | What is bought | Entry screen | PO number range | Goes into stock? |
| --- | --- | --- | --- | --- |
| **Job board** | Sheets cut to one job's blank, ordered with the sales order | Create Order (`PCKt001eb`) board section | 70xxx | Yes, as board pallets for the job |
| **Stock board** | Standard sheet sizes ("stock board") kept for many jobs | Board Stock Orders `PCKt005`/`PCKt005a` | 70xxx | Yes, as board pallets (shared stock) |
| **Sundries / outwork** | Ink, glue, pallets, services, outwork. Not stocked | Sundry Purchase Orders `POPt001`/`POPt001b` | 50xxx | No ("PART NOT STOCKED") |
| **Bought-in products** | Finished boxes or items resold under a spec (type "Bought In") | Stocked Products POs `PCKt016`/`PCKt016a` (for stock); Back to Back `PCKt018`, or the spec's bought-in Create Order `PCKt001ebp` (for one customer order) | 40xxx | Stocked POs: yes. Back-to-back: received like any PO; the effect on the sales line is unknown |

Every PO also has a **category** (`ordrange`): `1 - RAW MATERIAL` (board), `2 - OUT WORK`,
`3 - BOUGHT IN PARTS`, `4 - SUNDRIES`.

**Goods-in** (`PCKt006`/`PCKt006a`) records a receipt against PO lines. Each receipt gets a
GRN number. Stocked lines become **pallets** in stock: each pallet has a quantity, a pallet type,
a location, a reference, an order number and a unit cost. Non-stocked lines just record the
quantity.

**Stock** is held per part, on pallets:

- finished parts: spec + version, e.g. `200257.001`, including bought-in specs;
- board: grade + sheet size, e.g. `ECT 32 B W-0768x1280`.

Stock goes up through goods-in, production bookings to Book To Stock (another domain) and
adjustments. It goes down through despatch ("SOP Issue"), material issue to jobs
(`PCKt011`), adjustments and transfers. Every movement writes the **stock audit** (`STKw002`).

**Valuation**: reports value finished stock at selling price, board cost or total cost, and
material stock at its pallet cost, as at a date. Material WIP valuation values board issued to
open jobs.

**Matching supplier invoices** (Allocate PO Invoice `PCKt017`) and posting them to Sage
(`SAGEpops001`) stay with accounting by owner decision (2026-12-09). Stocktakes also stay manual.
Both are documented here so the rebuild can replace them.

**Live state (Dec 2026).** Multi-location and multi-warehouse stock are off: everything is in
location `WHSE`, which has no location record, and two warehouses are on file but unused. FSC is
off. PO progress chasing is "not in use". The transport module is off. Label ids are not used.
No reason codes are set up. RL went live in Nov 2026, so history is short.

---

## 2. Functions and screens

Complexity is the effort to rebuild the function in a new app:

- **S**: a CRUD form or simple list.
- **M**: workflow or calculations.
- **L**: several entities, state machines or integrations.
- **XL**: cross-domain and high risk.

### 2.1 Supplier accounts: `POPm004` Supplier Details, `POPm008`/`POPm008a` Contacts, `PCKt016x` Order Addresses

**What it does.** Maintains the supplier master record, its contacts and its numbered "order
addresses" (alternative delivery addresses for POs).

**Key fields.**

- **Supplier.** Ledger (`suppledger`, RL has one purchase ledger, "1"), code (≤10 alphanumeric,
  upper case), name (35), address lines 1-6 (35 each; the connector uses 4), post code (8),
  phone (12), fax, email (50), PO fax (`pofax`).
- **Buyer and terms.** Buyer code (`buyercode`, 2 characters, checked with `ValidateBuyer`),
  home/import (`homeimp` H/I; import suppliers have a currency `currcode` and a country),
  purchase tax code `vat` (1=5%, 2=7%, 3=13%, 4/5=0%), outwork contractor (`outcont`),
  default nominal `defnom` (read-only), main contact (read-only, taken from the contacts list).
- **Hidden or unused.** FSC compliant/certificate, EDI email/format, "Export Outwork Company",
  Merlin code. These are blank on all 164 suppliers.
- **Contact.** Keyed by ledger + code + surname + forename: salutation, forename, surname, job
  title, phone, mobile, fax, email, contact code (6), notes (200).
- **Order address.** `orderseq` number, name, address lines 1-4, post code, phone. Listed by the
  `SERordadd` lookup. A PO picks one with `seqno`. 0 means the supplier's own address.

**Rules and traps.**

- An unknown code answers "SUPPLIER NOT ON FILE" but the form **keeps the previous supplier's
  values**, so a careless save copies them onto a new code.
- `New` switches to create mode. An existing code answers "SUPPLIER ALREADY EXISTS - AMEND".
- A contact's key is its name, so renaming a contact really means adding a new one.

**Coverage today.** Built: `/suppliers`, `get_supplier`, `create_supplier`,
`update_supplier`, add/update contact, `set_supplier_order_address`. Delete is never used.
Supplier search is the `PCKSERsupplier` popup. Export Supplier Contacts (`PCKs023`) is a CSV
report.

**To rebuild.**

- Tables: Supplier, SupplierContact, SupplierAddress (sequence number).
- Validation of buyer, currency and tax codes.
- Never carry form state between records. **S.**

### 2.2 Board material catalogue and prices: `PCKm001` Material Prices, `PCKm011` Adjust Material Prices, `PCKs005`/`PCKs021` global changes, `PCKm009`/`PCKm010` import costs

**What it does.** Defines which board grades can be bought from which supplier, at what price.
Costing uses this for every quote.

**Key fields.**

- **`PCKm001`, per supplier + material.**
  - Identity and grade: material grade (e.g. `ECT 32 B`), description, flute, board type
    (Single, Double, Triple wall, Other), grams per m² (`gramspersm`), supplier ref.
  - Commercial: currency, transport cost, "Contract Prices", "Portal Selectable?",
    `boardmaker`.
  - FSC: category and compliance (FSC is off).
  - **Ten quantity-break prices** (`qtyfrom1..10`, `qtyto1..10`, `price1..10`). The breaks are
    in square feet and the price is per 1000 ft² (MSF). This was seen in the Material Prices
    report (`PCKp001`), whose columns are named like `1000_to_4999` plus `lbs_1000ft`.
  - `PriceBy` toggles price-by-quantity.
- **`PCKm001a`, board make-up.** Liners 1-4, mediums 1-3 and flutes 1-3, each with m²
  weights, picked from the `PCKSERboardcomps` lookup.
- **`PCKm011`, per supplier.** A bulk editor: GSM, minimum deckle and chop, maximum number of
  scores, minimum gap between scores, supplier ref and price1..10, saved behind "Update Prices -
  Are You Sure?".
- **`PCKs005`/`PCKs021`.** Global percentage changes to material and costing prices.
- **`PCKm010`.** Pallet transport costs (standard and EURO pallet, with currency) and material
  transport cost per 1000 m² by wall type and flute.
- **`PCKm009`.** Material transport costs per flute grade. Nothing on it can be read.

**Rules.**

- A quote needs material + supplier. If a material has several suppliers, someone must choose
  one.
- A zero board price for a quantity under-prices the quote.
- Editing prices changes the costing of every new quote.

**Coverage today.** Read only (`/materials`, report `material-prices`). Editing is excluded:
master data stays read-only.

**To rebuild.**

- Tables: Material (grade, flute, wall type, weights, make-up) and SupplierMaterialPrice (10
  breaks by ft², per MSF, currency, validity).
- Bulk price change with an audit of old and new prices.
- Transport cost settings. **M.**

### 2.3 Stock board and board prices: `PCKm007` Maintain Stock Board (menu "Stock Board Prices"), `PCKserstkboard` lookup

**What it does.** Lists the standard sheet sizes RL keeps in stock. Columns: grade, size,
reference, price per sheet, minimum, re-order level, stock, on order.

**Actions.**

| Action | What it does |
| --- | --- |
| `AddBoard` | Adds a new board from material + width/length (inches plus a 1/16" fraction select) + reference |
| `Price` | Changes the price per sheet |
| `Minimum` | Changes the minimum |
| `Reorder` | Changes the re-order level |
| `Ref` | Changes the reference |
| `Delete` | Asks "DELETE Stock Board - Are You Sure?" |
| `Recost` | Asks "This will recalculate the Material Costs of all Specs that use these Stock Boards - CONTINUE?" |
| `Print` | Prints the list |

**[inferred]** The minimum and re-order levels feed board replenishment. No connector screen
shows how they are used.

**Calculation.** A board is a grade plus deckle x chop in inches. The stock code puts the sizes
in sixteenths of an inch (section 3.1).

**Spec link.** When a spec uses a stock board, that board becomes the spec's material with
supplier `STOCK`. The old system then lays the blank out on the sheet and may change the number
out by itself.

**Coverage today.** Read (`/stock-board`: part, grade, deckle, chop, sheet cost, stock).
Maintenance is excluded.

**To rebuild.**

- Table: StockBoard (grade, deckle, chop, price per sheet, minimum, re-order level, reference).
- Recost-all-specs job.
- Replenishment suggestions. **M.**

### 2.4 Purchase order model (common to all PO types)

**Header.**

- PO number. The range depends on the entry screen: 40xxx, 50xxx or 70xxx.
- Supplier ledger + code; order date (today); originator (the login); narrative.
- **Notes**: 6 lines of 47 characters on board and bought-in POs.
- **Category** `ordrange`.
- **Order type** `ordtype` on `POPt001`: "Stocked Parts - Finite", "Stocked Parts - Blanket" or
  "Non-Stocked Parts".
- **Deliver to** (`podeladdress`): `C` company address, `B` blank, `D` the customer's delivery
  address (back-to-back), or an order address `seqno`.
- **Linked sales order / job** (`manorder` "Manual Order" on sundry POs; set automatically for
  job board and back-to-back).
- **Lock flag**: `orderslocked=Y` disables Update. **[inferred]** Printing a PO locks it, because
  `PCKs016` "Unlock Printed PO" exists to clear that.

**Line.**

- Item number; part (board stock code, spec part, or free text for sundries); description.
- Quantity, received quantity (`boarddelqty`), outstanding quantity (`boardoutqty` /
  `balance`).
- Price and price unit (`per`: EA, EAC, MSF, TH, ...); due date; value.
- Sundry lines also have a discount % and expense coding (department, cost centre, nominal).

**Line states** (inferred from screens and verified behaviour):

```
OPEN (received 0)
  --receipt < outstanding--> PART RECEIVED (received > 0, outstanding > 0)
  --receipt covers outstanding, or "complete" ticked on the receipt--> COMPLETE (outstanding 0)
OPEN or PART --Complete button--> COMPLETE (outstanding set to 0; "Item Complete")
COMPLETE --line saved again on PCKt016a--> re-OPENED   (trap: verified 40006/01 back to 46 outstanding)
COMPLETE --receive again--> prompt "ITEM ALREADY COMPLETE - RECEIVE ARE YOU SURE?"
```

The header has no status of its own. A PO is "outstanding" while any line is. Enquiries filter
on this (`whichorders` O, "Outstanding Only?").

**Units.** Units (`STKm003`) have a code, description, type (Quantity, Measure, Weight, Volume,
Pallet, Pcent) and a value ("per"):

- EA/EAC = 1
- HUN = 100
- TH/THO = 1000
- TTH = 10000
- HTH = 100000
- LOT = 99999
- PAL/CAS = 0
- area and weight units FT2, M2, SQM, SM, KGS, LBS, TNE, LTR, MTR

**[inferred]** Line value = quantity / unit value x price for "per N" units.

**Not idempotent.** Every `Update` in create mode raises a new PO number.

### 2.5 Sundry purchase orders: `POPt001` (header), `POPt001b` (non-stocked line), `POPt001l` (line list), `POPt001e` (email)

**Flow.**

1. `New`, then `ValidateSuppCode`.
2. Optional `ValidateOrdseq` (order address).
3. Optional `manorder` (job). Nothing checks it on screen; the connector checks the order
   exists.
4. `ordtype` N, `ordrange`, narrative (`StdNarr` inserts a standard note from `PCKm013`).
5. `Update` gives the PO number.

**Lines.** `POPt001b` with item 0 adds a line; with item n it edits that line.

- Line fields: `itemdesc` (30) plus `itemdesc2`/`itemdesc3` (40), quantity, `stockunit`
  (`ValidateUnit`), `baseprice` (`CalcBase`), discount (`CalcDiscount`), price,
  currency/local price.
- Due date, expense department/cost centre/nominal (`expdept`/`expcc`/`exp1`), narrative,
  receipts button.
- `Complete` and `Delete` ask for confirmation.

**List and output.** `POPt001l` lists the lines of any PO type, including outstanding quantity
and price per sheet for board. Print spools the PO. `POPt001e` emails it. The connector never
uses either.

**Side effects.** None on stock.

**Coverage today.** `create_purchase_order`, `update_purchase_order_line`,
`get_purchase_order`, `receive_purchase_order`.

**To rebuild.**

- PO header/line entities; expense coding.
- PO document (PDF/email to supplier) with a printed lock. **M.**

### 2.6 Stock board orders: `PCKt005` Maintain Stock Board Orders, `PCKt005a` items

**Header.** `New`, supplier, narrative, deliver to (company/blank), `Update` gives the 70xxx
number. `ValidateOrder` reloads the order with its items:

- `boardref`, `boardgrade`, `boardsize` "48.0000 x 80.0000";
- `boardqty`, `boarddelqty` (received), `boardoutqty`;
- `boardsqm` (actually **square feet**), `boardprice` (per 1000 ft²), `boarddate`.

**Item.** Two kinds:

- An existing stock board part (`ValidatePart`, from the `SERstkboard` popup).
- A grade + new sheet size (`ValidateMaterial`, only for grades this supplier supplies,
  otherwise "INVALID MATERIAL ENTERED"). This is not built in the connector.

`stocktype` chooses Stock Board or Job Board, with `specref`/`jobno` for a job.

**Calculation (verified).**

- Sheet area (ft²) = deckle (in) x chop (in) / 144.
- Line value = sheets x ft² per sheet x price per MSF / 1000.
- Example: 12 sheets of 48x80 (26.67 ft²) at 100.00 per MSF = 32.00. Price per sheet = 2.667.

**Traps.**

- `ValidateBoardQty` **resets the price** to the supplier's price on file (0 if there is none),
  so the price must be entered after the quantity.
- A newly created line is saved with **value 0** until it is saved a second time. The connector
  re-saves every new line.
- The line reference is replaced with the stock part's description when saved.
- `Print` (PO for the supplier, which also prompts "Unapproved Proforma - Print?") and `Delete`
  are never used.

**Coverage today.** `create_board_purchase_order`, `update_board_purchase_order_line`
(sheets, not below received; price; due date). New sheet sizes and job links are pending owner
decisions.

**To rebuild.**

- Board PO line with sheets, size, area, MSF price and computed value. The value must be correct
  on the first save.
- Supplier price lookup by quantity break. **M.**

### 2.7 Job board: board PO raised with the sales order (`PCKt001eb` board section), `PCKt001er`/`PCKt001era`

**What it does.** When an order is entered for a manufactured spec, the Create Order screen's
board section suggests:

- the spec's board supplier;
- the sheets needed for the order quantity;
- the supplier's price on file;
- a reference;
- a "Scores?" tick (board ordered pre-scored).

Staff give a required date, and saving the order raises a 70xxx board PO linked to the sales
order. The PO notes popup (`PCKt001en`, 6 x 47) is saved on the PO header.

From the order line, `PCKt001er` lists that board PO's receipts and `PCKt001era` books board in
for it. `PCKt001era` is a receipt form like `PCKt006a`, plus the job's spec (style, size,
closure, customer).

**Rules.**

- The connector blanks the board section by default; staff order board themselves.
  `board_order` only when a person asks.
- A changed quantity resets the price.
- The supplier must supply the spec's grade, otherwise the order is refused with "MATERIAL
  CODE INVALID - CHECK SPEC". End-to-end it is **unverified**, because ZZTEST supplies no grade.
- Adding board to an existing job's order is pending.

**Coverage today.** `create_order` with `board_order`. Reading the board PO is covered by
`get_purchase_order`.

**To rebuild.**

- Board requirement from the spec: blanks per sheet, sheets = ceiling(order qty / number out)
  plus waste allowance **[unknown how the old system adds waste]**.
- One-click PO from the order; link between PO line and job. **L** (with the costing domain).

### 2.8 Stocked-product purchase orders: `PCKt016` header, `PCKt016a` line

**Prerequisites.** The part must be a **bought-in spec** ("Bought In?" ticked, type Receive To
Stock) **with a product record**. The old system only creates the product record with the spec's
first sales order. Without it the screens answer "INVALID PART NUMBER ENTERED" / "PRODUCT DOES
NOT EXIST". If the spec isn't ticked: "NOT A PURCHASED PRODUCT".

**Header.**

- `New`, supplier, optional order address `seqno`, narrative, factory (`selfactory`, multi-
  factory is off).
- `Update` gives a 40xxx number.
- The header also stores a meaningless `salesorder`: the next sales order number at the time.

**Line.**

- `ValidatePart`. A newer spec version prompts "THIS IS NOT LATEST VERSION - USE LATEST
  INSTEAD??".
- `ValidateQty` (`boardqty`) **resets the price** to the supplier's price on file, which is
  0.00 when none exists.
- `ValidatePrice` (`boardprice` per `stockunit`), giving `itemvalue` = qty x price.
- `ValidateUnit`, due date.
- `packsize`. A new line ignores it, so the connector saves the line twice.
- Alternative supplier ref (`altspecref`), supplier part search (`SERpoxreff`), progress
  date/task (hidden, PO progress off).
- `Complete` sets outstanding to 0, but saving a completed line re-opens it.

**Coverage today.** `create_stock_purchase_order`, `update_stock_purchase_order_line`.

**To rebuild.**

- Bought-in product records and supplier price per product.
- PO line with pack size. **M.**

### 2.9 Back-to-back orders: `PCKt018`, `PCKt018a`, `PCKt018b`/`bc`/`bd`; bought-in Create Order `PCKt001ebp`

**What it does.** Sells a bought-in product to a customer and orders it from the supplier in one
go. One `Update` creates a **sales order (300xxx) and a PO (40xxx)**. Each item creates sales
line n and PO line n.

**Header.**

- Customer, delivery address (`delseq`), customer PO.
- Supplier, PO deliver-to (Blank / Company / Customer Delivery Address), order date.

**Item.**

- Spec + version: fills the part and the spec's sell price for the quantity.
- `orderqty`, which is copied to the PO quantity.
- Customer due date, supplier required-by date, supplier price (no price on file: 0.00),
  supplier part ref, unit.
- A zero sell price asks "WARNING Zero Order Price - Are You Sure?".

**Effects.**

- The sales line routing is "BOUGHT IN"; **no works order** and no stock are created.
- The sales line's cost price is the spec's cost, **not** the supplier price.
- The item's Complete/Uncomplete closes the sales line only. The PO line must be completed on
  `PCKt016a`.

**Back-to-back despatches.** `PCKt018b` (list, `Reprint`), `PCKt018bc` (create a despatch:
due date, haulier, narrative), `PCKt018bd` (confirm, with pallets and complete flags).

**`PCKt001ebp`.** The spec's own Create Order for type-P specs does the same thing. Its trap:
"SCHEDULE QTY DOES NOT MATCH ORDER QTY" until the one-slot delivery schedule holds the order
quantity. It also creates the product record on a spec's first order.

**Unknown.** What receiving a back-to-back PO does to the sales line. Whether back-to-back
despatch issues stock or ships direct from the supplier.

**Coverage today.** `create_back_to_back_order` and `create_order` with `supplier_order`.
Amending items and back-to-back despatches are pending owner decisions.

**To rebuild.** A linked SO line and PO line with sell and buy prices, a separate state for each,
and drop-ship versus via-warehouse despatch. **L.**

### 2.10 Goods-in: `PCKt006` Receive Orders, `PCKt006a` receipt form, `PCKt001erap` pallets popup, `PCKt025`/`PCKt029` Receive Orders By Supplier

**`PCKt006`.**

- Shows the header: supplier, order date, originator, sales order (job board), board order
  flag, job exists/status.
- Lists previous receipts: receipt date, GRN number, advice note, product, quantity.
- "ORDER NOT ON FILE" for an unknown PO.

**`PCKt006a`.**

- Header fields: supplier advice note (`adviceno`) and receipt date (today).
- Per line: item, product, description, job no / spec ref / customer (job board), quantity
  ordered, outstanding, receive quantity (`recqty`), complete tick (`compsel`; the browser
  ticks it when the quantity covers the outstanding), due date (printed **DD/MM/YY**, unlike
  everywhere else).
- Per line, the pallet split: up to 4 groups of number of pallets x quantity per pallet
  (`nopallets1..4`, `pallqty1..4`), which must add up to the receive quantity.
- Optional stock location and warehouse (only when multi-location is on), total pallets (only
  when `showtotpallets`).
- `Update` answers "RECEIVED - GRN n". The response still holds the quantities, so it must
  never be posted twice.

**Effects (verified).**

- Stocked lines create one stock pallet per pallet. The pallet's order column holds the PO
  number. Stock goes up and the audit records "Factory Made/Goods Receipt".
  Example: 12 sheets as 2 x 6 gave 400 -> 412.
- Non-stocked lines record the quantity only.
- Completed lines are posted back ticked and get a 0-quantity receipt row under the same GRN.

**Receive by supplier.** `PCKt025` lists a supplier's lines (all or outstanding: order, date,
product, customer, customer ref, due date, order qty, rec qty, "Goods In" link). `PCKt029` lists
lines due in a date range with a quick-receive panel (delivery note no, receipt date, linked
jobs). Both open the same receipt form.

**Coverage today.** `receive_purchase_order`, finished-part and job-board receipts tested on
fixtures. Location and total-pallet variants are refused.

**To rebuild.**

- GRN entity with lines; pallet creation with PO cost.
- Over-receipt handling; mobile-friendly goods-in.
- Idempotent receipt submission. **M.**

### 2.11 Reversing a receipt and supplier returns: `PCKt006` Delete, `PCKt001err` Return, report `PCKp062`

- **Cancel a GRN.** `PCKt006` Delete asks "CANCEL Receipt - Are You Sure?". The connector never
  uses it.
- **Return to supplier.** `PCKt001err`, reached from a receipt.
  - Fields: GRN key, receipt quantity, return quantity (`retqty`), "Retain Stock" tick
    (`retainstock`), reason / returns note (`narrative`).
  - Actions `Return` and `Update`, with the prompt "Return Stock - Are You Sure?".
  - **[inferred]** "Retain Stock" records a return (for a credit) without taking the goods out
    of stock.
- **Report.** Supplier Returns (`PCKp062`) lists returns in a date range, PDF only. Every
  report run found none.

**Coverage today.** Pending owner decision ("reversing GRNs").

**To rebuild.**

- Return document against a GRN line: quantity, reason, take out of stock or not.
- Effect on the outstanding PO quantity **[unknown]**; return note PDF. **M.**

### 2.12 Supplier quote requests: spec `PCKt001dq`/`dqa` (+ kit `PCKt001dk`/`dka`), `PCKp023` Supplier Requests, `PCKp026` Outstanding Supplier Quotes

**What it does.**

- On a spec's pricing, buyers record requests for supplier quotes: supplier, request and reply
  dates, price per quantity break. A kit list holds the items to request with it.
- `PCKp023` prints the request documents for suppliers (a "Proceed"/update flow). Excluded.
- `PCKp026` lists requests in a date range with no reply yet.

**State.** Requested -> replied (price entered). **[inferred]** Requested -> printed -> replied.

**Live.** No spec sampled had any request.

**Coverage today.** Not read. Pending owner question: "should Claude record supplier quote
requests, or do buyers keep them?"

**To rebuild.** An RFQ entity per spec/supplier with price breaks, reply tracking and an
outstanding list. **M.**

### 2.13 PO invoice matching (kept manual): `PCKt017` Allocate PO Invoice (+ `PCKt017d`, `PCKt017s`), `PCKt008a`, `SAGEpops001`, report `PCKp066`

**`PCKt017`.**

- Header: supplier, supplier invoice number (`suppinvno`), internal ref, invoice date and due
  date.
- Lists the supplier's receipts: order no, product, received qty, received value, price, unit,
  invoiced value, nominal, supplier advice no.
- `Check` and `Allocate` match the invoice to receipts. "Clear Receipt From Allocation List?"
  removes one.
- `PCKt017d` adds a **delivery charge** (advice no, charge).
- `PCKt017s` **splits** a receipt (split qty) for part-invoicing.

**Sage.** `SAGEpops001` "Update PO Invoice to Sage" posts every supplier's allocations at once.

**Report.** Unallocated Purchase Receipts (`PCKp066`) lists goods received but not yet matched,
up to a date (the GRNI accrual).

**Coverage today.** Excluded by owner decision 2026-12-09: these stay with accounting.

**To rebuild.**

- Three-way match (PO / GRN / invoice) with charges, splits and tolerance.
- GRNI report; accounting export. **L.**

### 2.14 PO enquiries and admin: `PCKt008` PO Order Book, `PCKe007` P/Orders by Supplier, `PCKe011` PO Progress Chase, `PCKs016` Unlock Printed PO, `PCKs003` Delete Board Orders, `PCKp005`/`PCKp045` print board orders

**`PCKt008` PO Order Book.** A list of every PO line in an order-date range, optionally filtered
by category (`ChangeRange`) or supplier. It doubles as an entry screen.

- Columns: buyer, supplier, job, product, part, spec, customer, description, order date, due
  date, quantity due/received, order value, received value, invoiced value, "Recpt Comp" and
  "Inv Comp" flags.
- Staff enter values on the rows:
  - `Value`: expected value;
  - `InvNo`: supplier invoice number;
  - `OrderAckn`: toggle the supplier acknowledgement ("Change Order Acknowledgment Status?");
  - `Export`.
- `PCKt008a` lists a line's invoices (`Invoice`).
- Filter: unacknowledged only.
- Trap: on sundry lines the Product cell shows another line's board.
- The connector reads it as `/po-order-book`.

**`PCKe007`.** One supplier's PO lines (all or outstanding) with order qty, received qty, price
and unit. `/purchase-orders-by-supplier`.

**`PCKe011`.** Answers "PO PROGRESS TRACKING NOT IN USE". Its detail screen (`PCKe011a`) holds
chase tasks with due dates.

**`PCKs016` Unlock Printed PO.** Takes a PO number (`ValidateOrder`) and shows the header and
items; `Unlock` clears the printed lock. Excluded.

**`PCKs003` Delete Board Orders.** A bulk delete by customer range and order date. Excluded.

**`PCKp005` / `PCKp045`.** Print board POs for suppliers in batch or by selection. `PCKp005`
marks them printed. Excluded.

**To rebuild.**

- PO list with filters, acknowledgement flag and expected value.
- Lock-on-send with an admin unlock; archive in place of bulk delete. **S-M.**

### 2.15 Collection schedule: `PCKe019` (+ Collection Trips `PCKm031`)

**What it does.** The "Purchase Delivery Schedule": PO lines due for collection in a date range.

- Columns: PO due date, PO line, supplier, linked sales order, customer, SO due date, status,
  customer ref, product, quantity, pallets, area, trip, trip date.
- Filters by status: **On Order / Ready / Collected / Late**. Sorts by customer, due date, trip
  or zone. Export.
- `UpdateStatus` ("Update Amended Statuses?") re-posts every row's status.
- In Dec 2026, 35 lines (mostly board) were all On Order.

**Coverage today.** Read `/collection-schedule`. The status write and collection trips are
deferred until the transport module is on.

**To rebuild.** A collection status on PO lines and a collection-trip link. **M** (with
transport).

### 2.16 Board shortages and material requirements: `PCKe009`, report `PCKp015`, production plan board columns

**`PCKe009` "Material Shortages By Job".** For jobs due between two dates: required date, order
item, customer name, spec, description, material (grade + size), grade, required qty, board
stock, board on order, shortage.

**Material Stock List (`PCKp015`).** Board stock, on order, requirements, available. Options:
outstanding or all, stock board only.

**Production plan (`/production-plan`).** Each job's board grade, supplier, board due date,
board stock/issued and board PO.

**[inferred]** Shortage = requirement - (stock + on order), per grade-size, netted per job in
due-date order. The exact netting order is **[unknown]**.

**To rebuild.** An MRP-lite board netting: requirements from open jobs, minus free plus
allocated stock, minus open PO lines, by required date. **L.**

### 2.17 Stock enquiries: `PCKp046` Location Stock, spec stock `PCKt001s`, stock audit `STKw002`

**`PCKp046` Location Stock.**

- Shows part, location, description and physical stock (allocated or not), finished or
  material.
- The screen's column names are swapped against its headings, and the location filter swaps
  columns.
- Material rows include bespoke (job) board.

**`PCKt001s` Spec stock** (the spec's stock icon).

- For the part: stock, on order, requirements, surplus, receipts, usage and last movement.
- The same for the spec's board.
- Requirements by week.
- **`minstock`** (minimum stock), saved to the product record.
- It needs a product record: "CANNOT FIND FINISHED PART RECORD" otherwise.
- Per-location minimums (`PCKt001sm`) only show with multi-location stock.
- Stocktake history: `PCKt001sa`. BOM popup: `PCKt001sb`.

**`STKw002` Stock Audit** (`storepart`).

- Movements newest first: date (DD/MM/YY), time, user, transaction type, detail, physical stock
  after.
- 10 to 1000 per page.
- Type filter: Chronological Summary, Stock Adjustments, Scrapped Material, SOP Issues, D/C
  Advised Usage, Factory Made/Goods Receipts, Miscellaneous Issues/Receipts, Bin Movement
  Issues/Receipts.

**Coverage today.** `/stock`, `get_stock_pallets` (pallets + audit), `get_spec_records`
(stock), `update_spec_notes` (`minimum_stock`).

**To rebuild.** Stock-on-hand views (by part, location, customer) and an immutable movement
ledger with type filters. **M.**

### 2.18 Stock adjustments: `PCKt010` Adjust Pallet Stock

**What it does.**

- Choose a type: `adjtype` F = Finished/Bought In, R = Board.
- Load a part: a spec part or a board code. A board can also be entered as material +
  width/length + 1/16 fraction (`FormatPart`).
- One row per pallet: pallet type (`binno`), location, label id, reference, **order no**
  (works order the pallet is allocated to; 0 = free), hidden pallet key, current qty, new qty.
- `freestock` and stock unit are shown.
- **Add pallets**: number of pallets x quantity, order no, pallet type, location, **"Cost/PO
  Price / Unit"** (`newpalletprice`).
- `Update` saves every row with a 20-character free-text reason and answers "ADJUSTMENT
  COMPLETE".
- `Clear` ("Clear Down Stock - Are You Sure?") zeroes the part. Never used.

**Rules (verified).**

- Quantity 0 empties and removes the pallet.
- `AddPallet` only stages rows and copies the previous row's reference.
- The audit shows "Stock Adjustment" with "Order - <reason>".
- An equal and opposite adjustment restores the quantity and value; the pallet keeps its price.
- No reason codes exist.

**Coverage today.** `adjust_stock`. Board and bought-in parts are shared stock and need explicit
confirmation.

**To rebuild.** Pallet-level adjust and add with reason codes, cost on new pallets, an
approval rule for shared stock, and an audit trail. **M.**

### 2.19 Stock transfers: `PCKt012` Transfer Spec Stock; spec version transfer

**What it does.** Moves **free** pallets (order 0) from one spec part to another.

- Field names are reversed: `topartno` is the *From* part (`ValidateToPartno` lists its
  pallets) and `partno` is the *To* part.
- Optional location and warehouse.
- "Transfer Stock - Are You Sure?", then "TRANSFER COMPLETE".
- The target gets a new free pallet.
- The audit detail says "FROM <part>" / "TO <part>".
- Allocated stock can't be moved.

**Spec version.** Saving a spec as a new version can transfer the old version's stock
(`update_spec` `transfer_stock`, audit "FROM 200332.001").

**Coverage today.** `transfer_spec_stock`.

**To rebuild.** A transfer movement (two ledger rows), free-only rule, and spec-version
roll-over. **S.**

### 2.20 Issue material to a job: `PCKt011` (+ `PCKt011a` Replace Material, `PCKt011b` Utilise WIP Stock)

**Flow.**

1. `ValidateOrder` takes the works order (+ batch, operation).
2. The screen lists the job's materials: long name, stock code, required qty, already issued.
3. For the selected material it lists the stock bins: key, available qty, issue qty, paged with
   `Nextbin`.
4. The quantity field's `IssueWeight` stages the issue and enables Update.
5. `Update` (with an issue date) answers "ISSUE COMPLETE".

**Effects (verified).**

- The pallet goes down. Audit: "Stock Adjustment", -10, "Type - RM ISS , Order - 300164 001".
- The job's ISM operation shows the booked quantity and issued date.

**No undo.** A minus sign is dropped and no return screen exists. An adjustment can put the board
back, but the job keeps the issue.

**`PCKt011a`.** Issues a substitute board from the stock board popup. **`PCKt011b`.** Issues
part-converted WIP stock by cast/PO/label number. Both are pending decisions; RL has no label
ids.

**Coverage today.** `issue_material` (the job's own board, shared stock confirmation).

**To rebuild.**

- An issue movement linked to job operation, bin choice (FIFO by bin), substitution and
  returns.
- Feeds material WIP valuation and conversion efficiency. **M.**

### 2.21 Customer location stock: `PCKt019` Transfer Customer Location Stock; reports `PCKp048`, `PCKp078`

**What it does.** Moves a customer's finished stock between stock locations.

- Filters: customer, sales area range, location range.
- `Display` lists product, description, location, stock and "Transfer To".
- `Update` asks "Transfer - Are You Sure?".

**Status.** It needs multi-location stock, which is off. The location and area lookups are
empty. Mapped, not built.

**Reports.** Customer Location Stock (`PCKp048`, by location and sales area) and Located Stock
(`PCKp078`, by warehouse bin, finished or raw) read the same data.

**To rebuild.** Locations and bins (warehouse > location > bin) and inter-location transfer.
**M** (only if RL turns on multi-location; ask).

### 2.22 Stocktakes (kept manual): `PCKp020`/`PCKp021` sheets, `PCKs007` Enter Stock Take, `PCKs028` Import Stock Take, `PCKp029`/`PCKp030` valuations, `PCKt001sa`

**Workflow** (from screens; never run, owner decision 2026-12-09):

1. Print stocktake sheets: Finished Parts (`PCKp020`) or Material (`PCKp021`). Each sheet gets a
   **sheet number**. **[inferred]** Printing snapshots the "original stock".
2. Count, then enter the counts by sheet (`PCKs007`: `ValidateSheet`; rows product,
   description, customer ref, original stock, current stock, **counted stock**, updated flag),
   or import a file (`PCKs028`: `importfile`, `Import`; columns add counted, adjusted qty,
   imported).
3. Value the stocktake by sheet: `PCKp029` (finished), `PCKp030` (material).
4. Each part's stocktake history is on spec stock (`PCKt001sa`).

**Unknown.**

- How "current stock" movements between the snapshot and the count are reconciled.
- Whether entering a count posts adjustments immediately or at a separate step. The "Updated"
  flag suggests per row.

**To rebuild.**

- Count sessions (freeze snapshot, count lines, variance, approve and post adjustments).
- Mobile counting; CSV import. **L.**

### 2.23 Minimum stock and re-ordering: `PCKt001s` `minstock`, `PCKm007` minimum/re-order, `PCKp042` Minimum Stock List

`PCKp042` lists stocked parts with a minimum and filters to one of:

- all parts with a minimum;
- physical stock below it;
- available stock below it;
- available stock less orders below it.

It was empty in Dec 2026 (no minimums set). Customer Stock Retention (`PCKp043`) lists aged
finished stock booked before a date.

**To rebuild.**

- Min and re-order level per part.
- A re-order suggestion list feeding PO creation (finished and bought-in parts and stock board).
- An aged-stock report. **M.**

### 2.24 Balance list: `PCKt031`

**What it does.**

- Takes a customer, delivery address and "Due By Date".
- Lists order no, spec ref, customer order/reference, due date, required qty and despatch qty
  (editable `dspq`, `ValidateQty`).
- `Balance` asks "Print Balance List For Selected Items?" and prints it.

**[inferred]** A pick or "balance to deliver" list for a customer's outstanding lines, close to
despatch (domain 2). Its only action prints, so the connector excludes it.

**To rebuild.** A printable pick list. **S.**

### 2.25 Stock master data

| Program | What | Fields | Notes |
| --- | --- | --- | --- |
| `STKm003` Units | Units of measure | `stockunit`, `stockdesc`, `unittype` (Quantity/Measure/Weight/Volume/Pallet/Pcent), `unitvalue` | 19 units (section 2.4) |
| `PCKm030` Pallets | Pallet types | `pallet` code, `desc`, `weight` (kg) | Codes 0 Any, 1 Own, 4032, 4046, 4048, 4072, 4840, 4872, 7272, 9999 Custom, CHEP. Adjustments default to type "STD", which is not in this list **[unknown why]** |
| `PCKm021` Stock Locations | Locations | `location`, `desc`, factory | Empty; stock shows `WHSE` |
| `PCKm041` Warehouses | Warehouses | `warehousecode`, `desc`, `defaultwarehouse` | Two on file; multi-warehouse off |
| `PCKm013` Std Order Notes | Standard purchase notes | 4 text blocks | All empty |
| `PCKs014` Lead Times | Sales/purchase lead time | 2 numbers | Both 0 |
| `PCKm010`, `PCKm019` | Pallet/material transport costs, default delivery costs | Settings | Read |

All are read-only through `reference_data`; editing is excluded. **S** each.

### 2.26 Reports in this domain (all read-only, run through `run_report`)

| Key | Program | Content | Format |
| --- | --- | --- | --- |
| finished-stock | PCKp014 | Finished parts: customer, stock, on order, available, requirements, shortage | CSV/PDF |
| material-stock | PCKp015 | Board: stock, on order, requirements, available | CSV/PDF |
| finished-stock-valuation | PCKp016 | Valued at selling price / board cost / total cost, as at date, location range; last movement date | CSV/PDF |
| material-stock-valuation | PCKp017 | Board quantity and value as at date; detailed; all / stock / bespoke | CSV/PDF |
| material-wip-valuation | PCKp022 | Material issued to open jobs | PDF |
| minimum-stock | PCKp042 | Re-order list (above) | CSV/PDF |
| customer-stock-retention | PCKp043 | Aged customer stock | CSV/PDF |
| customer-location-stock | PCKp048 | By location and area | CSV/PDF |
| customer-pick-list | PCKp047 | Pick list of a customer's stock for orders due | PDF |
| customer-stock-status | PCKp052 | Customer stock with open orders | CSV/PDF |
| located-stock | PCKp078 | By warehouse bin | CSV/PDF |
| material-conversion-efficiency | PCKp044 | Board received/issued vs used (waste %), by material or machine | CSV/PDF |
| supplier-performance | PCKp018 | On-time vs late deliveries per supplier, tolerance days | PDF |
| outstanding-purchase-orders | PCKp025 | Open PO lines by order or due date, by category | CSV/PDF |
| outstanding-supplier-quotes | PCKp026 | Unanswered supplier quote requests | PDF |
| purchase-orders-by-supplier | PCKp040 | POs in a date range per supplier (year printed as "20") | CSV/PDF |
| board-receipts-by-grade | PCKp058 | Board received by grade/supplier (FSC split) | CSV/PDF |
| supplier-returns | PCKp062 | Returns to suppliers | PDF |
| unallocated-purchase-receipts | PCKp066 | GRNI | PDF |
| material-prices | PCKp001 | Supplier board prices with breaks | CSV/PDF |
| stock-product-prices | PCKp041 | Stocked product price list | PDF |
| export-supplier-contacts | PCKs023 | Suppliers + contacts | CSV |

The reports mix MM/DD/YY and DD/MM/YY dates, sometimes in the same file. A rebuild should store
ISO dates only. **S-M** each. Most are queries over the model in section 4.

### 2.27 Pallet labels: `PCKp007` (cross-reference)

Prints load tags for a job's pallets, finished goods. Built as `pallet_labels`, which changes
nothing. Covered in the production domain. Goods-in labels for board pallets are **[unknown]**:
label ids are not used here.

---

## 3. Inventory model deep-dive

### 3.1 Part numbering

| Kind | Format | Example | Notes |
| --- | --- | --- | --- |
| Finished (manufactured) | 6-digit spec + "." + 3-digit version | `200257.001` | Stock belongs to the spec's customer |
| Finished (bought-in) | Same as a spec part | `200303.001` | Spec ticked "Bought In"; product record created with its first order |
| Stock board, short (stock key) | Grade cut to 10 characters, "-", deckle x chop in 1/16" as 4 digits each | `ECT 32 B W-0768x1280` = ECT 32 B W, 48" x 80" | Used by adjustments, transfers, audit |
| Stock board, long (display) | Grade "-" deckle.dddd " x" chop.dddd | `ECT 32 B W-48.0000 x80.0000` | Used by `/stock`, PO lines |
| Board grade | Edge-crush grade + flute (+ W, probably white top **[inferred]**) | `ECT 32 B`, `ECT 32 C` | Material catalogue key with supplier |
| Job/bespoke board | Grade + size cut for one job | `ECT 32 C-20.2500 x52.8750` | Appears in material stock; ordered on job board POs |
| Sundry | No part; free-text item | (`NON STOCKED`) | Not stocked |

Conversions: inches x 16 must be a whole number, otherwise the part is refused. Deckle is the
width across the corrugator, chop the length. "Board sizes in 16ths" also appear as a fraction
select (1/16" steps) next to every dimension input.

### 3.2 Pallets (the unit of stock)

All physical stock is held on **pallets** ("bins"). Columns of a pallet:

| Field | Meaning | Known/inferred |
| --- | --- | --- |
| pallet key (`binkey`) | Unique id; used to adjust, transfer or issue | Known |
| pallet type (`binno`) | E.g. STD; pallet table codes | Known (STD vs table mismatch unknown) |
| location (`locn`) | E.g. WHSE | Known |
| label id | Unused at RL (`uselabelids` off) | Known |
| reference (`refno`) | Free text (20); goods-in copies the description, adjustments the last reference | Known |
| order no (`orderno`) | **Works order the pallet is allocated to; 0 = free.** Goods-in puts the **PO number** in this column | Known; how a PO-numbered board pallet counts as free or allocated is **[unknown]** |
| quantity | Boxes or sheets | Known |
| unit cost | "Cost/PO Price / Unit": goods-in at the PO price, new finished pallets at the spec cost | Known for adjustments; goods-in cost **[inferred]** |

**Allocation.**

- A finished pallet booked from a job (Book To Stock) carries that works order. It is the order
  line's stock, and despatch takes it.
- Free stock (order 0) comes from adjustments, transfers, and probably stock runs.
- Transfers only move free pallets.
- Physical stock = all pallets. Free stock = pallets with order 0.
- Reports separate "available" from "physical", and "available less orders". **[inferred]**
  Available = free stock - open order demand without a pallet.

**Shared stock.** Board and bought-in parts have no customer, so any customer's job can use them.
Finished spec parts belong to one customer.

### 3.3 Movements and audit

Every change writes a stock audit row: date, time, user, type, quantity (+/-), detail, physical
stock after.

| Type | Written by | Detail |
| --- | --- | --- |
| Factory Made/Goods Receipt | Goods-in; Book To Stock | PO/GRN, works order |
| Stock Adjustment | `PCKt010`, `PCKt012`, `PCKt011` (!) | "Order - <reason>", "FROM/TO <part>", "Type - RM ISS , Order - <wo> <line>" |
| SOP Issue | Despatch | Despatch/invoice |
| Scrapped Material, D/C Advised Usage, Misc Issue/Receipt, Bin Movement Issue/Receipt | Other MRP paths | **[unknown]** at RL |

Material issues are logged as "Stock Adjustment" with an "RM ISS" detail, not as a type of their
own. A rebuild should give issues their own type.

Production bookings without a Book To Stock operation never touch stock.

### 3.4 Valuation

**Known.**

- Each pallet carries a unit cost.
- Material Stock Valuation values board at pallet quantity x pallet cost (400 @ 3.220 =
  1288.00). A reversed adjustment restores the same value.
- Finished stock valuation has three bases: **selling price**, **board cost** or **total cost**
  (from the spec's costing). It runs as at a date.
- Material WIP valuation values board issued to jobs still open.
- Stock board has a price per sheet (`PCKm007`). `Recost` pushes it into the material cost of
  every spec that uses that board.

**Inferred.**

- Valuation is **actual cost per pallet** (specific identification), not average or standard.
  The pallet keeps its own price through adjustments.
- The "as at date" is rebuilt from the audit trail (needs confirming).
- Finished stock at "total cost" uses the spec's current cost, not the historical one.

**Unknown.**

- Whether pallet cost is updated when the supplier invoice price differs from the PO price
  (invoice matching).
- How issued board leaves WIP value when a job completes (to cost of sales, or into the
  finished pallet's cost?).

### 3.5 Quantities and statuses on a part

stock (physical), free stock, allocated, on order (open PO lines), requirements (open jobs or
orders), available, surplus, shortage, minimum, re-order level, last movement date, receipts,
usage. All are computed from pallets, PO lines and orders. Only minimum and re-order level are
stored settings.

---

## 4. Proposed data model (rebuild)

The names are suggestions. `*` marks a key.

```
Supplier(*id, ledger, code UNIQUE, name, address[1..6], postcode, phone, fax, email, po_email,
         buyer_id, is_import, currency, country, tax_code, is_outworker, default_nominal,
         fsc_cert, fsc_expiry, active)
SupplierContact(*id, supplier_id, forename, surname, salutation, job_title, phone, mobile,
                fax, email, code, notes)                        -- surrogate key, not the name
SupplierAddress(*id, supplier_id, seq, name, address[1..4], postcode, phone)
Buyer(*code, name)

Material(*id, grade, flute, wall_type, description, gsm, weight_per_msf, composition_json)
SupplierMaterial(*id, supplier_id, material_id, supplier_ref, currency, transport_cost,
                 contract, portal_selectable, min_deckle, min_chop, max_scores, min_score_gap)
SupplierMaterialPriceBreak(*id, supplier_material_id, from_sqft, to_sqft, price_per_msf,
                           valid_from)

Part(*id, kind ENUM(finished, bought_in, board, other), code UNIQUE, description,
     spec_id NULL, customer_id NULL,                           -- finished only
     material_id NULL, deckle_16ths NULL, chop_16ths NULL,     -- board only
     stock_unit, pack_size, min_stock, reorder_level, is_stock_board, std_cost)
     -- board code derived: left(grade,10)||'-'||lpad(deckle_16ths,4)||'x'||lpad(chop_16ths,4)
SupplierPartPrice(*id, supplier_id, part_id, supplier_part_ref, price, unit, valid_from)
Unit(*code, description, type, per_value)
PalletType(*code, description, weight_kg)
Warehouse(*code, description, is_default)
Location(*code, warehouse_code, description)

PurchaseOrder(*id, number UNIQUE, type ENUM(sundry, board, stocked_product, back_to_back),
              category ENUM(raw_material, out_work, bought_in, sundries), supplier_id,
              supplier_address_id NULL, deliver_to ENUM(company, blank, customer, address),
              customer_delivery_address_id NULL, sales_order_id NULL, order_date,
              originator_user_id, notes, acknowledged_at, sent_at, locked, created_at)
PurchaseOrderLine(*id, po_id, line_no, part_id NULL, description[3], quantity, unit,
                  price, price_per ENUM(each, per_unit, per_msf), discount_pct,
                  sheet_sqft NULL, due_date, job_id NULL, spec_id NULL, sales_order_line_id NULL,
                  expense_dept, expense_cc, expense_nominal, collection_status,
                  received_qty (derived), status ENUM(open, part_received, complete, cancelled),
                  completed_at, pack_size)
       -- value = board ? qty*sheet_sqft*price/1000 : qty/unit.per_value*price
GoodsReceipt(*id, grn_no UNIQUE, po_id, supplier_advice_no, received_on, user_id,
             idempotency_key UNIQUE)
GoodsReceiptLine(*id, grn_id, po_line_id, quantity, mark_complete)
SupplierReturn(*id, grn_line_id, quantity, retain_stock, reason, returned_on, user_id)
SupplierQuoteRequest(*id, spec_id, supplier_id, requested_on, replied_on, status)
SupplierQuoteBreak(*id, request_id, quantity, price)
SupplierInvoice(*id, supplier_id, invoice_no, internal_ref, invoice_date, due_date,
                delivery_charge, exported_at)
SupplierInvoiceAllocation(*id, invoice_id, grn_line_id, quantity, value)

Pallet(*id, part_id, location_code, pallet_type, label_id NULL, reference, quantity,
       unit_cost, allocated_job_id NULL, source_po_id NULL, source_grn_line_id NULL,
       created_at)                                   -- quantity 0 => closed
StockMovement(*id, part_id, pallet_id, type ENUM(goods_receipt, production_receipt,
              despatch_issue, material_issue, adjustment, transfer_out, transfer_in,
              supplier_return, stocktake_adjust, scrap), quantity_delta, unit_cost,
              reference_type, reference_id, reason_code NULL, reason_text, user_id,
              occurred_at, stock_after)              -- append-only
MaterialIssue(*id, job_id, operation_id, part_id, pallet_id, quantity, issued_on, user_id)
StocktakeSession(*id, kind ENUM(finished, material), sheet_no, snapshot_at, status
                 ENUM(open, counted, posted), posted_at)
StocktakeLine(*id, session_id, part_id, pallet_id NULL, original_qty, counted_qty,
              variance, posted_movement_id NULL)
ReasonCode(*code, description, applies_to)
```

**Design notes.**

- Make goods-in, adjustments and PO creation idempotent with client keys. The old system is not
  idempotent, and its POs are created at save time.
- Allocation is explicit (`allocated_job_id`), separate from the source PO. The old system
  overloads one "order no" column for both.
- Valuation: keep `unit_cost` per pallet and per movement, so "as at" valuation is a ledger
  query.
- Recompute board line value on every save. The old system needs a second save to get it.

---

## 5. Open questions for the owner

1. **Board ordering.** Do buyers order job board from the sales order (board section), from
   Board Stock Orders, or by phone/email outside the system? Should the new app propose job
   board POs automatically from confirmed orders?
2. **Board waste allowance.** How many extra sheets do you add per job (by machine, by
   quantity)? Is it entered by hand?
3. **Stock board replenishment.** Are the minimum and re-order levels on Stock Board Prices used
   today? Should the app suggest stock board POs?
4. **Supplier price changes.** How often do mill prices change? Should old price breaks be kept
   for history and re-quoting?
5. **Goods-in.** Who books goods in, on what device? Do board deliveries need pallet tags or
   labels? Do you want label ids (barcodes) on pallets?
6. **PO-numbered pallets.** After receipt, is job board treated as reserved for that job, or as
   free stock? Should a job's board be hard-allocated?
7. **Returns and GRN reversal.** How do you handle damaged or short board today: a return to the
   supplier (with or without taking stock out), a GRN cancel, or a credit only?
8. **Supplier invoices.** Will accounting keep matching supplier invoices to receipts in the
   new app, or in Sage directly? Is a GRNI (received not invoiced) report needed at month end?
9. **Valuation basis.** Should finished stock be valued at cost (board or total) or at selling
   price for month end? Should board be actual pallet cost (as today) or a standard cost?
10. **Stocktakes.** How often, and full or cycle counts? Do you use printed sheets and enter by
    hand? Would a scanner/tablet count be wanted?
11. **Locations.** One warehouse (`WHSE`) today, yet two warehouses are on file (R&L and
    "Twin"). Is the second one real? Do you need bin locations?
12. **Bought-in products.** Do back-to-back items ship from the supplier straight to the
    customer, or come through your warehouse? Should a receipt automatically make the sales
    line despatchable?
13. **Sundries.** Do sundry POs need expense coding (department, cost centre, nominal) and
    approval limits?
14. **Supplier quote requests.** Do buyers ask mills or bought-in suppliers for quotes, and
    should those be recorded against the spec?
15. **PO documents.** Are POs emailed to suppliers from the system today? Is the "printed PO is
    locked" rule wanted?
16. **Collection.** Do you collect from suppliers with your own trucks (collection statuses
    Ready/Collected)? Is that part of the transport plans?
17. **Reason codes.** Should stock adjustments require a reason from a list (damage, count
    correction, sample, write-off)?
18. **Pallet types.** Adjustments default to "STD", which is not in the pallet table. Which
    pallet types should stock pallets carry?

---

### Biggest unknowns (summary)

- How the old system computes board requirements, waste and shortage netting.
- The allocated-versus-free status of received (PO-numbered) board pallets.
- Valuation details: whether pallet cost changes after invoice matching, how WIP is relieved,
  how "as at" is rebuilt.
- Back-to-back receipt and despatch behaviour.
- The stocktake posting mechanics, and the supplier return / GRN cancel effects. None of these
  were ever run.
