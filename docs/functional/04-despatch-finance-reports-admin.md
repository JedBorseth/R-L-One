# 04. Despatch, transport, invoicing/finance, reports, documents and system/admin

Functional description of the old-system screens in this domain, written so that RL Packaging
can rebuild them in its own app. Sources: the old-system connector (AGENTS.md, `coverage.py`,
`subscreens.py` on `origin/main`, the write modules' docstrings, the report definitions) and
read-only opens of every screen named here on 2026-12-11 (no action sent beyond opening the
screen). Field inventories from those opens are in [`../screens/`](../screens/) (one file per
program). Customer data has been left out.

Legend used throughout:

- **Verified** = seen live (by the connector's tests on ZZTEST or by opening the screen).
  **Inferred** = read from field names, labels or JavaScript, not exercised.
- **Complexity** of rebuilding: **S** (a form or a query), **M** (a workflow with a few rules),
  **L** (multi-step workflow with stock/money side effects), **XL** (cross-cutting or
  external-integration heavy).
- Program codes: `PCK*`/`SOP*`/`POP*`/`WIP*` are the old system's programs (`*e*` enquiry, `*t*`
  transaction, `*m*` maintenance, `*p*` print/report, `*s*` special routine), `SER*` are search
  pop-ups, `SAGE*` the accounts interface, `UTL*` utilities.

---

## 1. Domain overview

### 1.1 Ship, invoice, print, post

```
 finished stock on an order line (booked to stock by production, or bought in)
        |
        v
 Despatch (PCKt004 per line / PCKt009 per customer / PCKt027 draft)  --> bill of lading PDF
        |   issues the line's finished stock; closes the line when fully shipped
        |   creates the INVOICE at the same moment, same number (500xxx)
        v
 Invoice "awaiting printing"  (PCKm012 Print Invoices)            <- accounting
        |   Print: invoice PDF; EMAILS customers with "Email Invoices?" ticked
        v
 Invoice PRINTED, "not updated" (PCKe013)                          <- visible in SOPe002, SERdeinvc
        |   optional amendments: PCKs025 Maintain Printed/Updated Invoices
        v
 Update Invoices to accounts system (SAGESOPs001, all customers at once, per period)
        |   may download a "sage" file (masterplanspool.pl?OPT=sage) for import
        v
 Invoice POSTED. Only now do the sales-history reports (PCKp024, 028, 034, 035, 049, 051,
 068, PCKs013 export, SOPe011) see it.
```

Side branches:

- **Manual invoice** (PCKt007): invoice without a sales-order despatch. Printed by Create
  itself, numbered 700000 up, goes straight to "not updated".
- **Credit note** (PCKt013): against a printed invoice. Gets no visible number; waits for
  Update Credit Notes (SAGESOPs008). On 2026-12-11 SAGESOPs008 listed **no** credits although
  two were raised on 2026-12-04 (see Open questions).
- **Proforma** (PCKt021 Approve Proformas): for customers on credit status "Proforma". The
  proforma module is **off** (`proformainuse` unticked in PCKs001); none on file.
- **Purchase invoices**: Allocate PO Invoice (PCKt017) matches supplier invoices to goods
  received; Update PO Invoice to Sage (SAGEpops001) posts them.

Current live state (2026-12-11): invoices have been printed since go-live (Nov 2026) but
**none has been posted** (Update Invoices listed a full page of printed invoices, period
"04/2627"). System parameter "Auto Update to Sage" is **N/A** for both sales and purchase
invoices, so whatever Update does, it isn't configured to export to a specific accounting
package. Sage holds balances and aged debt; the old system holds credit limit and status only.

### 1.2 Transport planning

Order lines carry a due date and a delivery address. The address's post code maps to a
**delivery code** (and zone); customers carry a default delivery code and zone. Planning views:
Delivery Requirements (SOPe017, the despatch to-do list), Delivery Schedule (PCKe014, with
zones, stock, last machine, trip), Delivery Schedule By Day (PCKe016, 10 working days),
Collection Schedule (PCKe019, purchase lines to collect). **Trips** (PCKm028 delivery,
PCKm031 collection) group lines onto a vehicle + driver + date, with drop order, pallet and
weight capacity, and a status flow. The transport module is **switched off** at RL
(`transportinuse` = N; no trip has ever been created; next trip number 0). The owner wants it
(2026-12-09).

### 1.3 Reporting

49 report/export screens are vetted and exposed by the connector (CSV parsed into rows, or
PDF). Most are straightforward aggregations of orders, stock, purchasing, production and
invoices. The invoice-based sales analyses read **posted** invoices only, so they are empty
today. In a rebuild almost all become SQL views plus a generic "report runner" (filters, CSV,
PDF).

### 1.4 System/admin

Users and per-program security groups (UTLm001/UTLm002), a ~250-field system parameter screen
(PCKs001), accounting calendar and period end, a spool server for PDFs/CSVs
(`masterplanspool.pl`), a generic output pop-up that can print, email, EDI or CSV a document
(PCKz002), and a cookie-based session with no logout.

---

## 2. Functions and screens

### 2.1 Despatch Order (one order line) — `PCKt004` + `PCKt001ec`

- **Menu:** Transactions > Despatch Order. Also reached from Delivery Requirements.
- **What it does:** shows one sales order line (customer, spec, sizes, order qty,
  despatched-to-date qty, complete flag) and the list of its earlier despatches; "New" opens
  the Create Despatch screen; "Reprint" re-spools a despatch note.
- **Key fields:** header `salesorder` + `salesitem` (ValidateOrder), `custcode`, `orderqty`,
  `totaldespqty`, `ordercomp`, `wspecref`/`wspecversion`. Despatch rows: `despno`, `despdate`
  (MM/DD/YY), `despqty`, `netwt`, `grosswt`, `narrative`, `orderkey`.
  Create Despatch (`PCKt001ec`, `progtype=D`): date `duedd/mm/yy` (default today), `despqty`,
  `labelqty` (pallets), `grosswt`, `netwt`, `narrative` (pre-filled from the customer),
  `haulier` (free text, or pick a delivery code which expands to its description), `delseq`
  (delivery address), `ordercomplete` (close line), pallet breakdown popup `PCKt001eca`
  (pallet groups: pallets x qty), option to move the order to the despatch's address.
- **Rules / state:**
  - Quantity must be covered by the line's **free finished stock** ("NOT ENOUGH FREE STOCK").
    More than free stock triggers "Despatch Excess Stock to Customer" (`excessstock=Y`), which
    staff can confirm.
  - A date other than today needs "WARNING!! Changing Date May Affect Invoicing Reports"
    (`datechangedok`).
  - A line already complete (`ordercomp=Y`) refuses New.
  - Cash account (`callinvoice=Y`): the browser pops up Print Invoices immediately so the
    invoice can be printed on the spot.
- **Side effects (verified):** stock issued from the line's pallets; despatch note created;
  **invoice created with the same number** (system parameter "Separate Desp/Invoice Nos" is
  off); despatch note (bill of lading) PDF spooled (`PCKt004?Action=Print`); line closed if
  ticked or fully shipped. No undo screen: a credit note reverses the money, stock must be
  adjusted by hand.
- **Numbering:** one series 500000+ shared by despatch notes and their invoices (500014-500016
  are test ones).
- **Connector:** built (`despatch_order_line`, `get_despatches`, `despatch_note`).
- **Rebuild:** `despatch_note` + `despatch_line` + `despatch_pallet`, a stock-issue
  transaction, invoice generation from the despatch in the same DB transaction, a bill of
  lading template. Over-despatch with confirmation, back-dating with a warning, cash-account
  hook. **L.**

### 2.2 Despatch By Customer — `PCKt009` (+ `PCKt009a` pallets, `PCKt009x` charges)

- **Menu:** Transactions > Despatch By Customer. Also the trip screen's "Desp" icon opens it
  with `trip=N&Action=ValidateTrip` (despatch a whole trip's drops for one customer).
- **What it does:** lists every line of one customer, for one delivery address, due on or
  before a "Due By" date, that has finished stock; staff enter quantities and pallets per row
  and press Despatch: **one despatch note and one invoice** for all rows.
- **Key fields:** header `custcode` (ValidateCustCode), `delseq` (0 = invoice address),
  `duebydd/mm/yy`, despatch date `duedd/mm/yy`, `narrative`, `haulier`, `nocompanyadd`
  ("No Company Details?" on the bill of lading), `despnote`/`mandespnote` (manual note number,
  hidden), `trip`. Rows: `duedate`, `orderitem`, `custorder` (editable; ValidateCustOrd
  **saves** the line's customer PO), `partno`, `custpart`, `orderstock` (line's stock),
  `freestock` (part's stock), `reqdqty`, `despqty`, `nopallets`, complete tick (server-side
  toggle `ValidateComplete`).
- **Rules:** quantity above the part's stock refused; the screen would take stock from other
  orders' stock of the same part (the connector refuses above the line's own stock); a line is
  auto-ticked complete when its full quantity ships; date confirmation as in 2.1.
- **Extra/despatch charges:** customers flagged `custdespcharges` get a Charges button
  (`PCKt009x`: 3 lines of description + value + "recurring" tick). Charges entered there go
  onto the invoice as an `EXTRAS` line. The system-wide `custdespcharges` parameter is off.
- **Balance notes:** `Balance` ("Create Balance Note For Listed Items?") exists, hidden unless
  `usebalance`.
- **Side effects:** as 2.1, plus a spooled bill of lading `RL_BillOfL_<...>.pdf`.
- **Connector:** built (`despatch_customer_lines`, `get_despatchable_lines`); charges, balance
  notes, pallet ids and manual note numbers are not used.
- **Rebuild:** a "despatch builder" UI over the same despatch model, grouping lines by
  customer + address; charges table; optional manual note numbers. **L.**

### 2.3 Draft Despatch / Confirm Draft Despatch — `PCKt027`, `PCKt028`

- **What they do:** PCKt027 is the PCKt009 layout titled "Draft Despatch Notes"; Despatch saves
  a **draft** note and spools it (for the warehouse to pick and load) without issuing stock or
  invoicing. PCKt028 asks for a draft note number (`draftnote`, lookup `SERdraftdesp`) and
  reopens PCKt009 on it (`calledfrom=PCKt028&draftnote=n&Action=ValidateDraftNote`) to confirm,
  which performs the real despatch. Parameter "Print Only Draft Despatch" exists (off).
  Delivery Requirements can filter "Where Despatch Note Not Printed" / "Where Despatch Not
  Confirmed", which belongs to this flow.
- **State:** draft -> confirmed (= despatch + invoice). No screen deletes a draft.
- **Live:** none on file; RL doesn't use drafts.
- **Connector:** mapped, not built.
- **Rebuild:** a `status` on despatch_note (`draft`, `confirmed`) plus cancel-draft. **M.**

### 2.4 Balance List — `PCKt031`

- PCKt009 layout ("Create Balance List"): customer, address, due-by date, rows with despatch
  qty; `Balance` ("Print Balance List For Selected Items?") prints a list of what is still
  owed/remaining. Print-only. **Connector:** excluded. **Rebuild:** a report. **S.**

### 2.5 Pallet Labels — `PCKp007` (also `PCKt001el` from a spec's orders)

- **Menu:** Documents > Pallet Labels ("Call Off Sales Orders - Pallet Labels").
- **What it does:** for one sales order line (`salesorder` + `salesitem`, ValidateOrder),
  prints pallet labels (load tags): number of labels, pallet qty, despatch qty, address choice
  `printadd` (Company / None / Customer address), `internalexternal`, `supplierlabel`,
  `blankadd`, trade reference/order fields, `labeltype` (**customer-specific formats**: Own
  Labels, Macfarlane, Lightning, KAB Seating, Decoma) and `ewclabeltype` (Standard/Basic).
  Labels per pallet come from the spec. The last pallet's remainder comes from the pallet
  popup (`PCKt001eca`).
- **Side effects:** none on data (verified 2026-12-10: nothing marked printed).
- **Quirks:** at most 99 pallets per run (100 crashed the server); prints one label per pallet
  even when the spec says 2 (the connector duplicates pages). Production bookings default
  to "print labels" ticked.
- **Connector:** built on `origin/main` (`pallet_labels`, labels PDF).
- **Rebuild:** label templates per customer format (4x6 thermal likely; GS1/barcodes are a
  parameter, off), label run log. **M** (more if GS1 SSCC barcodes are wanted later).

### 2.6 Delivery Requirements — `SOPe017`

- **Menu:** Enquiries/Reports > Delivery Requirements.
- **What it shows:** order lines due for despatch between dates (optionally a customer):
  due date, note flag, order/line, customer PO, account, name, deliver-to, delivery address no,
  post code, customer ref, product, quantity, pallets. Report type: All / Where Despatch Note
  Not Printed / Where Despatch Not Confirmed. Optional order value. 50 per page.
- **Writes on the screen:** `Update` with "RescheduleDate" (`scheddd/mm/yy`) moves selected
  lines' due date (parameter "Allow Deliv Reqs Date Update" is on); `Note` adds an order note;
  links to Despatch Order/By Customer, the order and the spec.
- **Connector:** read built (`/delivery-requirements`); reschedule not used.
- **Rebuild:** a query over open order lines with an inline reschedule action. **S-M.**

### 2.7 Despatch History — `SOPe018`

- **What it shows:** despatches between dates (by date, by despatch note, by order), customer,
  style, late-only, bought-in-only; value or weight; "Print By Ontime/Early/Late" (OTIF).
  Columns: despatch date, due date, note no, order, customer PO, customer (name cut to ~10
  chars), customer ref, product, desp qty.
- **Actions:** Display, Print, Export (CSV), Reprint (one note), BatchReprint, `Collect`
  (purpose unknown, probably the "collected" flag on customer-collected notes).
- **Connector:** built read-only (`/despatch-history`). Customers have an `otif` flag.
- **Rebuild:** view + OTIF metric (despatch date vs due date). **S.**

### 2.8 Delivery Schedule — `PCKe014`; Delivery Schedule By Day — `PCKe016`

- **PCKe014:** lines due between dates; filters planned/unplanned on a trip, stock
  sufficient/insufficient; sort by due, customer, zone or trip; columns due date, order item,
  customer, deliver-to, post code, zone, customer ref, part, qty, pallets, free stock, last
  machine (where the job is), trip. Print and Export. A map popup (`PCKmap`) routes between
  post codes.
- **PCKe016:** 10 working days from a date, one table per day (order, customer, zone, qty,
  late flag, material flag); yellow = stock covers it.
- **Connector:** both built read-only.
- **Rebuild:** views; a day-board UI. **S** each.

### 2.9 Delivery Trips — `PCKm028` / `PCKm028a` / `PCKm028s`

- **Menu:** Transport > Delivery Trips.
- **Summary (PCKm028):** filter by status (Outstanding / All / Complete), vehicle, driver.
  Columns: date, time, trip, status, vehicle, driver, pallets, drops, weight (lbs).
- **Detail (PCKm028a):** trip no, departure date/time (`triphrs`/`tripmins`), vehicle
  (`vehiclereg`, ValidateVehicle fills type and capacity), driver (ValidateDriver),
  `tripstatus`, `optimised` (route optimised), planned vs available pallets and weight (shown
  red when over capacity). Items: due date, order no, customer, deliver to, post code, zone,
  customer ref, product, status, qty, pallets, weight, **drop** (run order), Desp icon,
  Del icon.
- **Status flow (delivery):** P Planning -> X Picking -> L Loading -> R Ready -> E En Route ->
  D Drops Made -> C Drops Confirmed -> Z Complete. `Complete` ("Complete Trip And Release
  Items Not Despatched?") returns undelivered lines to unplanned.
- **Add lines (PCKm028s):** a list of unplanned lines (due range, status filters, sort by
  due/customer/zone/trip) with a per-row trip input; `UpdateTrip` posts **every** listed row.
- **Other actions:** `PickList` (pick list print; format parameter), `Print` = Drop List, whose
  JavaScript first calls **Google Maps** for route, distance and duration; Desp icon =
  despatch by trip via PCKt009 (creates notes **and invoices**).
- **Trap:** changing a planned line's due date on the order line asks "ORDER PLANNED - AMEND
  AND DELETE FROM TRIP?" and removes it from the trip.
- **Live:** module off, no trip ever created; row markup unseen.
- **Connector:** reads built (`list_trips`, `get_trip`, `order_trips`), writes mapped only.
- **Rebuild:** trip, trip_stop, capacity check, drop sequencing (manual drag + optional route
  optimisation API), pick list and drop list documents, status workflow, despatch-by-trip.
  **L** (XL with route optimisation and driver mobile app / proof of delivery).

### 2.10 Collection Schedule — `PCKe019`; Collection Trips — `PCKm031` / `PCKm031a` / `PCKm031s` / `PCKm031p`

- **PCKe019:** purchase order lines (bought-in goods) due for collection: PO due date, PO
  line, supplier, linked sales order, customer, SO due date, PO status, customer ref, product,
  qty, pallets, SQM, trip, trip date. Filter by status (On Order / Ready / Collected / Late).
  **`UpdateStatus`** ("Update Amended Statuses?") writes the PO line's collection status; the
  connector only reads.
- **Collection trips:** same pattern as delivery trips for supplier pick-ups. Statuses P
  Planning, E En Route, D Collections Made, C Booking In, Z Complete. Items include supplier,
  customer, sales order, SQM, collection order. `SupplierSheet` prints a supplier's
  collection sheet; the Quantity cell opens goods-in (`PCKt006`), Pallets cell `PCKm031p`.
  Parameter "PO Transport in Use" (off).
- **Rebuild:** shares the trip engine with 2.9 (`trip.kind = delivery | collection`). **M**
  on top of 2.9.

### 2.11 Transport master data — `PCKm025` Drivers, `PCKm026` Vehicles, `PCKm027` Zones, `PCKm017` Delivery Codes, `PCKm020` Delivery Post Codes, `PCKm019` Default Delivery Costs

| Program | Fields | Notes |
| --- | --- | --- |
| PCKm025 Drivers | code, name, mobile | Carriers too. |
| PCKm026 Vehicles | registration (key), type, default driver, unavailable flag, standard pallet length/width/height and total pallets, max load weight, max gross weight (lbs), vehicle height (ft), tail lift, rear loading | Capacity for trip checks. |
| PCKm027 Zones | zone code, description, **price / per unit** | Zone delivery price. |
| PCKm017 Delivery Codes | 1-char code, description (zone code + area), **price / per unit** | Customer's `delivcode`; lookup cuts descriptions to 14 chars. |
| PCKm020 Delivery Post Codes | post code, "all codes" flag, delivery code, price / per unit, colour (Orange/Pink/Yellow/Green/Purple/Red/...) | Maps post codes to delivery codes; colour highlights on schedules. |
| PCKm019 Default Delivery Costs | single/double wall pallet cost, pallet qty, pallet size (in) | Feeds costing (transport per pallet), not invoicing. |

All read-only in the connector (`reference_data`). **Rebuild:** simple CRUD tables. **S** each.

### 2.12 Print Invoices — `PCKm012` (+ `PCKm012a` detail, `PCKm012p` pallets)

- **Menu:** Transactions > Print Invoices (accounting).
- **What it shows:** every invoice awaiting printing: customer, **email** (where the invoice
  would be emailed), despatch no (= invoice no), despatch date, order, customer PO, items,
  goods value, charge value, invoice value; total; sequence by customer or despatch no;
  optional invoice date ("Leave blank to use Despatch Date").
- **Actions:** `Print` (one, "Print Invoice - Are You Sure?"), `PrintAll` ("Print All
  Invoices - Are You Sure?"). A row opens `PCKm012a` (invoice detail before printing) and
  `PCKm012p` (pallets on the invoice: pallet charges can be added here, inferred).
- **Side effects:** invoice PDF spooled, status -> PRINTED, invoice date fixed; for customers
  with **"Email Invoices?"** (`emailinvoiceflag` on the customer) the invoice is **emailed**
  to the customer's invoice email (the reason the connector never prints).
- **Connector:** read built (`/invoices-awaiting-printing`); printing excluded (owner
  decision).
- **Rebuild:** invoice "issue" step: assign date, render PDF from template, send by email
  (with an outbox and audit) or mark for post, lock the invoice. **M.**

### 2.13 Print Invoice Batch — `SOPp016`; Reprint Invoices — `SOPp043`

- **SOPp016** (Documents > Print Invoices): prints a batch by invoice number range and date;
  shows the count awaiting printing and "ProFormas Ready To Update". Marks printed; may email.
- **SOPp043**: reprint by invoice number range and/or customer (`SearchFromInvno`,
  `SearchToInvno`, `ValidateCustomer`). Pure document output.
- **Connector:** excluded (accounting). **Rebuild:** batch issue + reprint from stored PDF or
  re-render with "COPY" watermark. **S.**

### 2.14 Invoices Not Updated — `PCKe013`; Invoice/Credit Notes — `SOPe002`; invoice lookup `SERdeinvc`

- **PCKe013** ("Printed Invoices Awaiting Updating"): invoice no, customer, date (printed
  MM/YY/DD: a screen bug), order, customer PO, goods, VAT, total. Its goods value can exceed
  the sum of invoice lines by the extra charges.
- **SOPe002** (display): header customer, address, sales order, customer PO, type
  (Invoice / Credit Note), date, "Invoiced On / Despatched On", despatch no, proforma no,
  gross/net weight, volume, stillages, narrative, haulier. Lines: item, part, quantity,
  **price/per** (e.g. "17.400/ 1"; per 1 or per 1000), **plussage**, **discount**, sales value,
  VAT value; extra charges as a part `EXTRAS`. No totals and no status on screen. Only printed
  invoices open. `CustOrder` here edits the invoice's PO; `Print` re-prints.
- **SERdeinvc** (lookup, `/invoices`): list by customer, order, part, up-to number; `invtype=C`
  for credit notes (none ever listed).
- **Connector:** built read-only.
- **Rebuild:** invoice list/detail views with status. **S.**

### 2.15 Maintain Printed/Updated Invoices — `PCKs025` (+ `PCKs025p`)

- **Menu:** Special Routines.
- **What it does:** opens a printed invoice (`ValidateInvoice`) and lets staff amend, each
  behind a confirm: customer PO, price, per, **VAT code**, cost price, date, narrative. Shows
  status (`invstatus`: PRINTED, then presumably UPDATED), delivery address, per line item,
  product, customer ref, order, customer PO, qty, pallets, price, per, VAT code, VAT rate,
  goods value, cost price; extra-charge rows (e.g. "Pallet -").
- **Rules:** unprinted invoices "DOES NOT EXIST" here. Whether an UPDATED (posted) invoice is
  still editable is unknown.
- **Connector:** status read built (`get_invoice_status`); edits pending policy.
- **Rebuild:** controlled amendment of an issued-but-not-posted invoice with audit trail; once
  posted only credit notes. **M.**

### 2.16 Create Manual Invoice (And Despatch) — `PCKt007` / `PCKt007a`

- **What it does:** an invoice not created by a sales-order despatch. Header: date, customer
  (ledger + code), delivery address (or New), customer PO (**only 14 characters kept**),
  our order no (ValidateOrder), narrative, haulier, note no, **"Invoice Only?"** (unticked =
  also despatch, issuing stock with pallet ids). Items (`PCKt007a`): part or spec ref,
  quantity (**resets price to the spec's price for that quantity**), base price, per, VAT
  code (`CalcVat`), cost price (required if the part has none: "ENTER COST PRICE"). `Create`
  makes the invoice.
- **Side effects (verified):** the invoice is **printed by Create** (`RL_Invoice_<date>_<time>.pdf`),
  numbered in its **own series 700000+**, status PRINTED, straight to Invoices Not Updated
  (never via Print Invoices). Whether Create also emails "Email Invoices?" customers is
  unknown (the connector refuses those customers).
- **Trap:** staged items belong to the **user**, not the session; abandoned items get swept
  into the next Create (invoice 700000 got a stale line).
- **Connector:** invoice-only built (`create_manual_invoice`); with-despatch variant not;
  "Prt Invoice" reprint excluded.
- **Rebuild:** manual invoice draft -> issue, with or without stock issue; drafts owned by a
  document, not a user. **M** (L with the stock variant).

### 2.17 Create Manual Credit — `PCKt013` / `PCKt013a`

- **What it does:** a credit note. Header: date, customer, address, customer PO, narrative,
  **invoice no credited** (not validated by the old system), credit reference, **"Return
  Goods"** (puts stock back to a bin, `PCKt013a.bin`). Items: part/spec, qty (2 decimals),
  price (resets to the spec's on quantity), VAT code, cost. `Create Note`.
- **Side effects (verified):** "COMPLETE" with **no number and no PDF**; the credit appears in
  no read-only screen (SOPe002 type C, SERdeinvc `invtype=C`, Print Invoices, Invoices Not
  Updated, PCKs025, Approve Proformas, Customer Sales History, and on 2026-12-11 **not in
  Update Credit Notes either**).
- **Connector:** built for credits against printed invoices (`create_credit_note`; part must
  be on the invoice, qty <= invoiced); Return Goods not used.
- **Rebuild:** credit note as an invoice of type `credit` with its own number series,
  link to the original invoice line(s), optional stock return, same issue/post lifecycle.
  **M.**

### 2.18 Approve Proformas — `PCKt021`

- Lists unapproved proforma invoices (customer, proforma no/date, customer PO, items, goods,
  charges, total) with `Approve` ("Approve Invoice - Are You Sure?") and `Print`. Proformas
  belong to customers whose credit status is "5 Proforma" (pay before despatch). Parameters:
  Proforma In Use (off), Acct Status Approval, Qty Uplift %, CRM days/task for proforma
  follow-up. "NO UNAPPROVED PROFORMA INVOICES" on 2026-12-11.
- **Connector:** excluded (accounting). **Rebuild:** proforma document from a sales order,
  approval, payment received flag gating despatch. **M.**

### 2.19 Update Invoices / Update Credit Notes / Update PO Invoice to Sage — `SAGESOPs001`, `SAGESOPs008`, `SAGEpops001`

- **SAGESOPs001** ("Update Sales Invoices"): every printed, unposted invoice: invoice no,
  customer, date, **accounting period**, order, customer PO, goods, VAT, total; "Current Period
  04/2627"; tick "Only Update Where Period Matches". `Update` ("Update Sales Invoices To
  Accounts System?") posts **all** listed (all customers). After Update the page may carry
  `csvid`, and the browser downloads `masterplanspool.pl?OPT=sage&file=<csvid>`: an
  **export file for the accounting package** (format depends on parameter "Auto Update to
  Sage": N/A, Invoices, Transaction Header, Transaction Lines, XERO, QuickBooks, GLOBAL,
  CSV Header, XERO CSV; RL = **N/A**). A row opens `SAGESOPS001a` (detail).
- **SAGESOPs008**: the same for credit notes ("Update Sales Credits To Accounts System?").
  Empty on 2026-12-11.
- **SAGEpops001**: purchase invoices (from Allocate PO Invoice): invoice no, supplier, date,
  goods, VAT, **retain** flag + retention comment (hold an invoice back), `Print` and `Update`
  ("Update Purchase Invoices To Accounts System?"); parameter "PO Invs?" (N/A at RL).
- **State:** invoice PRINTED -> UPDATED (posted, period stamped). Posting feeds the sales
  history files used by sales reports.
- **Connector:** excluded (accounting, owner decision).
- **Rebuild:** an **accounting export/sync** module: batch of unposted documents by period,
  export to the accounting system (API or import file), mark posted, keep the batch and file.
  **XL** (depends on which accounting system and how; see Integrations).

### 2.20 Allocate PO Invoice — `PCKt017` (+ `PCKt017s`, `PCKt017d`)

- Supplier invoice matching: supplier, supplier invoice no, date, internal ref, due date; list
  of goods-in receipts (received date, order no, supplier advice no, product, description,
  delivered qty, price, unit, delivered value, **invoice value**, nominal code) to tick
  (`Check`), `Allocate`, `Delete` ("Clear Receipt From Allocation List?"). Parameter "PO Inv
  Match Tolerance" (0). Feeds SAGEpops001 and the Unallocated Purchase Receipts report.
- **Connector:** excluded. **Rebuild:** three-way match (PO, receipt, supplier invoice) with
  tolerance, then accounts payable export. **L.**

### 2.21 Sage Customer Details — `PCKm008` (Upload Customer To XERO)

- Accounts view of the customer: code, home/export, area, rep, **VAT code (1-5)**, currency,
  address (6 lines), country, phone, email, **credit limit**, payment days, VAT reg no,
  **"Email Invoices?"**, **credit status** (`xerostatus`: 0 Account Clear, 9 On Stop,
  5 Proforma), **Apply Delivery Charge**, **Cash Account**, delivery code, consignment
  account, delivery instructions, delivery zone, sales coordinator, classification, sector,
  enquiry source, lapsed reason, Requires FSC, blank label, OTIF, GS1 account, barcoded
  despatch, terms (`SOPm008a`, free text). Buttons to the customer's orders, specs, products,
  addresses, despatches, diary, portal, EPR.
- `Convert` = **"Upload Customer To XERO - Are You Sure?"**: pushes the customer to Xero
  (code exists in this build; RL's accounts system is Sage per staff, parameter N/A).
- **Connector:** covered by `get_customer`; Update/Convert never pressed.
- **Rebuild:** these are customer fields (owned by the customer domain doc) plus a
  "push customer to accounting" action. **S** (+ integration).

### 2.22 Customer Sales History — `SOPe011`; Orders Due Analysis — `SOPe016`; Sales Charts — `PCKp027`

- **SOPe011:** per customer list of posted documents (type, item, reference, sales order,
  customer PO, date, total, price, VAT), buttons Sales Orders / In Despatch / On Order. Empty
  because nothing posted.
- **SOPe016:** chart of sales order qty or value due, by customer, part or machine.
- **PCKp027:** top 10/15/20 customers, products or styles by sales value, margin value or
  margin % for an accounting year, cost elements selectable. Chart popup only.
- **Rebuild:** dashboard widgets over the invoice and order tables. **S** each.

### 2.23 Employee KPI — `PCKe015`

- Per old-system user between two dates: specs created, specs amended, sales order items
  created. Display and Print. **Connector:** built. **Rebuild:** a query over the audit log
  (`created_by`, `updated_by`). **S.**

### 2.24 Documents menu (customer- and supplier-facing outputs)

| Program | Label | What it produces | Side effects | Connector | Rebuild |
| --- | --- | --- | --- | --- | --- |
| PCKp004 | Quotations | Quotation PDFs (batch) | Email possible via PCKz002 | per-spec `quote_document` | template, S |
| PCKp031 | Approved Quotations (Batch) | Quotations for all approved specs | Customer documents | excluded | S |
| PCKp033 | Order Acknowledgements | Acknowledgements (batch) | Customer documents | per-order `order_acknowledgement` | S |
| PCKp005 | Board Orders (Batch) | Supplier board POs | **Marks POs printed** (locks them; Unlock Printed PO PCKs016) | excluded | S |
| PCKp045 | Board Orders (Select) | Selected board POs | Supplier documents | excluded | S |
| PCKp023 | Supplier Requests | Quote requests to suppliers | Proceed/update flow | excluded | S |
| PCKp007 | Pallet Labels | Load tags | none | built (origin/main) | M |
| SOPp016 | Print Invoices | Invoice batch | Marks printed, may email | excluded | see 2.12 |
| SOPp043 | Reprint Invoices | Invoice copies | none | excluded | S |

Other documents produced elsewhere: despatch note / bill of lading (PCKt004/PCKt009), job
sheet, pick list and drop list (trips), supplier collection sheet, balance list, manual
invoice (on Create), purchase orders (POPt001/PCKt005/PCKt016 Print), quality report (none).

### 2.25 Special Routines (every program)

| Program | Label | What it does | Danger | Connector | Rebuild |
| --- | --- | --- | --- | --- | --- |
| PCKs001 | Maintain Parameters | ~250 system settings (see 5.3) | global | excluded | settings table + admin UI, M |
| PCKs005 | Material Prices - Global Change | % change (+/-) to board prices for a material range and supplier; rounding (up/nearest/none/down to the pound); board, special or both; recost specs, raise spec versions; Print Only or Update and Print | changes every quote | excluded | bulk price tool, M |
| PCKs021 | Costing Material Prices - Global Change | Recalculates board **costing** prices as the most expensive supplier price per break; Print Only / Update | global | excluded | job/function, S |
| PCKs010 | Supplier Prices - Global Change (BIPS) | % change to bought-in supplier prices on specs; recalc sell, raise version, set Unapproved; preview list (spec, customer, ref, qty, original vs new) | global | excluded | M |
| PCKm009 | Material Import Costs | Transport cost per 1000 m2 per flute grade with currency | costing | excluded | S |
| PCKm010 | Pallet Import Costs | Cost per STD / EURO pallet, material transport per 1000 sqm by wall and flute | costing | read | S |
| PCKs008 | Spec Rate Change | Sets the **exchange rate** on the latest version of all specs (foreign-supplier board and bought-in cost) without new versions | global | excluded | M (multi-currency) |
| PCKm004 | Selling Prices - Global Change | % change to selling prices for selected customers (list of all customers with last-updated date, select all/clear), products (all / corrugated / non-corrugated), style, live/pending/stocked specs, specs raised before a date, include prospects, raise version, reason; Print Only / Update and Print | global | excluded | annual price-increase tool, M |
| PCKs004 | Delete Specifications | Delete one spec (ref + version) | destructive | excluded | soft delete, S |
| PCKs003 | Delete Board Orders | Delete old board orders with no sales order for an account range older than a date | destructive | excluded | archive job, S |
| PCKt010 | Adjust Pallet Stock | Pallet stock adjustment | stock | built | stock domain |
| PCKt012 | Transfer Spec Stock | Move free pallets between spec parts | stock | built | stock domain |
| PCKs007 | Enter Stock Take | Per stocktake sheet: original, current, counted stock, updated flag | stock | excluded | stocktake module, M |
| PCKs028 | Import Stock Take | Same, counts imported from a file | stock | excluded | M |
| PCKt019 | Transfer Customer Location Stock | Move a customer's stock between areas/locations | stock | mapped (multi-location off) | S |
| PCKs013 | Export Invoice Details | CSV of posted invoice lines by invoice or posting date | none | built (`export-invoices`) | view/CSV, S |
| PCKs011 | Export Specifications | CSV of specs, one row per quantity break | none | built | S |
| SOPs016 | Export Customer Contacts | CSV of customer + prospect contacts (email-only, accounts-without-contacts options) | none | built | S |
| PCKs023 | Export Supplier Contacts | CSV of supplier contacts | none | built | S |
| PCKs027 | Export Marketing Campaign Data | CSV of contacts by account type, sector, lapsed | none | built | S |
| PCKs016 | Unlock Printed PO | Unlocks a printed (locked) PO so it can be amended | admin | excluded | permission override, S |
| PCKs017 | Override Credit Check | Password-protected list of per-customer credit-check overrides (customer, user, date); Add/Delete | credit control | excluded | M (with approval log) |
| SOPs010 | Period End | Closes the current accounting period (2627/04 -> 2627/05), optional renumber of retained items, clearing periods (12) | global, irreversible | excluded | period close, M |
| UTLm009 | Create Accounting Calendar | Year number, start date, week 1, weeks in year, up to 13 periods with weeks each (4-4-5 or 13-period capable) | global | excluded | S |
| UTLm009a | Update Accounting Calendar | Creates the next account year (next proposed 3031) | global | excluded | S |
| UTLm001 | Users | See 2.26 | security | excluded | auth, M |
| UTLm002 | Programs | Per-program security groups, help document, portal flag | security | excluded | RBAC, M |
| PCKs020 | Archive Specifications | Archives Pending specs entered/amended before a date ("PLEASE ENSURE A BACKUP ... EVERYONE IS OUT") | bulk | excluded | archive flag, S |
| PCKs022 | Amend Specification Customer | Moves a spec to another customer | data | excluded (manual) | S |
| PCKs025 | Maintain Printed/Updated Invoices | See 2.15 | money | status read | M |
| PCKs026 | Spec Pricing Access | Per user: No Access / Sales Only to spec pricing | security | excluded | permission, S |

### 2.26 Users, security, login and sessions — `UTLm001`, `UTLm001s`, `UTLm002`, `UTLm002s`, `PCKs026`, `MASlogin`

- **Users (UTLm001):** login name, name, password, user no, companies 1-10 (multi-company
  access), **12 security groups** as ticks (IT, Director, Personnel, Sales, Accounts,
  Purchasing, Engineering, Planning, Stores, Shopfloor, Supervisor, Team Leader), max search
  results, view all menu items, default printer + "view prints immediately", non-standard menu,
  last-year data access, email address, language (English/Spanish/French/German/Dutch/
  Bespoke), default stock location, sales coordinator, **Authorise POs?**, **Authorise
  Invoices?** (approval modules, both off), disabled, last login, last auth, IP address,
  **restricted access hours** (start/end), menu edit. "Module Security" (`UTLm001s`).
- **Programs (UTLm002):** per program: description, the same 12 group ticks, "set same
  security for linked programs", help document, portal program flag. "User Security"
  (`UTLm002s`). A user sees a menu entry when they share a group with the program (inferred
  from the matching tick sets).
- **Spec Pricing Access (PCKs026):** per user (about 10 listed): No Access / Sales Only.
- **Login (verified):** `GET /` login form posts `username` + `password1` to `MASlogin.exe`;
  success returns a frameset whose JavaScript sets cookie `MasterplanCookie=<8-digit id>`; every
  program needs only that cookie. Expired/missing: "Security Violation" page
  (`MASfileerr.exe`). **No logout** (the logout link just shows the login page; the session
  survives). Every login allocates a new session id.
- **Record errors:** "File Error" page with `filename`, `filestatus`, `filestatusdesc`,
  `fileaction`, `filekey` (record not found or locked).
- **Working records belong to the user or session:** unsaved spec (key 0) per session;
  manual invoice/credit staged items per **user**. Parameters "Lock Printed PO", "Lock Spec
  Machine Details", "Lock Spec Route" exist.
- **Rebuild:** proper auth (SSO/OIDC + MFA), roles mapped from the 12 groups, fine-grained
  permissions (pricing visibility, approve invoices/POs, override credit), session timeout and
  logout, IP/time restrictions if wanted, per-user preferences (printer, page size, language,
  default location). **M.**

### 2.27 Menus

- The left menu has 9 sections, 211 entries, 192 distinct programs: Maintenance (28), Customer
  Data (8), Enquiries (27), Transactions (36), Documents (9), Reports (53), Planning (11),
  Transport (8), Special Routines (31). The same program can appear in several sections (e.g.
  Job Status). Visibility per user comes from UTLm002 groups; "View All Menu Items" and
  "Non Standard Menu" per user.
- **Rebuild:** navigation generated from the permission model; no need to copy the layout.

### 2.28 Spool, PDF and CSV mechanism

- Every print/report/export posts the screen's form with `Action=Print` (or `Export`,
  `Update` on Sage screens). The server writes a file and returns its name in a hidden field
  (`printid`, `csvid`, or a `csvflag`); the page's JavaScript then navigates to
  `masterplanspool.pl?file=<printid>` (PDF), `masterplanspool.pl?OPT=CSV&file=<name>` (CSV) or
  `masterplanspool.pl?OPT=sage&file=<name>` (accounting file).
- Some reports reuse a fixed CSV name per program (`PCKp001.csv`), overwritten by the next run.
- File names carry the company prefix and a timestamp: `RL_Invoice_<date>_<time>.pdf`,
  `RL_BillOfL_<...>.pdf`. Parameter "Document Format No" = 98 (RL's own document layouts).
- Report CSVs mix MM/DD/YY and DD/MM/YY dates, sometimes within one file; one prints the year
  as "20". Dimensions in the spec export are raw binary numbers.
- **Rebuild:** a document service: templates (HTML -> PDF), generated files stored with the
  document they belong to (S3/blob), CSV export from any view, consistent ISO dates. **M.**

### 2.29 Email, EDI and the output pop-up — `PCKz002` (and `POPt001e`)

- PCKz002 "Output Selection" opens from document screens: icons for **Print**, **Email** (to an
  address picked from a list of the record's contacts, `tableemail` x200), **EDI** (address),
  **CSV**. Choosing one posts `Action = "Email" + outputaction` (or `EDI...`, `CSV...`) back to
  the calling screen, so the **COBOL server sends the email itself**. Right-click menus on
  some screens offer the same email actions. `POPt001e` emails purchase orders.
- Automatic emails: Print Invoices / Print Invoice Batch for customers with "Email Invoices?";
  possibly the portal (parameter `portalemail`, portal off) and CRM.
- **Connector:** never used (company policy: nothing is sent to customers or anyone outside
  accounting by automation).
- **Rebuild:** an email outbox (from address per document type, templates, attachments, send
  log, bounce handling), explicit "send" actions with a preview, per-customer invoice email
  address. **M.**

---

## 3. Report catalogue

All 49 vetted reports/exports (connector key = `GET /reports/{key}`), the despatch/finance
enquiries, and the excluded print screens. "Fmt" = output the connector uses (csv = parsed
rows, pdf, both). "Recreate" says what the rebuild needs; "view" means an SQL view or query
with filters, rendered as a table with CSV/PDF export.

### 3.1 Stock

| Key | Program | Shows | Params | Fmt | Recreate |
| --- | --- | --- | --- | --- | --- |
| finished-stock | PCKp014 | Finished parts: customer, on hand, on order, available, requirements, shortage | part range, style range, customer, parts | csv/pdf | view |
| material-stock | PCKp015 | Board/materials: stock, on order, requirements, available | part range, stock board only | csv/pdf | view |
| finished-stock-valuation | PCKp016 | Finished stock valued at sell, board cost or total cost, as at a date | parts, styles, customer, value_using, as_at, locations | csv/pdf | view + as-at from stock movements |
| material-stock-valuation | PCKp017 | Board stock qty and value as at a date | parts, detailed, as_at, include | csv/pdf | view + as-at |
| material-wip-valuation | PCKp022 | Material issued to jobs still in progress | parts | pdf | view |
| minimum-stock | PCKp042 | Stocked parts below minimum (reorder list) | customer, parts, styles | csv/pdf | view + alert |
| customer-stock-retention | PCKp043 | Customer stock booked on/before a date (aged stock) | parts, styles, customer, booked_before | csv/pdf | view |
| customer-location-stock | PCKp048 | Customer stock by location and area | customer, areas, locations | csv/pdf | view |
| customer-pick-list | PCKp047 | Picking list of a customer's stock for orders due | customer, delivery address, due range, show jobs due | pdf | document template |
| customer-stock-status | PCKp052 | Customer finished stock with open orders | customer, order detail | csv/pdf | view |
| located-stock | PCKp078 | Stock by bin location (finished or raw) | type | csv/pdf | view |

### 3.2 Sales

| Key | Program | Shows | Params | Fmt | Recreate |
| --- | --- | --- | --- | --- | --- |
| order-intake | PCKp039 | Orders taken in a range, per line or by customer/style | dates, customer, detail | csv/pdf | view |
| outstanding-orders | PCKp050 | Open lines due in a range, qty to deliver | due range, order by due, part-despatched only, routing | csv/pdf | view |
| outstanding-orders-by-customer | SOPp022 | Open orders by customer with free stock or value | customer, dates, show | csv/pdf | view |
| markup-analysis | PCKp036 | Lines entered in a range: cost, sell, markup | dates, value_using | csv | view |
| sales-valuation | PCKp024 | 12 months of sales / cost / margin per customer | cost elements, year, start month, customer, rep, report, rank | csv/pdf | view over posted invoices |
| sales-by-product | PCKp028 | Sales value/volume per spec by period | cost elements, year, customer, detail | csv/pdf | view (posted) |
| customer-activity | PCKp032 | Customers by last order or next contact date | filter, when, dates, by rep, exclude do-not-contact, Sage history | csv/pdf | view |
| customer-status | PCKp055 | Accounts with credit status | not-clear only | pdf | view |
| invoice-analysis | PCKp034 | Invoices and credits: goods, tax, totals | dates, customer, summary, date used | csv/pdf | view (posted) |
| gross-profit | PCKp035 | Sales vs cost (total or material), margin and %, by month/rep/account/product | dates, rep, sequence, invoice range, date used, cost, % basis, summary | csv/pdf | view (posted); `sequence=month` crashes the old system |
| customer-sales-volume | PCKp049 | Qty and value per customer and product | dates, customer | csv/pdf | view (posted) |
| sales-comparison | PCKp068 | Period vs period by customer/rep/machine/style | two periods, analyse by, sales | csv/pdf | view (posted) |
| valuation-by-rep | PCKp051 | Sales, cost, margin per rep, period and YTD | year, period, rep, cost, % basis | csv/pdf | view (posted, accounting periods) |
| quote-conversion | PCKp019 | Quotes entered vs became orders, by customer/style/board | dates, customer, rep, analyse by | pdf | view |

### 3.3 Purchasing

| Key | Program | Shows | Params | Fmt | Recreate |
| --- | --- | --- | --- | --- | --- |
| supplier-performance | PCKp018 | PO deliveries on time / late within tolerance | supplier, due range, tolerance days | pdf | view (OTIF for suppliers) |
| outstanding-purchase-orders | PCKp025 | Open PO lines (board, outwork, bought-in, sundry) | dates, supplier, sequence, order type | csv/pdf | view |
| outstanding-supplier-quotes | PCKp026 | Supplier quote requests without reply | dates, supplier | pdf | view |
| purchase-orders-by-supplier | PCKp040 | POs placed in a range per supplier | dates, supplier, outstanding only | csv/pdf | view (year printed as "20") |
| board-receipts-by-grade | PCKp058 | Board received by grade/supplier, optional FSC | dates, supplier, grades, by FSC | csv/pdf | view |
| supplier-returns | PCKp062 | Goods returned to suppliers | dates, supplier | pdf | view |
| unallocated-purchase-receipts | PCKp066 | Receipts not matched to a supplier invoice | last receipt date | pdf | view (GRNI accrual) |

### 3.4 Production and despatch

| Key | Program | Shows | Params | Fmt | Recreate |
| --- | --- | --- | --- | --- | --- |
| production-valuation | PCKp063 | Value of production booked, by machine or WO | dates, analyse by, full crew in setup | csv/pdf | view |
| production-report | PCKp073 | Bookings: machine, job, qty, times, operator | dates | csv | view |
| downtime | PCKp075 | Downtime with reasons | dates | csv | view |
| material-conversion-efficiency | PCKp044 | Board received/issued vs used (waste/yield) | dates, analyse, report on, sequence, completed only | csv/pdf | view |
| production-efficiency | WIPp028 | Planned vs actual time and output by machine/operator | dates, machine, cost centre, sequence | pdf | view |
| weight-despatched | PCKp065 | Weight despatched per customer (style) | dates, customer, styles, summary | csv/pdf | view |
| board-volume-despatched | PCKp067 | Board area despatched per customer, optional FSC | dates, customer, by FSC | csv/pdf | view |

### 3.5 Lists

| Key | Program | Shows | Params | Fmt | Recreate |
| --- | --- | --- | --- | --- | --- |
| material-prices | PCKp001 | Board prices per supplier by break, or costing prices | material range, supplier | csv/pdf | view |
| styles | PCKp003 | Box styles with components and formula elements | style, flute | csv/pdf | view |
| spec-list | PCKp011 | Specs for a customer by status | customer, status | pdf | view |
| spec-price-list | PCKp012 | Specs with breaks and sell prices | customer, rep, dates, user, status, style, flute, flags | csv/pdf | view |
| stock-product-prices | PCKp041 | Price list of stocked products by style | styles | pdf | view / customer price list doc |

### 3.6 Exports (Special Routines)

| Key | Program | Shows | Params | Fmt | Recreate |
| --- | --- | --- | --- | --- | --- |
| export-specifications | PCKs011 | All specs, one row per quantity break | customer | csv | CSV export of view |
| export-invoices | PCKs013 | Posted invoice lines with header values | dates, date used (invoice/posting) | csv | CSV (also accounting feed) |
| export-customer-contacts | SOPs016 | Customer + prospect contacts | email only, accounts without contacts | csv | CSV |
| export-supplier-contacts | PCKs023 | Supplier contacts | none | csv | CSV |
| export-marketing-contacts | PCKs027 | Contacts for a campaign | account type, sector, lapsed only | csv | CSV / mailing-list sync |

### 3.7 Enquiry screens in this domain (on-screen tables)

| Endpoint | Program | Shows | Recreate |
| --- | --- | --- | --- |
| /delivery-requirements | SOPe017 | Lines due for despatch | view + reschedule action |
| /delivery-schedule | PCKe014 | Transport planning view | view |
| /delivery-schedule-by-day | PCKe016 | 10-day board | view |
| /collection-schedule | PCKe019 | PO lines to collect | view + status action |
| /despatch-history | SOPe018 | Despatches, on-time | view |
| /invoices-awaiting-printing | PCKm012 | Unprinted invoices with email target | view |
| /invoices-not-updated | PCKe013 | Printed, unposted invoices | view |
| /invoices | SERdeinvc | Invoice list | view |
| /employee-kpi | PCKe015 | Activity per user | audit-log query |

### 3.8 Excluded / not reports

| Program | Label | Why | Recreate |
| --- | --- | --- | --- |
| PCKp004, PCKp031 | Quotations, Approved Quotations (Batch) | Customer documents | quote template |
| PCKp033 | Order Acknowledgements | Customer document | ack template |
| PCKp005, PCKp045 | Board Orders Batch/Select | Supplier POs, marks printed | PO template |
| PCKp023 | Supplier Requests | Supplier quote requests | RFQ template |
| PCKp007 | Pallet Labels | Labels (now built) | label templates |
| SOPp016, SOPp043, PCKm012 | Print/Reprint Invoices | Marks printed, can email | invoice template + issue |
| PCKp020, PCKp021, PCKp029, PCKp030 | Stocktake sheets and valuations | Stocktake workflow | stocktake module |
| PCKp027 | Sales Charts | Chart popup only | dashboard |
| PCKp046 | Location Stock | Already `/stock` | view |
| SOPe016 | Orders Due Analysis | Chart popup | dashboard |

Recreating reports generally: one **report registry** (name, SQL view, typed parameters with
defaults, columns, formats), a generic runner (table, CSV, PDF), saved filters and scheduled
email to internal staff. Sales-history reports should read the invoice table directly (posted
or not, with a status filter), not a separate posted-history file.

---

## 4. Integrations

### 4.1 Sage (accounts) / Xero / QuickBooks

- **What the old system can post:** sales invoices (SAGESOPs001), sales credit notes
  (SAGESOPs008), purchase invoices after matching (SAGEpops001). Each run posts everything
  pending (all customers/suppliers), optionally only the current period, and stamps the
  period. Customers can be pushed to Xero (`PCKm008` Convert). A "Sage 1000 ERP Interface"
  flag exists (off).
- **How:** by parameter "Auto Update to Sage" (sales) and "PO Invs?" (purchases): N/A,
  Invoices, Transaction Header, Transaction Lines, XERO, QuickBooks, GLOBAL, CSV Header,
  XERO CSV. The update screens download an accounting file from
  `masterplanspool.pl?OPT=sage`. RL has both at **N/A**, so it is unclear whether Update
  currently produces a file, posts directly or only flags the invoices.
- **Tax codes:** customers carry a VAT code 1-5 (default on invoice lines, overridable);
  parameter "Sage Tax Codes (1 & 2)" maps codes to the accounting package (blank at RL).
  Observed rate 5% (Canadian GST) on manual invoices 700000/700001; PST handling unknown.
- **Balances:** credit limit and status live in the old system; balances and aged debt live in
  Sage only.
- **What the new app needs:** pick the accounting system first (Sage 50 Canada, Sage
  Intacct, Xero or QuickBooks Online have very different integration options: Sage 50 is
  file-import or SDK on a local machine; Xero/QBO have REST APIs with OAuth). Then build:
  customer/supplier sync (codes, tax, terms), invoice/credit/purchase-invoice posting with
  idempotency keys, period and tax mapping, a posting log, and (ideally) **pull balances and
  payment status back** so credit control can work in the new app.

### 4.2 Email

- Server-side email from document screens (PCKz002 Email, PO email `POPt001e`, right-click
  email actions) and from invoice printing for "Email Invoices?" customers.
- New app: an outbox service (SMTP, or Microsoft 365 Graph / Google if RL's mail is there),
  per-document templates, explicit send with preview, internal-only defaults, delivery log.

### 4.3 PDFs and printing

- Server-side spooling to PDF; customer documents use RL's own layouts (format 98). Users have
  a default printer and "view prints immediately".
- New app: HTML/PDF templates for invoice, credit note, bill of lading, pick list, drop list,
  pallet labels (thermal printer support, e.g. ZPL, if labels are printed on a label printer),
  quotation, acknowledgement, PO, job sheet. Stored and versioned with the record.

### 4.4 Customer portal

- Portal parameters exist (`portalinuse` off, portal menu, next request/message numbers,
  portal email); portal users `PCKm029`/`SLPm010p`; portal quote/order requests
  (`PCKt022`/`PCKt023`). Nothing in use. Accept/reject/reply may email the customer.
- New app: if wanted, a customer portal to view orders, despatches, invoices (PDF) and
  request quotes, with its own auth.

### 4.5 Maps

- Drop List print calls Google Maps for route, distance and duration; `PCKmap` shows a route
  between post codes.
- New app: Google Maps / Mapbox Directions or a route optimisation API for drop order.

### 4.6 Other integration flags (all off at RL)

Supplier EDI, Intact integration (specs/orders), Merlin integration (POs), "Integration One",
EPR (packaging extended producer responsibility), GS1 prefix and barcode labels, FSC chain of
custody (FSC in use: off).

---

## 5. Proposed data model and cross-cutting needs

### 5.1 Domain tables (suggested)

```
despatch_note        id, number (seq), customer_id, delivery_address_id, despatch_date,
                     status (draft|confirmed|cancelled), narrative, haulier, trip_id,
                     no_company_details, gross_weight, net_weight, pallets, created_by, ...
despatch_line        despatch_note_id, order_line_id, part_id, qty, pallets, complete_line
despatch_pallet      despatch_line_id, pallet_id/stock_pallet_id, qty           (stock issue)
despatch_charge      despatch_note_id, description, value, recurring

invoice              id, number (seq per type), type (invoice|credit|proforma|manual),
                     customer_id, delivery_address_id, sales_order_id?, despatch_note_id?,
                     credited_invoice_id?, invoice_date, customer_po, narrative, haulier,
                     status (draft|issued|posted|void), issued_at, issued_by, emailed_to,
                     posted_batch_id, accounting_period_id, currency, goods_total,
                     tax_total, total, return_goods (credit)
invoice_line         invoice_id, line_no, order_line_id?, part_id/description, qty, price,
                     price_per (1|1000), plussage, discount, goods_value, tax_code_id,
                     tax_rate, tax_value, cost_price, is_charge (EXTRAS/pallet/carriage)
tax_code             code (1-5), description, rate, accounting_code
accounting_period    year (e.g. 2627), period_no, start, end, closed_at
accounting_batch     id, kind (sales_inv|sales_cr|purchase_inv|customer_sync), period,
                     created_by, created_at, file_uri, external_ref, status
purchase_invoice     supplier_id, supplier_invoice_no, date, due_date, internal_ref,
                     goods, tax, total, retain, retention_comment, status, batch_id
purchase_invoice_match  purchase_invoice_id, goods_receipt_line_id, qty, value, nominal

trip                 id, number, kind (delivery|collection), depart_at, vehicle_id,
                     driver_id, status (P,X,L,R,E,D,C,Z / P,E,D,C,Z), optimised,
                     planned_pallets, planned_weight
trip_stop            trip_id, sequence (drop), order_line_id | po_line_id, qty, pallets,
                     weight_or_sqm, status
vehicle              reg, type, default_driver_id, unavailable, pallet L/W/H/total,
                     max_load_weight, max_gross_weight, height, tail_lift, rear_loading
driver               code, name, mobile
zone                 code, description, price, price_unit
delivery_code        code, description, price, price_unit
postcode_delivery    postcode, all_codes, delivery_code_id, price, price_unit, colour

label_run            order_line_id, label_format, pallets, qty_per_pallet, printed_by/at
document             id, owner_type, owner_id, kind, template_version, file_uri,
                     created_at, created_by
email_message        id, document_id?, to, cc, subject, body, status, sent_at, error
report_definition    key, title, area, view_name, params_schema, columns, formats
```

### 5.2 Number sequences

| Sequence | Current old-system behaviour | Note |
| --- | --- | --- |
| Despatch note = invoice | 500000+ shared ("Separate Desp/Invoice Nos" off) | Keep shared or split; accounting must agree. |
| Manual invoice | 700000+ | Own series. |
| Credit note | No visible number until posting (unknown) | Give credits their own series at creation. |
| Proforma | `proformano` | Unused. |
| Sales order / works order | 300000+ (works order = order no, or order no + line) | Other domain. |
| Purchase orders | 40xxx bought-in, 50xxx sundry, 70xxx board; GRNs per series | Other domain. |
| Trip | `nexttrip` 0 | Unused. |
| Spec ref | 200000+ ("Next Specification Ref") | Other domain. |
| NCR (quality) | next 3 | Other domain. |
| Label id, barcode, forme ref | parameters, unused | |

The new app needs gap-free, transaction-safe sequences for invoice/credit numbers (tax
requirement), and a migration rule to continue from the old system's last numbers.

### 5.3 System parameters worth carrying over (PCKs001, state on 2026-12-11)

On: stock system, alternate spec ref, scheduling, pallets, order outside quoted qty, flute
prefixes, multiple additional charge prices, non-corrugated job sheets, bought-in types,
divisions, restrictions in use, price bands, CRM (default 5 days), WO planning, imperial
measurements, full stock board sheets, maintain pallets, allow delivery-requirements date
update, hide styles from search, manual board entry, fix specs selling price, USA date format
(mmddyy), first die cut, imperial decimal format. Selects: board order ref default Spec/Cust
Initials, minimum job by Value, apply markup to Total Cost, spec numbers X, display costs per
Thousand, fixed costs Per Piece, material issue **Manual**, production booking **Ind
Bookings**, credit check **Warn**, show delivery address on spec, MC waste to board cost, spec
weight KGS, machine operation dates 1 day per machine, Sage update **N/A**, PO invoices
**N/A**. Additional spec charges: STEEL DIE, PRINT PLATE, ARTWORK, PACKING, CARRIAGE.
Default selling unit EAC.

Off (features the new app can skip unless the owner wants them): transport, PO transport,
portal, proforma and proforma approval, PO approval, sales invoice approval, separate
despatch/invoice numbers, customer despatch charges, multi-company, multi-factories, multi
stock locations, multi-warehouse stock, barcode labels, label ids, GS1, FSC, EPR, supplier
EDI, Sage 1000, Intact/Merlin/Integration One, lock printed PO, lock orders, PO progress,
call-offs, extended quote quantities/statuses, make board, allow invoice all on first
despatch, draft-only despatch printing.

### 5.4 Users, roles, permissions

- Roles: start from the 12 old-system groups (IT, Director, Personnel, Sales, Accounts,
  Purchasing, Engineering, Planning, Stores, Shopfloor, Supervisor, Team Leader).
- Permissions that matter in this domain: despatch, back-date a despatch, over-despatch,
  issue/print/email invoices, amend issued invoices, credit notes, post to accounting, period
  close, override credit check (password today), see prices/costs (Spec Pricing Access:
  none / sales only / full), approve POs and invoices, unlock printed POs, manage users and
  parameters.
- Per-user preferences: default printer/label printer, default stock location, sales
  coordinator link, language, page size, disabled flag, allowed hours.

### 5.5 Audit

- The old system keeps a stock audit and a booking history but no general change log that the
  connector found; Employee KPI counts created/amended records per user.
- New app: append-only audit (who, when, before/after) on every money and stock document,
  document send log, accounting batch log, login log (last login, IP are on the user today).

### 5.6 Document templates

Invoice, credit note, proforma, bill of lading/despatch note, balance list, pick list, drop
list, supplier collection sheet, pallet labels (5 customer formats + standard/basic),
quotation, acknowledgement, purchase orders (board, sundry, bought-in), supplier quote
request, job sheet. Each needs RL branding, versioning and a test render.

---

## 6. Open questions for the owner / accounting

1. **Which accounting system, exactly?** "Sage" at RL: Sage 50 Canada, Sage 300, Sage
   Intacct, or other? The old system's "Auto Update to Sage" is N/A, so how does accounting
   get invoices into Sage today (rekeyed? import file from Update Invoices? not yet at all,
   since nothing has been posted since go-live)?
2. **Where do credit notes go?** Two credits raised 2026-12-04 never got a number and are
   not in Update Credit Notes. How does accounting see and post credits? (One of them,
   44.72 against 500014, is a test over-credit that must be voided.)
3. **Tax:** which tax codes 1-5 mean what (GST 5%, PST 7%, exempt, HST for other provinces,
   zero-rated export)? Are boxes sold PST-exempt as packaging for resale? Do any customers
   need a different code per line?
4. **Invoice delivery:** which customers get emailed invoices, from what address, and does
   accounting want the new app to email invoices automatically on issue or always by hand?
5. **Invoice numbering:** keep despatch note = invoice number (500xxx) or separate them?
   Continue the 500xxx and 700xxx series after migration?
6. **Charges:** how are pallets, carriage/delivery and tooling charges invoiced today (the
   Print Invoices pallet popup, PCKt009x despatch charges, "Apply Delivery Charge" on the
   customer, delivery-code/zone/post-code prices are all 0)? What is "plussage" used for?
7. **Accounting periods:** is the fiscal year September-August (period 04/2627 in December)?
   4-4-5 or calendar months? Who runs Period End and when?
8. **Proformas and cash accounts:** are any customers "pay before despatch"? Should the new
   app block despatch for On Stop / Proforma customers, or only warn (the old system: Warn)?
9. **Transport:** does RL run its own trucks, carriers, or both? Needed: trips with
   capacity, drop order, driver app/proof of delivery, route optimisation? Collection trips
   for bought-in goods?
10. **Draft despatch notes:** does the warehouse need a pick/load step before the despatch is
    confirmed (draft -> confirm), or is shipping always done in one step?
11. **Pallet labels:** which customers need which label format (Macfarlane, Lightning, KAB
    Seating, Decoma) and are labels printed on a thermal label printer? GS1/SSCC wanted?
12. **Supplier invoices:** is PO invoice matching done in the old system or in Sage? Should the
    new app do three-way matching?
13. **Reports:** which of the 49 reports does anyone actually use? Which should be scheduled
    and emailed internally?
14. **Users and roles:** who needs pricing/cost visibility, invoice issuing, credit notes,
    period close, credit override? SSO with Microsoft 365?
15. **Balances:** should the new app pull customer balances/aged debt from accounting so
    credit control (credit limit, On Stop) can be automatic?
16. **Customer portal:** wanted at all (view invoices/despatches, re-order)?

---

## Biggest unknowns (for the rebuild plan)

- What Update Invoices actually does with "Auto Update to Sage = N/A" (file, direct post or
  flag only) and how invoices reach Sage today; nothing has been posted since go-live.
- Credit-note lifecycle: no number, invisible in every screen including the Sage update list.
- Tax code meaning and rates; whether PST applies.
- Invoice charges (pallets, carriage) and "plussage": where and when they are added.
- Trip screens' real behaviour (no trip ever existed; table markup, drop ordering, capacity
  checks unseen).
- Whether Create on a manual invoice emails "Email Invoices?" customers.
