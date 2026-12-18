# 01 Sales & Estimating: functional specification of the old system

What the old system does for RL Packaging between a customer enquiry and a confirmed sales order line, written so the company can rebuild it. Covers customers, contacts, delivery addresses, prospects, CRM, the customer portal, specifications (box designs and estimates), the costing and pricing engine, quotations, price approval, sales orders and their acknowledgements, plus the master data and reference tables estimating depends on.

Production (works orders, routing, bookings), purchasing (board POs, goods-in), despatch/invoicing and finance are covered by the other three documents; this one hands off to them at the points marked **→ handoff**.

## 0. Sources, conventions, confidence

Sources:

- The old-system connector repository (`/home/jedbor/orderlineconnector`, latest `origin/main`, PR #35): `AGENTS.md`, `docs/COVERAGE.md` (every menu program and 302 sub-screens), `docs/API.md`, the module docstrings of `writes/{quotes,specs,spec_fields,spec_design,spec_pricing,spec_records,customers,crm,prospects,portal,approvals,sales_orders,order_extras}.py`, `reference/tables.py`, `reports/definitions.py`. These record behaviour verified live on test records between 2026-12-04 and 2026-12-10.
- New read-only probes for this document (2026-12-11), using only page opens and `Display`/`Refresh`/`Validate*`: the style formula screens (`PCKm003`, `PCKm003a`-`d`, `PCKm003da`, `PCKm039`), flutes (`PCKm014`), material prices (`PCKm001`, `PCKm001a`), machines (`WIPm002`, `WIPm002r`/`w`/`a`), cost centres (`WIPm001`), classifications (`PCKm018`), system parameters (`PCKs001`, `PCKs001a`, `PCKs001b`), and the full pricing of test spec 200257 (`PCKt001d`, `PCKt001daa`, `PCKt001dr`). A sample of 24 real specs' pricing was read to see how markups are used (only statuses, styles and percentages were noted).
- Sanitized field inventories (names/types/options only) were saved to `docs/screens/`: `PCKt001.md`, `PCKt001d.md`, `PCKt001dr.md`, `PCKt001-subscreens.md`, `PCKm003.md`, `PCKm014.md`, `PCKm001.md`, `PCKm018.md`, `WIPm001.md`, `WIPm002.md`, `PCKs001.md`, `SLPm010.md`, `PCKm006.md`, `PCKt014.md`, `PCKt001na.md`, `PCKt015.md`, `PCKt030.md`, `PCKt022.md`, `PCKp004.md`, `sales-maintenance-lists.md`, `sales-enquiries.md`. Other researchers' files there (e.g. `PCKm004.md`, `PCKm008.md`, `PCKm017.md`, `PCKm020.md`, `PCKs0xx.md`) are referenced where relevant.

Confidence labels used throughout:

- **[V]** verified: observed live (a write tested on test accounts by the connector project, or numbers reproduced exactly from live screens).
- **[O]** observed in data or screen markup, behaviour not exercised.
- **[I]** inferred from labels, field names and patterns; plausible but unproven.
- **[?]** unknown; listed in the open questions.

Complexity for rebuilding: **S** (days), **M** (1-2 weeks), **L** (several weeks), **XL** (a project in itself).

System-wide facts that shape this domain:

- Units are **imperial**: dimensions in inches with 1/16" steps (`imperialmeasurements=Y`); board area in **ft²** even where screens say "SQM" or "m²". Board prices are "per 1000 ft²" (labelled MSF/THO/1000m² in places).
- Base currency **CAD**; suppliers can be priced in USD (board supplier on test spec: USD at a stored exchange rate of 0.72).
- Dates on screens are mostly MM/DD/YY (`usadateformat=Y`) but several screens and reports mix in DD/MM/YY. A rebuild must store ISO dates and never round-trip text dates.
- Identifiers: spec `200xxx` (next 200336 on 2026-12-11; automatic numbering); spec version `.001`, `.002`; part number = spec + version (`200257.001`); sales order `300xxx`; order line `300137/01`; works order = sales order number for line 1, order+line after (e.g. `30013702`); board POs `70xxx`, bought-in POs `40xxx`, sundry `50xxx`; invoices/despatches `500xxx`, manual invoices `700xxx`.
- Codes are case-sensitive (lower-case customer code opens a *new* record). Customer codes up to 10 chars, prospect codes up to 8.
- RL went live in November 2026; older history lives in Trello.
- Configuration flags in `PCKs001` hide many features at RL (FSC, portal, transport, proformas, multi-location stock, pallet pattern, BIP quotations). The rebuild can drop hidden features unless the owner wants them.

---

## 1. Domain overview: RFQ to confirmed order

```
 Enquiry (phone/email/portal PCKt022)            Prospect (PCKm006) --(Convert, staff)--> Customer (SLPm010)
        |                                                                                    |
        v                                                                                    v
 Find similar spec (PCKe027 by size, PCKSERsimuqspecs, PCKe006)          contacts SLPm011a, delivery addresses PCKm015a,
        |                                                                notes SLPm010b, sales diary PCKm008d, restrictions PCKt001r
        v
 New spec / estimate (PCKt001): customer, style+flute, board grade+supplier, L x W x D,
   closure, flap, number out, die cut/trim, print, pallet/bundling, up to 10 quantity breaks
        |  (style formula -> blank size and scores; style route -> process route)
        v
 Costing (PCKt001d Pricing): per break: board area x board price(by area band) + process (route)
   + components + additional charges = total cost/1000; x (1 + standard markup 55%) = sell price
        |  staff may override sell price per break ("Approved" price), add charges, change route
        v
 Save (PCKt001f): new spec number or new version; status Pending (new quote)
        |  The old system raises a CRM follow-up task for the spec (default task T1, +5 days)
        v
 Status/approval (PCKt001a / PCKt015): Unapproved -> Approved; Dead if lost (lost reason)
        |
        v
 Quotation PDF (PCKp004 -> PCKp004a Print, addressed to a contact); sent by staff
        |
        v  customer accepts
 Create Order from the spec (PCKt001e -> PCKt001eb): quantity (quoted break or other), price,
   due/plan date, customer PO, delivery address, order type (Sales+Works / Works only / Sales only)
   -> sales order header + line, works order (production handoff), optional job board PO (purchasing handoff),
      product record + customer special price record (first order), spec becomes Live
        |
        v
 Order maintenance (PCKt014/PCKt014a): amend header/lines, add/delete lines, extra charges (PCKt014x),
   acknowledgement PDF ("Prt Ackn"; batch PCKp033)
        |
        v
 -> handoff: production (job sheet, routing, bookings), purchasing (board), despatch + invoice, Sage
 Repeat orders: staff key the part on a sales order; price comes from the customer special price bands (PCKt001dx)
```

Roles seen in the data: sales reps (3 on file, codes 1-3; `SLPm001`), sales coordinators (none), estimators/order entry users (the old system's users; `PCKe015` Employee KPI counts specs and orders entered per user), accounting (invoicing, credit control, Sage), purchasing (board), production planners.

Company policies recorded by the connector project that the rebuild should encode as rules or permissions:

- A person approves every agent-created quote before it reaches the customer; nothing is ever sent to a customer automatically.
- Supplier choice for board is a person's decision when a material has several suppliers.
- Creating an order raises no board PO unless a person asks for one.
- Invoicing, Sage posting, credit-check overrides, moving a spec to another customer, stocktakes and master-data edits stay with specific staff.

---

## 2. Functions

Each function lists: programs; purpose; data and key fields; rules, calculations, validations, status flows; side effects; quirks; connector coverage today; what to build and complexity.

### 2.1 Customer accounts

**Programs**: `SLPm010` Customer Details (Maintenance > Customer Details); `PCKm008` Sage Customer Details (same record, Sage-style layout, "Upload Customer To XERO" button); `SLPm010b` notes; `PCKt001r` delivery restrictions popup; `PCKm008d` Customer Sales Diary; `SLPm010a` Additional (hidden at RL); `SLPm010p` portal access (password; never opened); `PCKm008x` customer's products list; lookup popup `PCKSERcustomer` (search by code/name/address/post code; `searchtype=P` for prospects).

**Purpose**: the customer master that every spec, order, despatch and invoice hangs off.

**Fields** [V] (from `get_customer` / `create_customer`; inventory in `screens/SLPm010.md`):

| Field | Notes |
| --- | --- |
| code (`custcode`), ledger (`custledger`, always 1) | Key = ledger + code. Up to 10 chars, upper case. |
| name, address lines 1-4 (35 chars), post code | |
| phone, fax, email (50) | |
| rep code (`SLPm001` reps) | Validated by description lookup: a bad code leaves the description blank, no error. |
| classification (`PCKm018`) | Carries a target margin range (see 2.20). |
| delivery code (`PCKm017`) | One character, area/carrier ("ABBY - Abbotsf", "PU - Pick Up", "Will Call"...). |
| delivery instructions | |
| delivery restrictions `res1..res5` | 40ft trailer, short vehicle, tail lift, handball/pallet truck, 24h booking. Popup saves nothing itself; the account's Update saves the flags. |
| credit limit, credit status `crstatus` | 0 clear, 1 refer, 2 limit exceeded, 5 pro forma, 8 new/closed, 9 on stop. Balances live in Sage (the screen shows a balance field but Sage is the truth). |
| tax code 1-5 | 1=5%, 2=7%, 3=13%, 4/5=0% (Canadian GST/PST/HST). Tax number `custvatno`. |
| email invoices? | Affects invoice printing (accounting). |
| inactive, alt code | |
| payment terms (`duecode`/`duedate`, "Payment Days") | Left to accounting. |
| zone (transport) | `ValidateZone` crashes because transport is off. |
| currency (home/export) | On prospects; customers inherit [I]. |
| notes (`SLPm010b`) | Free text, stored as up to 15 lines of 80; longer lines cut, blank lines dropped silently; saving empty deletes the note. |
| sales diary (`PCKm008d`) | Last contact date, contacted by (free text), last quote date and last order date (maintained by the old system), follow-up date, next contact date, no further contact, outcome code, lapsed reason code. Dates DD/MM/YY on this screen. |

**Rules** [V]: unknown code opens create mode; the connector refuses to overwrite an existing code. Codes are case-sensitive. Code lookups never error; the rebuild should validate foreign keys properly.

**Side effects**: last quote/last order dates in the sales diary update when specs/orders are saved [O]. `PCKm008` "Convert" uploads to XERO (not used; RL uses Sage).

**Quirks**: `SLPm010a` (head office, VAT registration, self-bill, box type, store code) is hidden when `olbox=Y` and empty everywhere. The Sage view `PCKm008` duplicates the same record.

**Connector today**: built (`get_customer`, `create_customer`, `update_customer`, notes, diary, restrictions).

**Rebuild**: customer CRUD with validated FKs, notes, restrictions, sales diary auto-dates; credit status integrated with Sage/accounting (read balance from accounting). **M**.

### 2.2 Contacts

**Programs**: `SLPm011` contacts list (also from prospects and `PCKm008`; `PCKm038`), `SLPm011a` maintain contact.

**Fields** [V]: key `cckey` = ledger + customer code + surname + forename; salutation, job title, position, phone, mobile, fax, email, notes (3 x 30), exclude from mailshots.

**Rules**: surname required; because the name is the key, a rename is really add-new; duplicate names refused. Contacts are chosen on the quotation (`PCKp004a` contact row) and on spec notes (`PCKt001a` "Contact").

**Export**: `SOPs016` Export Customer Contacts (customers and prospects), `PCKs027` marketing campaign export (empty).

**Rebuild**: contacts with surrogate IDs (not name keys), roles, mailshot opt-out. **S**.

### 2.3 Delivery addresses

**Programs**: `PCKm015` list, `PCKm015a` maintain (also opened from the spec screen's "new delivery address"), `PCKt001h` address pick list, lookup `SERdedadd`.

**Fields** [V]: number `delseq` (0 = main account address; next free number proposed), name, 4 address lines (35), post code, phone (12), default?, trade delivery?, the same five restriction flags.

**Use**: chosen on orders (`delseq`); shown as "Deliver To" on specs. Specs can carry a delivery address (`allowdelspec=Y` "Show Del Add or Sales Class? = Delivery Address") and deliver-to prices (`PCKt001dd`, unused).

**Rebuild**: **S**.

### 2.4 Prospects

**Program**: `PCKm006` Prospect Details (lookup `PCKSERcustomer?searchtype=P`).

**Fields** [V]: code (8), name, address, post code, phone, fax, email, main contact (surname, forename, salutation), rep, area (`SLPm002`), sales coordinator, delivery code, sector (`PCKm034`), enquiry source (`PCKm035`), home/export, currency, tax code. Contacts via `SLPm011`.

**Rules/quirks** [V]: a separate file from customers (a prospect code can equal a customer code). Create must press New first or the screen mangles the code to "01". Rep/area/coordinator codes are numeric; a letter crashes the screen. `Convert` ("Convert To a Live Customer") opens a customer account from the prospect (not exercised); `Delete` exists.

**Rebuild**: either a status on the customer entity (recommended: `account_type = prospect|customer`, convert = flip + assign code) or a separate table. Specs can be raised for prospects [I] (the Selling Prices global change has "include prospects"). **S**.

### 2.5 CRM tasks and My CRM

**Programs**: `PCKt001na` maintain a task (account task `crmtype=C`, spec task `S`); `PCKe008` task list; `PCKe008d` My CRM dashboard (my tasks, my Unapproved specs with potential value; charts `PCKe008b/c` not mapped); `PCKt001n` a spec's tasks; `PCKm022` CRM task types (`SERcrmtask`).

**Fields** [V]: task key = customer code padded to 10 + `C` + 10-digit number (account task) or `S` + spec (6) + sequence (4) (spec task); task code (e.g. T1 "Follow Up - Telephone Call"); user; due date; notes (25 lines x 60); created on/by; complete flag + completion date; spec tasks also have rating (chance of winning: 0,10,20,25,33,50,66,75,80,90,100%) and potential value (read-only).

**Rules** [V]:
- **The old system raises a spec task automatically when a spec is quoted** (`crminuse=Y`, `crmdefaulttask=T1`, `crmdefaultdays=5`) [V for existence; trigger moment [I]: on first save of a new spec].
- Completion actions: D "Complete Task"; A complete and raise a new task; E/B set the spec Live/Dead; C create order (opens order entry). Completed tasks are read-only.
- Notes wrap at 60 chars mid-word.
- `PCKe008` shows at most 252 tasks, no paging.

**Rebuild**: tasks/activities with types, assignment, due dates, rating, potential value (= spec value at a quantity [?]), auto-creation on quote save, completion actions linked to spec status and order creation, a personal dashboard. **M**.

### 2.6 Customer portal

**Programs**: `PCKt022` Customer Quote Requests (list) / `PCKt022r` request detail; `PCKt023` Customer Order Requests / `PCKt023r`; `PCKm029` Portal Customers (logons, last logon, disabled); `SLPm010p` portal password. Styles and materials carry "Portal Selectable?" flags.

**State**: portal off (`portalinuse=N`); no requests or portal users exist. Quote request fields [O]: customer code/name/address/phone/email, requested date/time, style, board grade, dimensions, colours, closure, customer ref, quantities 1-6, notes, reply. Order request: same customer block + customer order, product, description, customer ref, quantity, price, per, due date, stocked order.

**Actions** [O]: Reject, reply text (to customer), "Action" converts a request into a spec (`PCKt001 ValidateRequest`) or an order (`ValidateOrderRequest`). May notify the customer.

**Rebuild**: only if the owner wants a portal. A modern equivalent (web form or email-to-RFQ) feeding the spec screen. **L** if built; skip otherwise.

### 2.7 Specifications (estimates / box designs): main screen

**Programs**: `PCKt001` Maintain Specifications (menu "Specifications" under Enquiries and Transactions; "Archived Specifications" is the same program with `archived=Y` on a separate file). Inventory: `screens/PCKt001.md`. Spec lookup `PCKSERuqspec`; similar-spec search `PCKSERsimuqspecs`.

**What it is**: one record per (spec, version). A spec is simultaneously the customer's product definition, the estimate (with up to 10 quantity breaks), the price list, the production template (route, blank, scores, print, packing) and, after the first order, a stocked part (`part_no`).

**Header fields** [V]: spec ref, version, customer (code, ledger, name), customer reference (20-25), alternate spec ref (30, e.g. customer part no), delivery address (deliver-to), classification (`classcode`), status (Pending/Live/Unapproved/Approved/Dead), selling price unit (`stockunit`, default EAC), description/material text (`specdesc`, `specmaterial`), stock qty (finished stock of this version), previous versions' stock, routing summary (e.g. "JMP ~ GL1"), warehouse.

**Design fields** [V] (see `writes/specs.py`, `spec_fields.py`, `spec_design.py`):

| Group | Fields | Rules |
| --- | --- | --- |
| Style | `styleno` + `flute` (ValidateStyleno) | Style/flute pair must exist in `PCKm003`; drives formula, components, default route, flaps required, 2-dimensional (pads), divisions (partitions), manual dims. |
| Board | `materialgrade` / `material` + `suppcode` (ValidateMaterial / ValidateMaterialGrade) | Grade + supplier from `PCKm001`. Or a stock board (`ValidateStockBoard`, board part from `PCKm007`), which makes the material the board part and supplier `STOCK`, lays the blank out on the sheet and can change the number out by itself. "WARNING BELOW MINIMUM BOARD QTY - CHOOSE STOCK BOARD" confirm. |
| Inside dimensions | `speclength`, `specwidth`, `specdepth` (whole inches 4 digits + 1/16" select) | Depth 0 for flat items. `Dimensions` action recalculates blank. Internal/external (`internalexternal`: I/E/B/N "joint position"). |
| Glue flap | `specflaps` + fraction | Only if style `flapreqd`; default from flute (`PCKm014` glue flap, 1 5/8" for B/C/BC). 0 never posted. |
| Closure | `stitchglue`: N none, S stitch, G glue, B stitch+glue, E either, T tape, H hot glue | Affects route selection (style route rows can be restricted to Glued/Stitched/Joined/Unjoined jobs [O]). |
| Number out | `nodecal` (across deckle) x `nochop` (along chop) = `boxesperblank` | Blank multiplies; second component has `nodecal2/nochop2/boxesperblank2`. |
| Blank | `dimwidth1`/`dimlength1` (+frac), `dimsqm1` (ft² per blank); second component `dimwidth2/dimlength2/dimsqm2`; `blankspersheet` (stock board) | Calculated from style formula; cannot be typed except for "Manual Dimensions" styles (partitions, 0101 non-standard die cuts). |
| Scores | `firstwayscores` (across blank width, the corrugator's scores), `secondwayscores`; manual scores via Pricing > Scores (`PCKt001ds`); deep scores?; requires scores (hidden); crease or panel (hidden) | Manual scores do not follow size changes; nothing checks they add up (the connector refuses mismatches). |
| Die cut | `diecut`, `dieref` (30), trim deckle/chop via `PCKt001t` (default 1" each way, `dietrim=1`) | Ticking adds trim to blank and hides scores. Trim 0 not kept. |
| Hand holes | none / full cut / cut and creased / slits | May add a hand-hole charge (`handholescharge`, 0 at RL). |
| Print | printed?, method (F flexo, S screen, L litho, D digital, X stamped), print ref/stereo (`printedsheetno`, 10), number of colours, colour names 1-5 (20), colour codes (#RRGGBB), ink cost per m² (default 0.050), coverage % (default 15), V on flats? | Ink cost feeds costing when `costink` [I]. Colour charges per colour count exist in parameters (0 at RL). |
| Pallet/packing | pallet (description from `PCKm030`), pallet qty (calculated unless fixed: "Fix Pallet Qty?"), bundled?, bundle qty, labels/pallet, straps, max pallet height, overhang?, shrink wrap?, shroud (none/base/top/both), min qty | Defaults from parameters: SW 25 bundles/320 per stack, DW 10/160, 1 label, 2 straps, pallet 48 x 40. Pallet qty calculated from style stack factor and flute stack height [I]. |
| Bought in | `boughtin` + `boughtintype` (Receive To Stock / Supplier Despatch) | Bought-in specs have no board cost and order through back-to-back / stocked-product POs. |
| Quantities | `qty1`..`qty10` (6 visible + extended) | The quantity breaks priced on Pricing. |
| Other (hidden at RL) | FSC compliance/category, spec notes box, barcode ref, unit weight, external dims, peel & seal, capacity code | Hidden by parameters. |

**Screen actions** [O]: `New`, `ValidateSpecref` (open), `Dimensions`, `Closure`, `Qty1`, `HandHoles`, `Printed`, `NoColours`, `Pallet`, `Route` ("Refresh Process Route?"), `Update` (recost into the working copy), `Clone` ("Create New Spec From Current Spec?"), `Suspend`/`Resume` (park an unsaved working spec and resume later), `Reset` ("Any Unsaved Data Will Be Lost"), `Quote` (to `PCKp004`), `Job`, `PrintSpec`, `CallCell`/`CallPad` (partition/pad calculators).

**Working copy and save** [V]: edits happen in a per-user temporary record (key 0 for a new spec; file `uqc`), not the spec file. `Update` recosts (`needssaving=Y`). Nothing persists until `PCKt001f` Save: "001 - Retain Current Version" (overwrite) or "002 - Raise To Next Version" with a reason (40); optional "Transfer Stock" (move finished stock to the new version, audit "FROM 200332.001"); a new spec takes `newspecref` (next number). Save screen shows "WARNING! OUTSTANDING ORDERS EXIST". The save screen's **email** box is pre-ticked [O]; the connector always clears it; what it emails is unknown [?]. The temp record belongs to the *login*, so two sessions of one user clobber each other ("File Error ... uqc").

**Version rules** [V]: existing orders stay on their version; the latest version is used for new orders ("THIS IS NOT LATEST VERSION - USE LATEST INSTEAD??" on the order line). New jobs copy the spec's route; existing jobs keep theirs.

**Sub-screens behind the spec** (all [V] unless noted):

| Program | Button | What |
| --- | --- | --- |
| `PCKt001a` | Notes | Status (select Unapproved/Approved/Pending/Live/Dead), action date, contact, job notes (print on job sheet), special requirements (`reqnotes`, also `PCKt001b`), external notes: additional charges / special requirements (customer-facing), full description, long customer ref (80), commodity code, GS1 item ref, lost reason (`ValidateLostCode`; none set up). |
| `PCKt001b` | Reqs | Special requirements text (same field as notes). |
| `PCKt001c` / `ca` | History / Audit | One row per version: user, date, note, first break qty, board cost each, board cost, total cost, markup %, sell price, unit, stock. Price audit (user, date, time, note, %, old/new version and price) empty everywhere. |
| `PCKt001d` | Prices | Pricing (section 2.8 and 3). |
| `PCKt001e` | Orders | Orders on this spec (order, line, customer ref, board PO, works order, key); actions Acknowledgement, Board, Job, Outstanding, ProForma, Untick Board/Job printed flags; entry to Create Order and amend line (2.12). |
| `PCKt001f` | Save | Save / version (above). |
| `PCKt001g` / `ga` | Docs | Attached documents: reference, URL under server `/docs/`, notes, "remind on job sheet / acknowledgement" ticks. Upload via `OlbDocsUpload.aspx`. About a third of real specs have documents or origination. |
| `PCKt001h` | (deliver to) | Delivery address picker. |
| `PCKt001l` / `v` | (stock icons) | Previous versions' / location stock. |
| `PCKt001n` / `na` | CRM | The spec's CRM tasks. |
| `PCKt001o` / `oa` / `oap` | Origination | One record per type (CUTTING FORME, STEEL DIE, STEREO, PRINT PLATE, ARTWORK, INK, SPECIALS, OUTWORK, DELIVERY): reference (30), status (No Action, Enquired, Ordered, In Stock, Supplied, SCRAPPED), location (10), notes (4 x 42), up to 3 prime suppliers with price/unit, chargeable?, charge value, charge next invoice?, last PO, last invoice; `oap` raises a PO on the tooling supplier. Forme register (auto-numbered forme refs) is off. |
| `PCKt001p` / `pe` | Pallet pattern | Metric only; never shown at RL. |
| `PCKt001r` | Restrictions | Spec copy of delivery restrictions (unused). |
| `PCKt001s` / `sa` / `sb` / `sm` | Stock | Part stock, on order, requirements, surplus, receipts, usage, last movement; board equivalents; requirements by week; minimum stock (saved to the product record; needs a first order). |
| `PCKt001t` | Trim | Die-cut trim popup. |
| `PCKt001w` | Pad | Pad details (no RL style uses it). |
| `PCKt001x` / `xa` | Samples | Sample requests: requested by, request date, due date, quantity, notes (4 x 62), status Pending/Approved/Rejected, replied by, reply date, reply notes; numbered per spec (key spec+version+sample no). |
| `PCKt001y*` | Divisions | Partition calculator (cells per length/breadth, cell and part sizes, A/B pieces per sheet, sheet sizes); only `PCKt001ymi` (imperial, manual board) opens; inputs not stored. |
| `PCKt001z` | Board special price | Spec-specific board price (supplier, grade, price/1000 ft², FOC, notes); parameter `boardspecialprice=N`, none used. |

**Rebuild**: the spec editor is the heart of the system: design fields, live blank/score calculation from style formulas, versioning, notes, documents, samples, origination, stock view, cloning, drafts. **XL** (with the costing engine) or **L** for the editor alone.

### 2.8 Pricing screen and its sub-screens

**Program**: `PCKt001d` Maintain Specifications - Prices (inventory `screens/PCKt001d.md`). Per quantity break (row) [V]:

| Column | Field | Meaning |
| --- | --- | --- |
| Quantity | `tableqty` | Break quantity. |
| ft² | `tablesqm` | Board area for the whole break (blank ft² x quantity / boxes per blank). |
| Board Cost / 1000ft² | `tableboardcostpertho` | Board price for that area band, converted to CAD. |
| Waste % | `tableboardwaste` | Machine waste added to board (0 at RL). |
| Board Cost / Each | `tableboardcosteach` | |
| Board Cost / THO | `tableboardcosts` | Per 1000 boxes. |
| Component Cost / THO | `tableboughtincosts` | Bought-in components. |
| Process Cost / THO | `tablelabourcosts` | Route. |
| Additional Cost / THO | `tableadditcosts` | Charges. |
| Total Cost / THO | `tabletotalcosts` | |
| Board Markup % | `tableboardmarkup` | Only when markup applies to board cost (hidden at RL). |
| Markup % | `tableallow` | Editable ("Allowance" action). |
| Sell Price Approved / EAC | `tableapproved` | Editable ("Approved" action). |
| Total Value, Total Margin, Margin/EAC | `tablemargin`, `tablemargintho` | |
| Value Added, % | hidden (`showvalueadded=N`) | |
| Alt. Qty / Alt price / Alt value | `tablealtqty` | Quantity at which the board area reaches the next price band (see 3.6). |
| Notes | `tablenote` | `*` marks "Board Cost/1000 SQM Changed Since Last Quoted". |

Header shows component sizes (blank W x L per component, up to 4) and scores per component (10 each), currency display (`displaycurr`, exchange rate), classification, deliver-to.

**Actions** [O]: `Allowance` (change markup -> recompute price), `Approved` (change price -> recompute markup), `Margin`, `MarginTHO`, `Board`, `Waste`, `Process`, `Additional`, `BoughtIn`, `SQM`, `AltQty`, `SetPrice`/`UnSetPrice` ("Fix Selling Price?"), `UpdatePrices` (commit to working copy), `UpdateComponents` ("Update Blank Sizes - Are You Sure?": override blank sizes), `UpdateScores`/`ResetScores`, `Recost`, `ChangeDisplay`, `Print`.

**Sub-screens** [V unless noted]:

- `PCKt001dr` / `dra` / `drb` Process route: rows `opnseq`, machine, operation code, setup hours, run hours and cost per break, a 999 total row. Edit: machine (fills its standard op code, cost centre, setup, speed, crew), op code, setup hrs/mins, run speed (blanks/hour), operators, outside process (`speccode`), min order penalty. "Outside machine tolerances, use X?" (`altmc`). `lockdown=Y` locks it. `drb` splits an operation's cost into labour, overheads, outwork, minimum-order penalty.
- `PCKt001dcp` Additional charges (multi-price, used at RL) / `PCKt001dc` (single-price): one row per charge (spec's own list, defaulted from parameters STEEL DIE, PRINT PLATE, ARTWORK, PACKING, CARRIAGE, all LOT), price, unit (LOT or per unit e.g. EAC/SQM), per-break amounts. A LOT amount is a fixed sum for the break; per-unit charges multiply.
- `PCKt001db` / `dba` Bought-in components: rows sequence, description (another spec or bought item), quantity off, supplier, unit, cost per break. 3 of 40 sampled specs (assembled bins).
- `PCKt001dx` / `dxa` Customer special prices (X-Ref): one record per customer of the part, created with the first sales order; customer part no (25, part of key), description 3 x 40, up to 6 price bands (price from quantity n), currency, live, last price/date; each price change logs a history row in `SOPm005h` (date, time, old price, user, narrative from `SOPm005n`). Repeat-order lines take their price from these bands (`ValidateQty` on `PCKt014a`). [V]
- `PCKt001dd` / `dda` Deliver-to prices per delivery address and break (none used).
- `PCKt001dq` / `dqa` / `dk` / `dka` Supplier quote requests and kit lists (none used; Print is a supplier document).
- `PCKt001ds` Manual scores per component.
- `PCKt001daa` (or `PCKt001dz` with components) Alternate quantity prices for one break: component, width, length, number off, ft², board price, board cost, next-band ft²/price/cost, alt quantity/price/value. [O]
- `PCKt001dfc` Prices shown in another currency.
- `PCKt001dbip` Pricing variant when "BIP quotations" is on (off).

**Rebuild**: covered by the costing engine (section 3) plus price override UI, charges, route editor, customer price bands with history. **L**.

### 2.9 Spec status and price approval

**Statuses** [V]: P Pending, U Unapproved, A Approved, L Live, D Dead (lost; optional lost-reason code from `PCKm036`-style list, none set up). On 2026-12-11 a sample of 198 specs: 101 Live, 54 Pending, 22 Approved, 21 Unapproved.

**Flow** (V where marked, otherwise I):

```
 new spec saved --> Pending [V]
 Pending --(staff set)--> Unapproved [V]  (all sampled Unapproved specs carry the untouched system markup 55%: "needs a price decision") [O]
 Unapproved --(approve on PCKt001a)--> Approved [V]
 Pending/Approved --(first sales order)--> Live [I strong: every Live spec has a customer price record, made by the first order]
 any --(quote lost)--> Dead (+ lost reason) [V]
 CRM completion actions E/B set Live/Dead [O]
```

**Rules** [V]: an Unapproved spec cannot be put on an order line ("SPEC UNAPPROVED"). Approve Prices `PCKt015` lists every Unapproved spec from a start spec number (spec, date, customer, customer ref, style, dimensions, material, blank size); clicking only opens the spec; approval is the status change on `PCKt001a` (also `PCKt015a` from deliver-to prices: margin, allowance, recost, approve). Allowed status moves depend on the current status (the notes screen offers only allowed options).

**Access control** [O]: `PCKs026` Spec Pricing Access lists users with "No Access" or "Sales Only" to spec pricing. Whether a restricted user's specs land in Unapproved is [?].

**Observed pricing practice** [O] (24 real specs): Unapproved specs all at 55%; Approved and Live specs mostly overridden (markups from -10% to over 800%, typically falling with quantity, e.g. 55/42/40/35%). Staff price by judgement on top of the system cost; nothing enforces a floor (a negative markup was saved).

**Rebuild**: status machine with permissions (who may approve), approval queue, reason for loss, guard on orders. Decide whether approval is required for all quotes or only below a margin threshold (classification range 2.20). **S-M**.

### 2.10 Quotation documents

**Programs**: `PCKp004` Quotations (select spec/version, customer, `Display`, `Proceed`) -> `PCKp004a` header (contact rows `tablekey`/`tablecontact`; clicking a contact copies its key into `cckey` and prints); PDF spooled as `printid` and served by `masterplanspool.pl`. `PCKp031` Approved Quotations (batch). Right-click email (`PCKz002`) exists. [V]

**Content** [O]: all quantity breaks with approved sell prices; external notes (charges, special requirements) are the customer-facing text [I]. Printing records a printed quotation [V statement in API docs].

**Rebuild**: quotation template (PDF) with company branding, breaks, terms, external notes, addressed to a contact; email from the app with a log; batch print of approved quotes. **M**.

### 2.11 Finding and listing specs

| Program | What | Fields |
| --- | --- | --- |
| `PCKe006` Specifications By Customer | Catalogue, newest first, ~99/page; filter customer, stocked only | part no, alt ref, date, customer, customer ref, style, dimensions, material, status, stock |
| `PCKe027` Search Specifications By Size | Specs within a tolerance (whole inches; parameter `searchdimtol=3`) of L x W x D, any customer | part no, date, customer, ref, description, style, dims, difference, material, status, stock |
| `PCKSERsimuqspecs` | Similar-spec popup on the spec screen (`similarspecs`) [O] | |
| `PCKp011` Specification List | PDF by customer and status (pending/live/dead/open/all) | |
| `PCKp012` Spec Price List | CSV/PDF: breaks and sell prices; filters customer, rep, dates entered/last ordered, user, status, style, flute, printed, bought-in, hand holes, special prices | |
| `PCKs011` Export Specifications | CSV, one row per break: customer, refs, style, flute, inside dims (raw binary numbers needing decoding), grade, supplier, joint, die, print, colours, pallet, status, process, quantity, sell price, unit weight | |
| `PCKp003` Styles report | Styles with components and formula elements | |
| `PCKp019` Quote Conversion Analysis | Specs entered in a range and how many became orders, by customer/style/board (PDF) | |

**Rebuild**: search with filters, size search, similar-spec suggestion, exports. **S-M**.

### 2.12 Converting a quote to a sales order (from the spec)

**Programs**: `PCKt001e` spec Orders screen -> `PCKt001eb` Create Order (manufactured; order types B/X), `PCKt001ebp` (bought-in / non-corrugated, type P), `PCKt001ebx` (type K, sold from stock; unused); amend from spec `PCKt001ea` (manufactured) / `PCKt001eap` (bought-in) / `PCKt001eax`; delivery schedule/call-offs `PCKt001es`; extra charges `PCKt001ex` (same record as `PCKt014x`); job status `PCKt001ej`; despatches `PCKt001ed`; board receipts `PCKt001er`. Inventory `screens/PCKt001-subscreens.md`.

**Create Order fields** (`PCKt001eb`) [V]:

- Quantity: pick a quoted break (`orderqtyselect`, `QtySelected`) or type any (`ValidateQty`); price defaults to the quoted approved price for a quoted break (requires the Pricing costing to be loaded in the session); an unquoted quantity needs a typed price ("WARNING Zero Order Price - Are You Sure?"). Price unit `orderunit` (EAC). Sales currency + local price shown.
- Customer order (`orderref`, 25), delivery ref (`delref`, 10), delivery address (`delseq`, `ValidateDelseq`; "DELIVERY ADDRESS NOT ON FILE"), due date, plan date (defaults to due date unless sales-only), order type (`salesordertype`: C Sales and Works, W Works Only, S Sales Only), pro forma? + uplift %, exact qty?, disposable pallets?, V on flats?, description, factory (multi-factory off), manual order number (option), "Create Component Orders" (for multi-component specs), stock info, "Use Stock Board".
- Board section (manufactured): create board order, supplier (`ValidateSupplier`), board quantity in sheets (defaulted from order qty; `ValidateBoardQty` resets price to supplier's), price per 1000 ft² (`ValidateBoardPrice`) and per THO, ft², board order ref (default "Spec/Cust Initials", `boardrefdefault`), board required date, scores? (board ordered scored), printed board?, PO delivery address, PO notes (`PCKt001en`, 6 x 47, standard notes A-D from `PCKm013`); per-component sheet counts and sizes (`compno`, `compnosheets`, `compdim1/2`).
- Bought-in screen (`ebp`): supplier, supplier price (none on file), quantity, unit, required date, supplier ref, deliver to company or customer, PO notes; the one-slot delivery schedule (sales order 0) must be filled.
- Credit: `accountstatus` (on stop blocks [V by connector]), `CheckCreditLimit`, `CheckAvailability`; parameter `ignorecreditcheck=W` (warn).

**Side effects** [V]: one Update creates the sales order header (if new) and the line; with type Sales+Works also the **works order** with the spec's route copied (→ production handoff); with the board section filled, the **job board PO** (70xxx) (→ purchasing; the connector found it may be saved at value 0 and re-saves it); for bought-in, the 40xxx supplier PO and BOUGHT IN routing, no works order (→ purchasing); the **product record** and the **customer special price record** (X-Ref) at the order price on the part's first order; spec moves to Live [I]. Acknowledgement and job sheet are separate prints.

**Quirks** [V]: costing must be loaded in the user's temp record or every quantity is offered at 0.00; the temp record is per login. Order number from manual numbering optional (`manorder` off).

**Rebuild**: order creation from a quote with quantity/price defaulting, board ordering inline (optional), bought-in back-to-back variant, credit check, atomic creation of order + works order + POs. **L** (because of cross-domain atomicity).

### 2.13 Sales order maintenance and acknowledgements

**Programs**: `PCKt014` Sales Order (header + line table), `PCKt014a` order line, `PCKt014x` extra charges, Print ("Prt Ackn") acknowledgement PDF, `PCKp033` Order Acknowledgements (batch), `PCKz002` email (never used). Inventory `screens/PCKt014.md`.

**Header** [V]: order no, customer, address, customer order (25; copied onto lines when changed), delivery address no + address, special instructions (4 x 35), order date, originator, outstanding order value, pro forma order?, PO supplier, credit limit, credit status, balance, factory.

**Line** [V]: item, part (spec+version), description (style + dims), print & finish summary, customer ref / customer part, customer order, quantity (`orderqty`/`orderqtyselect`), despatched qty, stock, selling price + per + unit (`baseprice`, `stockunit`), cost price, due date, routing, alt ref, proforma uplift, trip, call-off/schedule; despatches list (date, qty, desp no).

**Rules** [V]:
- Amend line: quantity, price, due date, customer PO. A new quantity takes the spec's break price unless given; the old system does **not** change the works order quantity or the line's cost price (must be handled by the rebuild). `ValidateQty` re-prices from customer price bands but zeroes price and cost on spec-quoted lines.
- Cost price stored to the cent, truncated.
- Add line ("Add Stock Item"): one spec of the order's customer, not already on the order ("ALREADY EXISTS ON ORDER"), not Unapproved; price and cost from spec breaks; creates **no works order and no board PO**. "Add Non Stock" (`itemtype=N`) not used.
- Delete line ("DELETE Item - Are You Sure?"): header stays; works order is **unlinked, not deleted**, and re-attaches if the same part is re-added. The connector refuses deletes with despatches, a trip, a board PO, or a started works order.
- A planned line on a transport trip whose due date changes prompts "ORDER PLANNED - AMEND AND DELETE FROM TRIP?".
- "Update Customer Special Price?" prompt when a line price changes [O].
- Extra charges: 3 slots per order (description 15 from a pick list STEEL DIE, PRINT PLATE, ARTWORK, PACKING, CARRIAGE, or free text; value per order; recurring?). Invoiced at despatch as an `EXTRAS` line; 94 of 123 real orders have charges (pallet charges recurring, tooling one-off).
- Job notes on the works order (`PCKt001ejn`): job notes 4 x 30, special requirements 8 x 30.

**Delivery schedule / call-offs** (`PCKt001es`) [O]: multiple delivery slots per line (date, qty, identifier); unused at RL (`calloffsused=N`).

**Rebuild**: order header/line editing with proper propagation to works orders and costs, charges, acknowledgement PDF (+ email with log), line add/delete rules. **M-L**.

### 2.14 Batch Order Entry

**Program**: `PCKt030` Maintain Batch Orders [O] (inventory `screens/PCKt030.md`): header customer, address, customer order, delivery address, required date, plan date, board required date, batch no, special instructions; "Add Spec Order" adds specs one at a time (order no, product, description, customer ref, selling price, unit, quantity). Covered today by create order + add line. Whether each spec gets its own works order and board PO is [?].

**Rebuild**: multi-line order entry for one customer in one go. **S-M** (falls out of 2.12/2.13).

### 2.15 Back-to-back and stocked-product sales (cross-reference)

`PCKt018` Back to Back Order (+ `PCKt018a` items, `PCKt018b/bc/bd` despatches) and the bought-in Create Order `PCKt001ebp` sell a bought-in spec and raise the supplier PO in one step. Detailed in the purchasing document. Sales-side rules: spec must be bought-in with a product record (created by its first order), sell price defaults to the spec's break price, cost price is the spec's (not the supplier's) [V].

### 2.16 Customer special prices and repeat orders

See `PCKt001dx` in 2.8. Business meaning: the per-customer price list for a part, used when staff key a repeat order on the Sales Order screen. Parameter `pricebands=Y` ("XRef Price Bands"). Customer's product list `PCKm008x` (listed nothing even where records exist). Price history with reasons. Global change `PCKm004` Selling Prices - Global Change (by customer list, style, +/- %, raise version, reason, include prospects). [V/O]

**Rebuild**: customer price list per part with quantity bands, history and reasons; used by order entry; bulk percentage increase tool. **M**.

### 2.17 Tooling and samples lists

- `PCKe021` Forme List and `PCKe022` Stereo List: every forme/stereo origination record across specs (ref, spec, customer, style, grade, dims, supplier, cost, sell, invoice charged on, last used). [V]
- `PCKe023` Samples List: every sample request (spec, sample no, customer, ref, style, grade, dims, qty, requested, by, replied, status). Two exist. [V]

**Rebuild**: tooling register (with charge-to-customer flow) and sample tracking. **S-M**.

### 2.18 Sales enquiries and reports

| Program | What | Notes |
| --- | --- | --- |
| `PCKe004` Orders by Customer | All lines for a customer (or outstanding only, by due date) with price, PO, despatched, stock | |
| `PCKe005` Orders by Date | Lines entered in a range; option "converted quotes only" | |
| `PCKe010` Customer Order History By Spec | Lines by product with sell and cost price, supplier, despatches | |
| `PCKe015` Employee KPI | Specs and orders entered per user | |
| `PCKe008d` My CRM | Personal dashboard | |
| `PCKp039` Order Intake by Customer, `PCKp050` Outstanding Orders, `SOPp022` Outstanding Orders by Customer, `PCKp036` Sales Order Markup Analysis (cost, sell, markup per line), `PCKp032` Customer Activity, `PCKp055` Customer Status, `PCKp019` Quote Conversion | Reports (CSV/PDF) | Invoice-based sales reports (`PCKp024`, `PCKp028`, `PCKp049`, `PCKp068`, `PCKp051`, `PCKp034`, `PCKp035`) belong to finance; empty until invoices are posted to Sage. |
| `SOPe016` Orders Due Analysis | Chart popup | |

**Rebuild**: standard reporting layer over orders/specs; markup analysis and quote conversion matter most to sales. **M**.

### 2.19 Estimating master data

These feed the costing engine; section 3 explains how. All are read-only to the connector by owner decision (2026-12-09).

| Program | Entity | Key fields [O unless noted] |
| --- | --- | --- |
| `PCKm003` Styles | style + flute | description, non-corrugated?, flap required?, % of flat, print scores?, manual dimensions (Calculated Dims/Scores, Manual Dims, Calculated Dims/Manual Scores), multi depth?, divisions?, components 1-5 (description, quantity), buffers?, pads?, slits?, reverse slits?, minimum job value, portal selectable?, pallet stack factor %, live style?, 2-dimensional?; Clone to new style/flute. 73 style/flute pairs live (styles 9, 100, 101, 102, 200, 201, 203, 204, 226, 300, 402, 409, 503, 901, 933, 934, 2200, 2201, 3000, 3001). |
| `PCKm003a` | components of a style | component no, description. |
| `PCKm003b` / `PCKm003c` | component formulae | Up to ~12 numbered elements per component; each element = sum of up to 10 terms `factor x object` where object is L (length), B (breadth/width), H (height/depth), F (flap), N (another element, by number), T [?] plus an allowance in 1/16". The last two elements are the blank's two sizes. See 3.3. |
| `PCKm003d` / `PCKm003da` | standard process route per style/flute | sequence, machine, cost centre, op code, units/hour, operators, setup (h:mm), outside process code, backflush station; route-row conditions: join type (Any/Glued/Stitched/Joined/Unjoined), print type (Any/Plain/1-5 colour), hand holes?, component, stock board routing (Yes/No/Any), die cut routing (Yes/No/Any), case maker routing (Yes/No/Any). |
| `PCKm039` | style prices (titled "Maintain Supplier Prices/1000m²") | per supplier and style/flute, price per 1000 by ft² band [?: use unknown]. |
| `PCKm014` Flutes | flute | description, board flute(s) 1-3, glue flap (1 5/8" for B, C, BC, E), take-up [?], board thickness (B 1/8", C 3/16", BC 1/4", E 1/16"), stack height (B 350, C 250, BC 150, E 650), cell difference from/to (partitions). 26 flutes incl. hexacomb and SBS points (10pt-80pt). |
| `PCKm001` Material Prices | material grade + supplier | description (e.g. liner/medium make-up "35K-23M-35K"), lbs/1000 ft² (`gramspersm`), flute, board type, currency, transport cost, supplier ref, contract prices?, portal selectable?, FSC; **10 price breaks: ft² range from/to and price per 1000 ft²**. |
| `PCKm001a` | standard board costs | liners 1-4 and mediums 1-3 with price/m², m², flute (build-up costing); empty at RL. |
| `PCKm011` Adjust Material Prices | per-supplier price list editor (GSM and 10 break prices). |
| `PCKm007` Stock Board Prices | stock boards: grade, size, price per sheet, stock, min, reorder; "Recost" recalculates every spec using the board (purchasing doc). |
| `WIPm002` Machines | machine | description, op code, operators, production rate (units/hour), setup mins, hours/day, labour / variable overhead / fixed overhead rates per hour, standard tool cost, minimum order qty + penalty, minimum SQM, board waste %, min/max board width/length/panel/chop, die cutter/slotter/slitter/gluer/stitcher/printer/case maker/assembler flags, max tools/knives, extra operators (by length/width), max order qty, daily capacity, planning master/primary/secondary machine, recost spec process cost?, use units per hour?; sub-screens: `WIPm002r` variable rates by board size (by flute or style; unused: `varmcrates=N`), `WIPm002w` waste % by quantity (unused), `WIPm002a` alternate machines with board width ranges. |
| `WIPm001` Cost Centres | material %, subcontract %, overhead %, "trinity" % [?], budgets, default cost centre. All 0 at RL (single centre DEF). |
| `WIPm003` Operation Codes | PRI print, GLU glue, SLS slit/sheet, SLO slot, DIE die cut, CAS case maker, ASS assembly, LAM laminate, STR strip, WAR warehouse, ISM issue material, BTS book to stock. |
| `WIPm007` Outside Process Specs | subcontract processes (codes readable). |
| `PCKs001` Maintain Parameters | system-wide costing and sales settings (see 3.2). Sub-screens: `PCKs001a` default route (ISM, BTS), `PCKs001b` "Specification Cost Uplift Parameters" matrix, `PCKs001c` companies, `PCKs001f` FSC. |
| Global changes | `PCKs005` Material Prices - Global Change (range of grades/supplier, +/- %, rounding, board/special prices, recost specs, raise version, print/update); `PCKs021` Costing Material Prices - Global Change ("recalculate the Board Costing Prices based on the most expensive supplier price for each price break"); `PCKs010` Supplier Prices - Global Change (+/- %, rounding, recalc sell); `PCKm004` Selling Prices - Global Change; `PCKs008` Spec Rate Change (exchange rate on the latest version of all specs, "directly affects the board cost"). |
| Spec housekeeping | `PCKs004` Delete Specifications, `PCKs020` Archive Specifications (pending specs older than a date, to the archive file), `PCKs022` Amend Specification Customer ("Change Customer On Spec?"). |

**Rebuild**: admin UIs for styles (formula editor!), flutes, materials with break prices and currency, machines with rates, parameters, global price change tools with preview and versioning. **L** (the style formula editor and route rules are the bulk).

### 2.20 Sales reference tables

Read through `reference_data` (all [V] 2026-12-09/11):

| Table | Program | Content at RL |
| --- | --- | --- |
| Reps / sales coordinators | `SLPm001` (`?progtype=C`) | 3 reps (code, name, initials); no coordinators. |
| Areas | `SLPm002` | none |
| Classifications | `PCKm018` | 1 Standard Cartons 20-40%, 2 Die cut Cartons 25-40%, 3 Litho mounted die cut 35-50% (margin from/to, nominal code). Use of the range in pricing [?]. |
| Market codes | `SLPm003` | none |
| Sectors | `PCKm034` | none |
| Enquiry sources | `PCKm035` | none |
| Lapsed reasons | `PCKm036` | none |
| Delivery codes | `PCKm017` | 14 (areas of the Lower Mainland + Pick Up + Will Call); price/per fields. |
| Delivery post codes | `PCKm020` | post code -> delivery code, price, per. |
| Default delivery costs | `PCKm019` | pallet transport costs. |
| Lead times | `PCKs014` | sales 0, purchase 0. |
| CRM task types | `PCKm022` | e.g. T1 follow-up call. |
| Units | `STKm003` | EAC/EA, THO/TH, HUN, TTH, HTH, LOT (per 99999), FT2, SQM/M2, KGS, LBS, PAL, CAS... with per-value. |
| Pallets | `PCKm030` | Any, Own, 40x32, 40x46, 40x48, 40x72, 48x40, 48x72, 72x72, Custom, 40x48 CHEP. |
| Currencies | | CAD, USD, EUR, GBP. |
| Std order notes | `PCKm013` | 4 standard PO note blocks (empty). |

**Rebuild**: generic code tables with admin UI. **S**.

---

## 3. The costing engine

### 3.1 Summary

For each quantity break `Q` of a spec, the old system computes, per 1000 boxes:

```
board/1000      = blank_ft2_per_box x board_price(area_band(Q x blank_ft2_per_box)) x (1 + waste%)        [V, waste 0 at RL]
process/1000    = 1000/Q x sum over route operations of
                    ( setup_hours x labour_rate  +  (Q / boxes_per_blank / run_speed) x labour_rate x operators )   [V]
components/1000 = sum of bought-in component costs                                                      [O]
additional/1000 = 1000/Q x sum of charges for break Q (LOT amounts, or unit price x quantity)           [V]
total/1000      = board + process + components + additional                                             [V]
sell_each       = round2( total/1000 / 1000 x (1 + markup%) )   with markup% default = 55 (PCKs001 stdmargin)  [V]
margin          = (sell_each - total/1000/1000) x Q                                                     [V]
```

Staff then override `sell_each` (or markup) per break; the override becomes the **approved price** and is kept through later recosts (`fixspecprice=Y`).

Everything below the line "[V]" was reproduced to the cent from live screens of test spec 200257.

### 3.2 Inputs and where they live

| Input | Source | Value at RL / notes |
| --- | --- | --- |
| Inside L, W(B), D(H) | spec | inches, 1/16" |
| Style + flute | spec -> `PCKm003` | formula per component, default route |
| Glue flap F | spec, default from flute `PCKm014` | 1 5/8" B/C/BC/E |
| Number out (deckle x chop) | spec | boxes per blank |
| Die cut trim | spec, default `PCKs001 dietrim` | 1" each way when die cut |
| Board grade + supplier | spec -> `PCKm001` | price per 1000 ft² for 10 ft² bands, in supplier currency |
| Area band boundaries | `PCKs001 pricebreak1..10` | 999, 4999, 9999, 19999, 24999, 49999, 74999, 99999, 149999, 999999 ft² (the same bands appear on each material price record) |
| Exchange rate | spec (`exchrate`), set by `PCKs008` Spec Rate Change | 0.72 USD per CAD on the test spec |
| Board waste | machine `WIPm002 boardwaste`, `WIPm002w` waste table, parameter `mcwaste` ("Yes to Board Cost") | all 0 / empty |
| Stock board sheet cost | `PCKm007` (when spec uses stock board), `fullsheets=Y` ("Cost Full Stock Board Sheets") | whole sheets costed [I] |
| Route | spec (`PCKt001dr`), copied from style route `PCKm003d` filtered by route-row conditions [I] | ISM 10, machine ops 20-80, BTS 90 |
| Machine rates | `WIPm002`: labour rate/hour, variable and fixed overhead/hour, setup mins, production rate, operators | e.g. JMP 88/h, 1250/h, 30 min, crew 2; GL1 70/h, 500/h, 50 min, crew 3; ROT 75/h, 2000/h, 45 min; GUL 75/h, 5000/h, 19 min, min order 500 / penalty 50; AOL 80/h 250/h; AOS 80/h 300/h; SLO 60/h 4500/h; SLI 125/h 500/h; H12 75/h 175/h; LAM 75/h 60/h; JLP 88/h 750/h; JSP 88/h 2000/h; STE fixed 0.05 |
| Cost centre % | `WIPm001` | 0 |
| Standard markup | `PCKs001 stdmargin` | 55%; `applymarginto=Total Cost`; `usemarkupasmargin=N` (markup on cost, not margin on sell); `multimarkup=N/A` (could be by quantity or SQM bands, `multimarkupval1..8`, all 0) |
| Fixed costs mode | `PCKs001 fixedcosts` | "Per Piece" [? effect] |
| Minimum job | `PCKs001 minjobtype=Value`, `minjobamount=150.00`; style `minjobamount` | effect [?] |
| Min order penalty | machine `minordqty`/`minordpent`; route row `min_order_penalty` | GUL 500/50, ROT -/50 |
| Ink | `PCKs001 inkcost=0.050` per m², `inkcoverage=15%`; spec `inkcost`, `inkcoverage` | formula [?] |
| Cost uplift matrix | `PCKs001b` | quantity x box-area table (below); use [?] |
| Additional charges | spec `PCKt001dcp`, defaults from `PCKs001 chargedesc1..5` | STEEL DIE, PRINT PLATE, ARTWORK, PACKING, CARRIAGE (LOT) |
| Fix selling price | `PCKs001 fixspecprice=Y` | recost keeps approved prices |
| Rounding | `PCKs001 sellpriceround=N` | prices to the cent |
| Board ordered uplift % | `PCKs001 boardpc=0` | affects board PO quantity [I] |

### 3.3 Step 1: blank size from the style formula [V]

Each style/flute has components; each component has numbered elements. An element is `sum(factor_i x object_i) + allowance`, where objects are L, B, H, F (flap) and N<k> (element k). The **last two elements are the blank**: the second-to-last is the blank **width** (the corrugator's deckle direction; its parts are the 1st-way scores), the last is the blank **length** (chop direction; 2nd-way scores). Allowances differ by flute (the style record is per style+flute), which is how board thickness is accounted for.

Formulae read live (allowances in inches):

| Style/flute | Elements (component 1) |
| --- | --- |
| 201 B (RSC) | 1: B; 2: L + 1/8; 3: B + 1/8; 4: L + 1/8; 5: F; 6: 0.5B; 7: H + 5/16; 8: 0.5B; 9 (width): N6+N7+N8; 10 (length): N1+..+N5 |
| 201 C | 1: B + 1/16; 2: L + 3/16; 3: B + 3/16; 4: L + 3/16; 5: F; 6: 0.5B + 1/16; 7: H + 3/8; 8: 0.5B + 1/16; 9, 10 as above |
| 201 D (BC) | 1: B + 3/16; 2: L + 5/16; 3: B + 5/16; 4: L + 5/16; 5: F; 6: 0.5B + 3/16; 7: H + 3/4; 8: 0.5B + 3/16; 9, 10 |
| 200 B (HSC) | 1-5 as 201 B; 6: H + 3/16; 7: 0.5B; 8: N6+N7; 9: N1..N5 |
| 203 B (FOL) | 1-5 as 201 B; 6: B; 7: H + 1/2; 8: B; 9, 10 |
| 226 B (bellows) | 1-5 as 201 B; 6: 0.5B; 7: H + 3/8; 8: 0.75B; 9, 10 |
| 300 B (telescope base & lid, 2 components) | base: H+1/16, L+1/8, H+1/16 / H+1/16, B+1/4, H+1/16; lid: H+1/8, L+3/8, H+1/8 / H+1/8, B+5/8, H+1/8 |
| 2201 B (RSC 2-piece, 2 x component) | L; B + 1/8; F / 0.5B + 1/8; H + 1/4; 0.5B + 1/8 |
| 402 B (cut-out wrap) | 0.5B+1/16, H+1/4, B+1/16, H+1/4, 0.5B+1/16, (0.5 x ? + 2 3/4) / H+1/8, L+1/8, H+1/8, (0.5 x ? + 2 3/4) |
| 503 B (sleeve) | H; B + 1/8; H + 1/8; B + 1/8; F / L |
| 901 B (pad), 102 B (non-std die cut) | L / B (2-dimensional: blank = L x B) |
| 933 B (partition set) | Manual dimensions (cell calculator) |

Worked example (spec 200257: 201 B, 12 x 10 x 8, flap 1 5/8): width = 5 + 8 5/16 + 5 = **18 5/16"**; length = 10 + 12 1/8 + 10 1/8 + 12 1/8 + 1 5/8 = **46"**. The screen shows 18 5/16 x 46, and its scores 5 / 8 5/16 / 5. Area per box = 18.3125 x 46 / 144 = **5.8498 ft²**. Other checks against the connector's notes agree (die-cut trim adds 1" each way: 19 5/16 x 47; a 2 x 3 number out multiplies the blank: 45.125 x 178.5).

Then: number out multiplies the blank; die-cut trim is added; for stock board the blank is laid out on the sheet (`blankspersheet`) and the sheet is costed; for multi-component styles each component is costed with its own quantity (`compqty`).

What is still unknown: the "T" object (offered in the element editor; perhaps trim or thickness) [?]; the role of "% of flat", "take-up" (flute) and "stack factor" (pallet quantity) [?]; how route rows are filtered by join/print/die-cut/stock-board conditions when the route is copied [I].

### 3.4 Step 2: board cost [V]

```
area_for_break   = blank_ft2 x Q / boxes_per_blank                     (2925 ft² for 500; 5849 for 1000)
band             = the PCKs001 / PCKm001 band containing area_for_break (1000-4999; 5000-9999)
price_per_msf    = material price for that band / exchange rate          (104.81 USD / 0.72 = 145.57 CAD; 87.78 / 0.72 = 121.92)
board_each       = blank_ft2 / boxes_per_blank x price_per_msf / 1000   (5.8498 x 0.14557 = 0.852; x 0.12192 = 0.713)
board_per_1000   = board_each x 1000                                     (851.58; 713.11)
```

A supplier with no price for a band yields board cost 0 (the connector warns: the quote is under-priced). "Alt. Qty" is the quantity at which the break's area reaches the next band: 5000 / 5.8498 = 855 (for 500), 10000 / 5.8498 = 1710 (for 1000) [V]; it lets the estimator offer a cheaper price at a slightly higher quantity. Board weight (lbs/1000 ft²) is on the material but not used in cost [I].

Board waste: the machine waste table (`WIPm002w`, % by quantity, or by style/flute) and machine `boardwaste` % feed the "Waste %" column and are added to board cost because `mcwaste = Yes to Board Cost` [I from labels]; all zero at RL so unverified.

### 3.5 Step 3: process (conversion) cost [V]

For each operation on the spec route (ISM and BTS cost nothing):

```
setup_cost  = setup_hours x labour_rate                       (crew NOT applied)
run_hours   = Q / boxes_per_blank / run_speed                 (run_speed in blanks/hour)
run_cost    = run_hours x labour_rate x operators
op_cost(Q)  = setup_cost + run_cost
process_per_1000 = sum(op_cost) x 1000 / Q
```

Spec 200257 route: JMP (print/slot) setup 0.5 h, 1250/h, crew 2, 88/h; GL1 (glue) setup 0.8333 h, 500/h, crew 3, 70/h.

| Q | JMP | GL1 | Total | Per 1000 |
| --- | --- | --- | --- | --- |
| 500 | 0.5x88 + 0.4x88x2 = 114.40 | 0.8333x70 + 1.0x70x3 = 268.33 | 382.73 | **765.46** |
| 1000 | 44 + 0.8x176 = 184.80 | 58.33 + 2.0x210 = 478.33 | 663.13 | **663.13** |

These match `PCKt001dr` and `PCKt001d` exactly. Variable and fixed overhead rates exist per machine (0 at RL) and presumably add `hours x rate` [I]; cost-centre overhead % (0) [I]; `PCKt001drb` splits each operation into labour, overheads, outwork and minimum-order penalty, so outside processes (outwork) and the penalty are added per operation [I]. Variable machine rates by board size (`WIPm002r`, by flute or style; `varmcrates=N`) would replace the flat rate [I]. "Extra operators" by blank length/width would raise the crew for big blanks [I]. The minimum order penalty presumably applies when Q is below the machine's minimum order quantity [I].

### 3.6 Step 4: components, additional charges [V/O]

- Bought-in components (`PCKt001db`): cost per break per component x quantity off [O]. Assembled specs reference other specs (`SPECIFICATION - 200197.001`), so a spec's cost can include another spec's cost [O].
- Additional charges (`PCKt001dcp`): verified on test spec 200329: STEEL DIE 150 LOT with 120 for the 1000 break and PACKING 0.05 EAC gave break totals 175 / 170 / 275 and additional cost per 1000 of 350 / 170 / 110 (for breaks 500 / 1000 / 2500). So LOT amounts are spread over the break quantity and per-unit charges are multiplied by quantity [V]. Sell prices stayed fixed and markup fell (55% -> 28%) because approved prices are kept.

### 3.7 Step 5: markup, sell price, margin [V]

```
total_each = total_per_1000 / 1000          (1.61704; 1.37624)
sell_each  = round(total_each x 1.55, 2)    (2.5064 -> 2.51; 2.1332 -> 2.13)
margin     = (sell_each - total_each) x Q   (446.48; 753.76)
```

Rounding is to the cent (normal rounding; `sellpriceround=N`). If `usemarkupasmargin` were on, sell = cost / (1 - 55%) [I]. Board-only markup (`applymarginto=Board Cost`) and multi-markups by quantity/area bands are configured off.

Overriding: typing a markup recomputes the price; typing a price recomputes the markup (`Allowance`/`Approved` actions). "Fix Selling Price?" (`SetPrice`) pins a price. On any recost (size, material, route, charges, global material price change with "recost", exchange rate change) costs change but **approved sell prices are kept** and markup moves (`fixspecprice=Y`) [V]. The `*` note marks breaks whose board cost changed since last quoted [O].

### 3.8 Other modifiers whose effect is not yet proven

| Modifier | Where | Status |
| --- | --- | --- |
| Minimum job value 150 (type Value) | `PCKs001` | [?] Probably a floor on a break's total sell value (or cost). Test: price a 25-off break on a test spec. |
| Cost uplift matrix | `PCKs001b` "Maintain Specification Cost Uplift Parameters": rows "up to qty" 25, 50, 100, 150, 200, 249, 299, 349, 399, 449, 500, 600, 800, 999, 1250, 1500, 1750, 2000, 2500, 4000, 6000, 8000, 10000, 99999; columns box area up to 0.299, 0.499, 0.749, 0.999, 1.799, 2.999, 3.999, 4.999, 9.999 m²; values 2000 down to 40 (e.g. qty 500 / 0.749 m² = 290) | [?] Not applied on spec 200257 (500 off, 0.54 m²: costs reproduce without it). Possibly a minimum cost per 1000, a small-run % uplift for a pricing mode that is off (e.g. "Quote By SQM Breaks"), or legacy. |
| Ink cost | spec ink cost/m² x coverage | [?] formula and whether it is in process or additional cost. |
| Pallet cost / material per pallet | `PCKs001 singlewallcost/doublewallcost` (0), stack qty 320/160 | [I] packing cost per pallet; 0 at RL. |
| Colour, hand-hole, stitch, peel/seal, straps, tooling, stereo charges | `PCKs001` (all 0) | [I] auto-added charges when configured. |
| Delivery charges | delivery codes/post codes with price/per; `stockeddelcharge` (0) | [I] not in spec cost; on orders/invoices. |
| Board special price | `PCKt001z` (off) | [I] overrides material price for a spec. |
| Deliver-to prices | `PCKt001dd` (unused) | [I] alternative sell prices by address. |
| Classification margin range | `PCKm018` | [?] warning/approval trigger or reporting only. |
| Style "% of flat", "minimum job value", stack factor | `PCKm003` | [?] |
| Costing material prices | `PCKs021` (max supplier price per break), `PCKm001a` liner/medium build-up | [?] whether quotes can be costed from "costing prices" instead of a chosen supplier (`genericboardprices=N`). |

### 3.9 What is certain, inferred, unknown

- **Certain** [V]: blank geometry from style formula; area bands and per-band board price with currency conversion; process cost formula (setup x rate; run x rate x crew; run hours from blanks/hour); additional charge spreading; total; 55% markup on total cost; rounding to the cent; margin; alt quantity meaning; approved prices kept on recost; versions; route copied to new jobs.
- **Inferred** [I]: waste and overhead additions; min order penalty; stock board whole-sheet costing; route row filtering by job type; Live on first order.
- **Unknown** [?]: minimum job value, uplift matrix, ink formula, T object, % of flat, take-up, classification margins, the save-screen email.

### 3.10 Data to extract to reproduce the engine

1. All styles: header flags, components, every element formula (`PCKm003b`/`c` per style/flute/component), and standard routes with row conditions (`PCKm003d`/`da`). ~73 style/flutes; the Styles report `PCKp003` CSV (~450 KB) should contain the formulas and is the cheapest extract (Print writes only a spool file; needs owner OK to run).
2. Flutes (`PCKm014`, 26 records).
3. Material prices per grade and supplier with the 10 bands, currency, transport cost (`PCKp001` Material Prices report CSV, or `PCKm001` per record).
4. Stock boards and sheet prices (`PCKm007`, `/stock-board`).
5. Machines with all rate/limit fields, alternates, variable rates and waste tables (`WIPm002` + `r`/`w`/`a`, ~37 machines).
6. Cost centres, operation codes, outside processes (with costs, `WIPm007` detail not yet read).
7. `PCKs001` parameters and the `PCKs001b` matrix (captured above).
8. Every spec: main screen, route (`PCKt001dr`), charges (`PCKt001dcp`), components (`PCKt001db`), pricing rows (`PCKt001d`) per version; customer price records with history (`PCKt001dx`/`SOPm005h`). `PCKs011` Export Specifications gives breaks and sell prices in bulk; the per-spec reads give costs.
9. Exchange rates per spec.

**Validation plan**: implement the engine, then for every existing spec recompute board/process/additional/total per 1000 and compare with `PCKt001d` (tolerance 0.01). Differences point at the unknown modifiers. Then compare system sell price (cost x 1.55) with approved prices to quantify how much staff override.

---

## 4. Proposed data model (sales & estimating)

Keys are surrogate IDs unless noted; natural codes kept unique. `→` = foreign key.

```
customer            (id, code UK, ledger, type[prospect|customer], name, address1-4, postcode, phone, fax, email,
                     rep → rep, classification → classification, delivery_code → delivery_code, delivery_instructions,
                     credit_limit, credit_status[clear|refer|limit_exceeded|pro_forma|new_or_closed|on_stop],
                     tax_code → tax_code, tax_number, email_invoices, inactive, alt_code, currency → currency,
                     area → area, sales_coordinator → rep, sector → sector, enquiry_source → enquiry_source,
                     home_or_export, payment_terms, notes(text), restrictions(5 flags), portal_enabled, created_at)
customer_diary      (customer → customer PK, last_contact, contacted_by, last_quote(auto), last_order(auto),
                     follow_up, next_contact, no_further_contact, outcome → outcome_code, lapsed_reason → lapsed_reason)
contact             (id, customer →, surname, forename, salutation, job_title, position, phone, mobile, fax, email,
                     notes, exclude_from_mailshots)
delivery_address    (id, customer →, number(delseq, UK per customer; 0 = main), name, address1-4, postcode, phone,
                     is_default, trade_delivery, restrictions(5 flags))
crm_task            (id, customer →, spec → spec NULL, task_type → crm_task_type, user → user, due_date, notes,
                     rating_pct NULL, potential_value NULL, created_at/by, completed_at, completion_action)
portal_request      (id, kind[quote|order], customer →, payload..., status, reply)          -- if a portal is wanted

style               (id, style_no, flute → flute, UK(style_no, flute), description, non_corrugated, flap_required,
                     pct_of_flat, print_scores, dims_mode[calc|manual|calc_manual_scores], multi_depth, divisions,
                     buffers, pads, slits, reverse_slits, two_dimensional, min_job_value, stack_factor_pct,
                     portal_selectable, live)
style_component     (id, style →, component_no, description, quantity)
style_element       (id, component →, element_no, allowance_in)   -- last two elements = blank width, blank length
style_element_term  (element →, seq, factor, object[L|B|H|F|N|T], ref_element_no NULL)
style_route_op      (id, style →, seq, machine →, cost_centre →, op_code →, units_per_hour, operators, setup_min,
                     outside_process →, cond_join, cond_print, cond_hand_holes, cond_component, cond_stock_board,
                     cond_die_cut, cond_case_maker)
flute               (code PK, description, board_flutes, glue_flap_in, take_up, thickness_in, stack_height,
                     cell_diff_from, cell_diff_to)
material            (id, grade, flute →, description, lbs_per_msf, board_type, fsc)
material_price      (id, material →, supplier → supplier, currency →, transport_cost, supplier_ref, contract,
                     portal_selectable)
material_price_band (material_price →, band_no 1-10, from_ft2, to_ft2, price_per_msf)
machine             (code PK, description, op_code →, cost_centre →, operators, units_per_hour, setup_min, hours_per_day,
                     labour_rate, variable_rate, fixed_rate, std_tool_cost, min_order_qty, min_order_penalty, min_sqm,
                     board_waste_pct, size limits..., flags..., extra_operators rules, planning links)
machine_rate_band / machine_waste_band (machine →, flute/style NULL, length/width or qty band, rate or pct)
cost_centre         (code PK, description, material_pct, subcontract_pct, overhead_pct, budgets)
costing_settings    (single row: std_markup_pct, apply_markup_to, markup_as_margin, area_breakpoints[10],
                     min_job_type, min_job_amount, default charges[5], ink_cost_per_m2, ink_coverage_pct, die_trim,
                     pallet defaults, crm defaults, fix_spec_price, ...)
cost_uplift_matrix  (qty_upto, area_upto_m2, value)                        -- if its meaning is confirmed
exchange_rate       (currency →, rate, effective_from)

spec                (id, spec_no UK, customer →, current_version_no, created_at/by, archived)
spec_version        (id, spec →, version_no, UK(spec, version_no), status[pending|unapproved|approved|live|dead],
                     lost_reason →, customer_ref, alt_ref, full_customer_ref, description, classification →,
                     delivery_address → NULL, contact → NULL, style →, length_in, width_in, depth_in, joint, closure,
                     glue_flap_in, number_out_deckle, number_out_chop, die_cut, die_ref, trim_deckle_in, trim_chop_in,
                     material_price → NULL (mill board) | stock_board → NULL, blanks_per_sheet, deep_scores,
                     hand_holes, printed, print_method, print_ref, ink_cost, ink_coverage_pct, v_on_flats,
                     pallet → pallet_type, pallet_qty, pallet_qty_fixed, bundled, bundle_qty, labels_per_pallet,
                     straps, max_height_in, overhang, shrinkwrap, shroud, bought_in, bought_in_type, price_unit → unit,
                     exchange_rate, job_notes, special_requirements, ext_charge_notes, ext_requirements,
                     commodity_code, version_reason, saved_at/by, transfer_stock_from)
spec_colour         (spec_version →, seq 1-5, name, hex)
spec_component      (spec_version →, component_no, description, blank_width_in, blank_length_in, ft2,
                     number_out..., manual_blank)
spec_score          (spec_component →, direction[first|second], seq, size_in, manual)
spec_route_op       (spec_version →, seq, machine →, op_code →, cost_centre →, setup_min, run_speed, operators,
                     outside_process →, min_order_penalty)
spec_charge         (spec_version →, name, unit → unit, price)    + spec_charge_break (charge →, qty_break →, amount)
spec_component_bought_in (spec_version →, seq, child_spec_version → NULL | description, qty_off, supplier →, unit)
spec_qty_break      (id, spec_version →, seq 1-10, quantity,
                     -- computed snapshot at last costing:
                     area_ft2, board_price_per_msf, waste_pct, board_per_1000, components_per_1000,
                     process_per_1000, additional_per_1000, total_per_1000, alt_qty,
                     -- commercial:
                     markup_pct, approved_price_each, price_fixed, board_changed_since_quote)
spec_break_op_cost  (qty_break →, route_op →, run_hours, cost)
spec_sample         (spec_version →, sample_no, requested_by, request_date, due_date, quantity, notes, status,
                     replied_by, reply_date, reply_notes)
spec_origination    (spec →, type, reference, status, location, notes, chargeable, charge_value,
                     charge_next_invoice, last_po →, last_invoice →)  + origination_supplier (seq 1-3, supplier →, price, unit)
spec_document       (spec →, reference, file_url, notes, remind_job_sheet, remind_ack)
spec_price_audit    (spec →, user, at, note, pct, old_version, old_price, new_version, new_price)
quotation           (id, spec_version →, contact →, printed_at/by, pdf_file, sent_at/by, sent_to)

product             (part_no = spec_no.version PK, spec_version →, min_stock, ...)   -- created by first order
customer_price      (id, customer →, product →, customer_part_no, description, live, currency →,
                     UK(customer, product, customer_part_no))
customer_price_band (customer_price →, from_qty, price)
customer_price_history (customer_price →, at, user, old_price, reason)

sales_order         (order_no PK, customer →, order_date, customer_po, delivery_address →, special_instructions,
                     originator → user, proforma, proforma_uplift_pct, factory, status)
sales_order_line    (order_no →, line_no, PK(order_no, line_no), product →, quantity, price, price_per, unit →,
                     cost_price, due_date, plan_date, customer_po, delivery_ref, order_type[sales_and_works|works_only|
                     sales_only|bought_in|stock], exact_qty, disposable_pallets, v_on_flats, description,
                     works_order → NULL, board_po_line → NULL, supplier_po_line → NULL, trip → NULL, complete)
sales_order_charge  (order_no →, slot 1-3, description, value, recurring)
sales_order_schedule(line →, seq, due_date, quantity, identifier)                 -- call-offs, if wanted
batch_order         (batch_no, customer →, ...)                                    -- optional grouping

reference tables: rep, area, classification(margin_from, margin_to, nominal), market_code, sector, enquiry_source,
  lapsed_reason, lost_reason, outcome_code, delivery_code(price, per), delivery_postcode(delivery_code, price, per),
  crm_task_type, unit(per_value), pallet_type, currency, tax_code, lead_time_settings, standard_po_note
```

Relationships to other domains: `sales_order_line.works_order` → production; `board_po_line` / `supplier_po_line` → purchasing; despatch and invoice lines reference `sales_order_line`; `stock` by `product`; machines and operation codes are shared with production.

Design notes for the rebuild:

- Keep the costing result as a **snapshot per break** (so quotes are reproducible) and store the inputs used (prices, rates, exchange rate) or a costing version id.
- Use surrogate keys for contacts and customer prices (the old system keys them by name/part reference and re-keys on rename).
- Make the working copy an explicit **draft** owned by a user and spec, not per-login temp records.
- Store dimensions as integer sixteenths to avoid float drift.

---

## 5. Open questions for the business owner

Costing and pricing

1. Should the new system reproduce the old system's costing exactly (so existing approved prices stay explainable), or is it a chance to change the model (e.g. include overheads, waste, ink)?
2. Is 55% on total cost still the house markup? Should it vary by classification (the classification table holds margin ranges 20-40%, 25-40%, 35-50%), by quantity, or by customer?
3. What is the "Specification Cost Uplift Parameters" matrix (quantity x box area, 2000 down to 40) for? Is it used?
4. How should the minimum job value (150) work: a floor on each quantity break's value, on an order line, or not at all?
5. Are machine labour rates (e.g. 88/h for the Jumbos, 70/h gluer) all-in rates or labour only? Should setup be costed per operator? (The old system costs setup at one person's rate and running at rate x crew.)
6. Should board waste be costed? (All waste settings are zero today.)
7. How should board prices in USD be converted: one stored rate per spec (today 0.72), a daily rate, or a company rate updated by purchasing?
8. When a material has several suppliers, should quotes use the chosen supplier, the most expensive ("costing prices"), or the cheapest?
9. How are printed specs costed today (ink cost per m² and coverage % exist; colour charges are zero)? Are plates and dies always added as additional charges?
10. Do staff use stock-board costing (whole sheets) for quotes, and should the system propose stock board automatically ("WARNING BELOW MINIMUM BOARD QTY - CHOOSE STOCK BOARD")?

Process and policy

11. When should a spec be Unapproved vs Pending? Who may approve prices? Should approval be required only below a margin threshold?
12. Is "Live" set automatically on the first order? Should specs go Dead automatically after a time (the old system archives old Pending specs with a manual routine)?
13. What should happen to the customer price list when a spec price changes: update it, ask, or leave it? (The old system asks "Update Customer Special Price?".)
14. When an order line quantity changes, should the works order quantity and cost price follow? (The old system leaves them.)
15. Should quotations and acknowledgements be emailed from the new system (with a log), or always sent by a person?
16. What does the "email" tick on the spec save screen send, and to whom?
17. Should board be ordered automatically with each order (the old system can raise the job's board PO with the order) or always by purchasing?
18. Are pro-forma orders, call-off schedules, deliver-to prices, supplier quote requests, board special prices, multi-factory and the customer portal needed? (All are off or unused today.)
19. Should prospects be a status on customers? Who converts a prospect to a customer, and what checks (credit) apply?
20. Which CRM features matter: automatic follow-up tasks on quotes (T1, 5 days), win rating, potential value, sales diary dates?
21. Origination (dies, plates, artwork): should the system track tooling ownership and charge tooling to the customer's next invoice? Should it raise tooling POs?
22. Do staff need batch order entry, or is one order with several lines enough?
23. Partition sets: is the cell calculator used, and should the new system calculate partition piece sizes?
24. Lost reasons, outcome codes, sectors, enquiry sources, areas, market codes are all empty: which of these should exist?
25. Who maintains styles and their formulas? Are the existing 73 style/flute formulas correct (e.g. the 2201 B record's component is named "C Flute"), and are any missing (FEFCO codes the company sells)?
