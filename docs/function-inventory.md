# The old system function inventory

Every program on the old system's menu (211 menu entries, 192 distinct programs, as RL Packaging's user sees it), generated
by `tools/build_inventory.py` from the old-system connector's `menu_snapshot.json` and
`coverage.py`. `status` is the connector's status for that screen (built, partial,
covered_elsewhere, mapped, excluded); the note is what is known about the screen.
Functional detail and what it takes to rebuild each one live in `docs/functional/`.

| Status | Count |
| --- | ---: |
| `built` | 114 |
| `excluded` | 42 |
| `partial` | 41 |
| `mapped` | 8 |
| `covered_elsewhere` | 6 |
| **total** | **211** |


## Maintenance

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `PCKm003` | Styles | `partial` | Styles are readable through the quote lookup; style maintenance (formulas, allowances) is not opened. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm014` | Flutes | `partial` | Flute codes, descriptions and board flutes are readable (lookup PCKSERuqflutes); flute maintenance (glue flap, take-up, thickness) is not opened. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm001` | Material Prices | `partial` | Materials and their suppliers are readable (lookup and the material-prices report); price maintenance is not opened. Edits change the costing of every new quote. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm011` | Adjust Material Prices | `excluded` | Adjust Material Prices: a per-supplier price list editor (ValidateSuppCode, then that supplier's materials with GSM and 10 quantity-break prices, Update behind 'Update Prices - Are You Sure?'). Changes every new quote's board costing. Editing is excluded (owner decision 2026-12-09: master data stays read-only). The prices are readable through /materials and report material-prices. |
| `PCKm007` | Stock Board Prices | `partial` | Stock board sizes and sheet costs are readable; price maintenance is not opened. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm013` | Std Order Notes | `built` | Standard notes: the screen is titled Maintain Standard Purchase Notes; four text blocks, read by opening it (all empty on 2026-12-09). Update is never sent. |
| `PCKm006` | Prospect Details | `built` | Prospects: list, read, create, update. Convert-to-customer and Delete are never used. |
| `SLPm010` | Customer Details | `built` | Customer accounts, contacts and CRM tasks: read, create, update. |
| `PCKm008` | Sage Customer Details | `covered_elsewhere` | Sage-style layout of the customer record SLPm010 reads: address, credit limit, credit status, payment days, rep, area. No balance or aged debt (that stays in Sage). Its Terms popup (SOPm008a) is free text, empty for every customer checked. Update and Convert ('Upload Customer To XERO') are never pressed. |

## Customer Data

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `SLPm001` | Reps | `partial` | Reps and Sales Coordinators (?progtype=C) are readable (lookup SERdbreps, after Restart; no coordinators on file). Adding or renaming them is not built. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `SLPm001` | Sales Coordinators | `partial` | Reps and Sales Coordinators (?progtype=C) are readable (lookup SERdbreps, after Restart; no coordinators on file). Adding or renaming them is not built. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `SLPm002` | Areas | `partial` | Areas are readable (lookup SERdbareas); none on file on 2026-12-09. Maintenance not built. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm018` | Classification Types | `partial` | Classification types with their margin range are readable (lookup SERdbclass). Maintenance (nominal codes, margins) not built. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `SLPm003` | Market Codes | `partial` | Market codes are readable (lookup SERdbmkts); none on file on 2026-12-09. Maintenance (nominal codes) not built. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm034` | Sectors | `partial` | Sectors are readable (lookup PCKSERdbsector); none on file on 2026-12-09. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm035` | Enquiry Source | `partial` | Enquiry sources are readable (lookup PCKSERdbsource); none on file on 2026-12-09. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm036` | Lapsed Reason | `partial` | Lapsed reasons are readable (lookup PCKSERdblapsed); none on file on 2026-12-09. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |

## Maintenance

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `PCKm017` | Delivery Codes | `partial` | Delivery codes are readable (lookup SERdecarr; it cuts descriptions to 14 characters and doesn't show the delivery price). Maintenance not built. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm019` | Default Delivery Costs | `built` | Default pallet transport costs, read by opening the screen. Update is never sent. |
| `PCKm020` | Delivery Post Codes | `partial` | Delivery post codes are readable (lookup PCKSERuqpcodes). Maintenance not built. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm015` | Delivery Addresses | `built` | Customer delivery addresses: read, add, update. |
| `POPm004` | Supplier Details | `built` | Supplier accounts and contacts: read, create, update. |
| `WIPm001` | Cost Centres | `partial` | Cost centres are readable (descriptions file, record type A). Budgets and costing percentages on the maintenance screen are not. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `WIPm002` | Machines | `partial` | Machine codes and names are readable (descriptions file, record type B); speeds, crews and costs on the maintenance screen are not. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `WIPm003` | Operation Codes | `partial` | Operation codes are readable (descriptions file, record type C). Maintenance is password-protected and not built. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `WIPm007` | Outside Process Spec's | `partial` | Outside process codes are readable (lookup SERoutwork); their cost/machine details are not. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm022` | CRM Tasks | `partial` | CRM task types are readable; their maintenance is not opened. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKs014` | Lead Times | `built` | Sales and purchase lead times, read by opening the screen (both 0 on 2026-12-09). |
| `WIPm016` | Production Calendar | `built` | Production calendar, read per machine and year (year by the browser's default 'Submit Query', vetted for this screen only, then ValidateMC). Update, UpdateAll, Delete and New are never sent. |
| `STKm003` | Units | `partial` | Units are readable (lookup SERdsunits); the unit type is not. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm029` | Portal Customers | `mapped` | Customer portal users: a list of logon, name, last logon and disabled (no passwords). Empty on 2026-12-09 (the portal is off: portalinuse=N), so not built. A row opens SLPm010p, which holds the portal password: never read it. |
| `PCKm041` | Warehouses | `partial` | Warehouses are readable (lookup SERuqwhse; two on file although multi-warehouse is off). The default-warehouse flag is not. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm021` | Stock Locations | `partial` | Stock locations are readable (lookup SERuqlocn); none on file on 2026-12-09 (stock shows WHSE, which has no record). Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm030` | Pallets | `partial` | Pallet types are readable (lookup SERuqpalletsize); their weights are not. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `WIPm019` | Operators | `built` | Operators: read by stepping through the screen with Next (its lookup, descriptions file type F, lists nothing). Update and Delete are never sent. |
| `WIPm004` | Reasons | `partial` | Reason codes are readable (descriptions file, record type E); none on file on 2026-12-09. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |

## Enquiries

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `PCKt001` | Specifications | `built` | Specifications: read, quote, update, prices, notes, status. Archived specifications (?archived=Y, a separate file) through get_spec archived=true; none existed on 2026-12-09. |
| `PCKe006` | Specifications By Customer | `built` | Specifications by customer. |
| `PCKe027` | Search Specifications By Size | `built` | Specs near a size. |
| `PCKt001` | Archived Specifications | `built` | Specifications: read, quote, update, prices, notes, status. Archived specifications (?archived=Y, a separate file) through get_spec archived=true; none existed on 2026-12-09. |
| `PCKe021` | Forme List | `built` | Cutting dies. |
| `PCKe022` | Stereo List | `built` | Print plates. |
| `PCKe023` | Samples List | `built` | Samples (no data on this system). |
| `PCKe002` | Outstanding Job Sheets | `built` | Jobs whose sheet is not printed. |
| `PCKe003` | Job Status | `built` | Job status. |
| `PCKe004` | Orders by Customer | `built` | Orders by customer. |
| `PCKe005` | Orders by Date | `built` | Orders by date. |
| `SOPe018` | Despatch History | `built` | Despatch history. |
| `SOPe016` | Orders Due Analysis | `mapped` | Orders Due Analysis is a chart popup with no table. |
| `SOPe017` | Delivery Requirements | `built` | Delivery requirements. |
| `SOPe011` | Customer Sales History | `mapped` | Customer sales history showed no rows for any customer (re-checked 2026-12-09 for WF0001, RAD001 and ZZTEST: still none, and nothing had been posted to Sage yet); probably lists only invoices posted to Sage. Re-check after a posting. |
| `PCKe010` | Customer Order History By Spec | `built` | Order history by spec (sell vs cost). |
| `SOPe002` | Invoice/Credit Notes | `built` | Invoices and one invoice. |
| `PCKe013` | Invoices Not Updated | `built` | Invoices not posted to Sage. |
| `PCKe007` | P/Orders by Supplier | `built` | Purchase orders by supplier. |
| `PCKe009` | Board Shortages | `built` | Board shortages. |
| `PCKp046` | Location Stock | `built` | Location stock (on-screen table). |
| `PCKe008d` | My CRM | `built` | My CRM: its task table is /crm-tasks; its spec table is the user's own Unapproved specs (/specs-awaiting-approval lists them all). |
| `PCKe011` | PO Progress Chase List | `mapped` | PO Progress Chase List reports 'not in use' on this system. |
| `PCKe026` | Production Plan | `built` | Production plan. |
| `PCKe012` | Works Order Plan | `built` | Works order plan by day. |
| `PCKt020x` | Works Order Plan by MC | `built` | Plan by planning resource. |
| `PCKe015` | Employee KPI | `built` | Employee KPI. |

## Transactions

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `PCKt001` | Specifications | `built` | Specifications: read, quote, update, prices, notes, status. Archived specifications (?archived=Y, a separate file) through get_spec archived=true; none existed on 2026-12-09. |
| `PCKt015` | Approve Prices | `built` | Approve prices. |
| `PCKt024` | Job Status | `built` | Job status and routing: read, reschedule, complete operations and jobs, move, add and delete operations, job sheet. Works order Delete/Cancel are hidden and never used. |
| `PCKt037` | Shopfloor Data Collection | `partial` | The work-to list is readable. Its run screen (PCKt037a) is used for time recording (start_run / stop_run: setup, production and downtime timers kept by the API, Stop books the hours) and its Bookings panel (book_production with waste_qty). The material and quality panels, Cancel, Print and Docs are never used. |
| `PCKt011` | Issue Material | `built` | Issue material to a job (shared board: needs confirm_shared_stock). No undo: no negative issue or return exists. Utilise WIP Stock and Replace Material are not used. |
| `PCKt003` | Production Bookings | `built` | Production bookings (no labels, no material issue). Waste goes through PCKt037a. |
| `PCKt036` | Bookings By Machine | `built` | Jobs by machine (read). |
| `PCKt033` | Batch Production Bookings | `excluded` | Batch production bookings: every customer's jobs at once. |
| `PCKt035` | Quality Reporting | `built` | Quality reports: list, read, create. Amend and delete are never used (the screen swaps day and year on reopen). |
| `PCKt030` | Batch Order Entry | `covered_elsewhere` | Batch order entry. |
| `PCKt014` | Sales Order | `built` | Sales orders: read, amend header and lines, add and delete lines, acknowledgement. |
| `PCKt018` | Back to Back Order | `partial` | Back-to-back order: header and items create the sales order and its supplier PO together (bought-in specs only). Amending an item (PCKt018a with storekey) and back-to-back despatches (PCKt018b/bc/bd) are not built; Prt Ackn, Prt PO and Labels are never pressed. |
| `PCKt004` | Despatch Order | `built` | Despatch one order line (raises its invoice); despatch note PDF. |
| `PCKt009` | Despatch By Customer | `built` | Despatch several lines of one customer (one delivery address) on one note and invoice. Balance notes, extra charges and pallet ids are not used. |
| `PCKt027` | Draft Despatch | `mapped` | Draft despatch notes: the PCKt009 screen saving a draft instead. Unused (no unconfirmed drafts on 2026-12-09) and no screen deletes a draft, so not built. |
| `PCKt028` | Confirm Draft Despatch | `mapped` | Confirm a draft note: reopens PCKt009 on the draft, so the despatch itself is despatch_customer_lines. Not built with PCKt027. |
| `PCKt031` | Balance List | `excluded` | Balance list: its only action prints a balance list. |
| `PCKt021` | Approve Proformas | `excluded` | Approve proformas (lists unapproved proforma invoices with Approve and Print). Owner decision 2026-12-09: stays with accounting. |
| `SOPp016` | Print Invoice Batch | `excluded` | Print invoices: marks invoices printed and can email customers. Owner decision 2026-12-09: stays with accounting. |
| `PCKm012` | Print Invoices | `partial` | Invoices waiting to be printed are readable. Printing is excluded (owner decision 2026-12-09: stays with accounting). |
| `PCKt007` | Create Manual Invoice | `partial` | Invoice-only manual invoices are built. Manual invoices with a despatch are not. The 'Prt Invoice' reprint is excluded (owner decision 2026-12-09: stays with accounting). |
| `SAGESOPs001` | Update Invoices | `excluded` | Update invoices to Sage: posts every customer's invoices. Owner decision 2026-12-09: stays with accounting. |
| `PCKt013` | Create Manual Credit | `partial` | Credit notes against a printed invoice are built; returning goods to stock is not. New credit notes get no number and no read-only screen lists them: /invoices with credit_notes=true (SERdeinvc invtype C) still had none on 2026-12-09, after two were raised on 2026-12-04. |
| `SAGESOPs008` | Update Credit Notes | `excluded` | Update credit notes to Sage. Owner decision 2026-12-09: stays with accounting. |
| `PCKt005` | Board Stock Orders | `partial` | Board purchase orders (70xxx, items on PCKt005a): raise a stock board order of existing board stock parts, amend a board line (sheets, price per 1000 ft², due date); job board is raised with create_order's board_order. New sheet sizes (grade + size) are not built: the grade must be one the supplier supplies and ZZTEST supplies none, so the path couldn't be tried. Print and Delete are never used. |
| `PCKt016` | Stocked Products Purchase Orders | `built` | Stocked-product purchase orders (40xxx, bought-in spec parts): create, amend a line (quantity, price, due date). Print Order, Complete and Delete are never used. |
| `POPt001` | Sundry Purchase Orders | `built` | Sundry purchase orders: create, amend a line. Never printed or emailed. |
| `PCKt029` | Receive Orders By Supplier | `covered_elsewhere` | Receive orders by supplier (by due date). |
| `PCKt006` | Receive Orders | `built` | Goods-in (PCKt006a): non-stocked lines, and stocked lines (board, stocked products) into stock on pallets. The total-pallets and stock-location variants of the form are refused (both off here). Reversing a GRN (Delete) is not built. |
| `PCKt025` | Receive Orders By Supplier | `covered_elsewhere` | Receive orders by supplier. |
| `PCKt008` | PO Order Book | `built` | PO order book. |
| `PCKt017` | Allocate PO Invoice | `excluded` | Allocate PO invoice (supplier invoice matching): allocations are posted to Sage for every supplier at once. Owner decision 2026-12-09: stays with accounting. |
| `SAGEpops001` | Update PO Invoice to Sage | `excluded` | Update PO invoices to Sage. Owner decision 2026-12-09: stays with accounting. |
| `PCKt020` | Works Order Plan | `partial` | The board is readable (same rows as /works-order-plan). Update re-saves the whole factory plan for every customer, so run order is not writable; day moves use set_planned_date. Its Arrears button opens PCKt020c (Reschedule Works Order Arrears) with Action=Extract: that screen's Update reschedules every listed job and posts no job list, so Extract keeps the list on the server; not used (machine-jobs shows arrears per machine). |
| `PCKt022` | Customer Quote Requests | `partial` | Portal quote requests are readable. Accept, reject and reply may notify the customer. |
| `PCKt023` | Customer Order Requests | `partial` | Portal order requests are readable. Accept, reject and reply may notify the customer. |

## Documents

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `PCKp004` | Quotations | `covered_elsewhere` | Quotations (batch). |
| `PCKp031` | Approved Quotations (Batch) | `excluded` | Approved quotations (batch): customer documents. |
| `PCKp033` | Order Acknowledgements | `covered_elsewhere` | Order acknowledgements (batch). |
| `PCKp005` | Board Orders (Batch) | `excluded` | Board orders (batch): prints supplier POs and marks them printed. |
| `PCKp045` | Board Orders (Select) | `excluded` | Board orders (select): prints supplier POs. |
| `PCKp023` | Supplier Requests | `excluded` | Supplier requests: prints quote requests for suppliers. |
| `PCKp007` | Pallet Labels | `excluded` | Pallet labels. |
| `SOPp016` | Print Invoices | `excluded` | Print invoices: marks invoices printed and can email customers. Owner decision 2026-12-09: stays with accounting. |
| `SOPp043` | Reprint Invoices | `excluded` | Reprint invoices: customer documents. Owner decision 2026-12-09: stays with accounting. |

## Reports

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `PCKp003` | Styles | `built` | Styles |
| `PCKp001` | Material Prices | `built` | Material Prices |
| `PCKp011` | Specification List | `built` | Specification List |
| `PCKp012` | Spec Price List | `built` | Spec Price List |
| `PCKp041` | Stock Product Prices | `built` | Stock Product Prices |
| `PCKe002` | Outstanding Job Sheets | `built` | Jobs whose sheet is not printed. |
| `PCKe003` | Job Status | `built` | Job status. |
| `PCKp039` | Order Intake by Customer | `built` | Order Intake by Customer |
| `SOPe016` | Orders Due Analysis | `mapped` | Orders Due Analysis is a chart popup with no table. |
| `PCKp050` | Outstanding Orders | `built` | Outstanding Orders |
| `SOPp022` | Outst Orders by Customer | `built` | Outstanding Orders by Customer |
| `PCKp036` | Sales Order Markup Analysis | `built` | Sales Order Markup Analysis |
| `SOPe017` | Delivery Requirements | `built` | Delivery requirements. |
| `PCKp026` | Outstanding Supp Quotes | `built` | Outstanding Supplier Quotes |
| `PCKp040` | P/Orders By Supplier | `built` | P/Orders By Supplier |
| `PCKp025` | Outstanding P/Orders | `built` | Outstanding P/Orders |
| `PCKp018` | P/O Supplier Performance | `built` | P/O Supplier Performance |
| `PCKp058` | Board Order Receipts By Grade | `built` | Board Order Receipts By Grade |
| `PCKp014` | Finished Parts Stock List | `built` | Finished Parts Stock List |
| `PCKp042` | Minimum Stock List | `built` | Minimum Stock List |
| `PCKp043` | Customer Stock Retention | `built` | Customer Stock Retention |
| `PCKp048` | Customer Location Stock | `built` | Customer Location Stock |
| `PCKp078` | Located Stock | `built` | Located Stock |
| `PCKp047` | Customer Pick List | `built` | Customer Pick List |
| `PCKp052` | Customer Stock Status | `built` | Customer Stock Status |
| `PCKp044` | Material Conversion Efficiency | `built` | Material Conversion Efficiency |
| `PCKp015` | Material Stock List | `built` | Material Stock List |
| `PCKp016` | Finished Parts Stock Valuation | `built` | Finished Parts Stock Valuation |
| `PCKp017` | Material Stock Valuation | `built` | Material Stock Valuation |
| `PCKp022` | Material WIP Stock Valuation | `built` | Material WIP Stock Valuation |
| `PCKp020` | Finished Parts Stocktake | `excluded` | Finished parts stocktake sheets (stocktake workflow). Owner decision 2026-12-09: stocktakes stay manual. |
| `PCKp029` | Finished Parts Stocktake Valuation | `excluded` | Finished parts stocktake valuation (needs a stocktake sheet). Owner decision 2026-12-09: stocktakes stay manual. |
| `PCKp030` | Material Stocktake Valuation | `excluded` | Material stocktake valuation (needs a stocktake sheet). Owner decision 2026-12-09: stocktakes stay manual. |
| `PCKp021` | Material Stocktake | `excluded` | Material stocktake sheets (stocktake workflow). Owner decision 2026-12-09: stocktakes stay manual. |
| `PCKp024` | Sales/Cost Valuation | `built` | Sales/Cost Valuation |
| `PCKp028` | Sales Valuation By Product | `built` | Sales Valuation By Product |
| `PCKp027` | Sales Charts | `excluded` | Sales charts: a chart popup with no printable or CSV output. |
| `PCKp032` | Customer Activity | `built` | Customer Activity |
| `PCKp055` | Customer Status | `built` | Customer Status |
| `PCKp034` | Invoice Analysis | `built` | Invoice Analysis |
| `PCKp035` | Gross Profit Analysis | `built` | Gross Profit Analysis |
| `PCKp049` | Customer Sales Volume | `built` | Customer Sales Volume |
| `PCKp068` | Sales Comparison | `built` | Sales Comparison |
| `PCKp051` | Valuation By Rep | `built` | Valuation By Rep |
| `PCKp062` | Supplier Returns | `built` | Supplier Returns |
| `WIPp028` | Production Efficiency | `built` | Production Efficiency |
| `PCKp019` | Quote Conversion Analysis | `built` | Quote Conversion Analysis |
| `PCKp063` | Production Valuation | `built` | Production Valuation |
| `PCKp073` | Production Report | `built` | Production Report |
| `PCKp075` | Downtime Report | `built` | Downtime Report |
| `PCKp065` | Weight Despatched | `built` | Weight Despatched |
| `PCKp067` | Board Volume Despatched | `built` | Board Volume Despatched |
| `PCKp066` | Unallocated Purchase Receipts | `built` | Unallocated Purchase Receipts |

## Planning

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `WIPm002` | Maintain Machines | `partial` | Machine codes and names are readable (descriptions file, record type B); speeds, crews and costs on the maintenance screen are not. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `WIPm019` | Maintain Operators | `built` | Operators: read by stepping through the screen with Next (its lookup, descriptions file type F, lists nothing). Update and Delete are never sent. |
| `WIPm004` | Maintain Reasons | `partial` | Reason codes are readable (descriptions file, record type E); none on file on 2026-12-09. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `WIPm016` | Maintain Prod Calendar | `built` | Production calendar, read per machine and year (year by the browser's default 'Submit Query', vetted for this screen only, then ValidateMC). Update, UpdateAll, Delete and New are never sent. |
| `PCKe026` | Production Planning | `built` | Production plan. |
| `PCKt024` | Job Status | `built` | Job status and routing: read, reschedule, complete operations and jobs, move, add and delete operations, job sheet. Works order Delete/Cancel are hidden and never used. |
| `PCKt036` | Jobs By Machine | `built` | Jobs by machine (read). |
| `PCKt020` | Works Order Plan | `partial` | The board is readable (same rows as /works-order-plan). Update re-saves the whole factory plan for every customer, so run order is not writable; day moves use set_planned_date. Its Arrears button opens PCKt020c (Reschedule Works Order Arrears) with Action=Extract: that screen's Update reschedules every listed job and posts no job list, so Extract keeps the list on the server; not used (machine-jobs shows arrears per machine). |
| `PCKt020x` | Machine View | `built` | Plan by planning resource. |
| `PCKp073` | Production Report | `built` | Production Report |
| `PCKp075` | Downtime Report | `built` | Downtime Report |

## Transport

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `PCKm025` | Maintain Drivers | `built` | Drivers (code, name, mobile) are readable (lookup PCKSERtddrivers). |
| `PCKm026` | Maintain Vehicles | `partial` | Vehicles are readable (lookup PCKSERtdvehicles); capacities and default driver are not. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm027` | Maintain Zones | `partial` | Delivery zones are readable (lookup PCKSERtdzones); zone prices are not. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKe014` | Delivery Schedule | `built` | Delivery schedule (zones, trips, stock). |
| `PCKe016` | Delivery Schedule By Day | `built` | Deliveries day by day. |
| `PCKm028` | Delivery Trips | `partial` | Delivery trips: list, one trip with its drops, an order's trips (read). No trip existed on 2026-12-09 (transport module off: transportinuse=N), so rows are read by heading, unverified. Writes mapped, not built (writes/trips.py): create (Add, Update), add lines (PCKm028s UpdateTrip posts every row), remove (Delete), reorder drops, status, Complete. Never: PickList/Print, despatch by trip (PCKt009, invoices). The owner wants transport (2026-12-09); build trip writes once the module is on and one real trip exists. |
| `PCKe019` | Collection Schedule | `built` | Collection schedule. |
| `PCKm031` | Collection Trips | `partial` | Collection trips: list and one trip (read), as PCKm028, also unverified. Writes mapped (PCKm031s: due range, Filter, per-row trip, UpdateTrip), not built. Never: Print, SupplierSheet, goods-in from the trip (PCKt006). The owner wants transport (2026-12-09); build trip writes once the module is on and one real trip exists. |

## Special Routines

| Program | Menu label | Connector status | Notes |
| --- | --- | --- | --- |
| `PCKs001` | Maintain Parameters | `excluded` | System parameters. |
| `PCKs005` | Material Prices - Global Change | `excluded` | Material prices: global change. |
| `PCKs021` | Costing Material Prices - Global Change | `excluded` | Costing material prices: global change. |
| `PCKs010` | Supplier Prices - Global Change | `excluded` | Supplier prices: global change. |
| `PCKm009` | Material Import Costs | `excluded` | Set Material Transport Costs (per flute grade, per 1000 m2). Its only actions are Validate (the Enter key) and Update. Validate for B, C and an unknown flute returned the form unchanged (0.00 GBP, no message) and the cost field stays hidden, so there is nothing to read. Not built. Editing is excluded (owner decision 2026-12-09: master data stays read-only). |
| `PCKm010` | Pallet Import Costs | `built` | Material/pallet transport costs, read by opening the screen. Update is never sent. |
| `PCKs008` | Spec Rate Change | `excluded` | Spec rate change (global). |
| `PCKm004` | Selling Prices - Global Change | `excluded` | Selling prices: global change. |
| `PCKs004` | Delete Specifications | `excluded` | Delete specifications (bulk). |
| `PCKs003` | Delete Board Orders | `excluded` | Delete board orders (bulk). |
| `PCKt010` | Adjust Pallet Stock | `built` | Adjust pallet stock: finished, bought-in and board pallets (shared stock needs confirm_shared_stock). Clear is never pressed. |
| `PCKt012` | Transfer Spec Stock | `built` | Transfer spec stock (free pallets only). |
| `PCKs007` | Enter Stock Take | `excluded` | Enter stock take. Owner decision 2026-12-09: stocktakes stay manual. |
| `PCKs028` | Import Stock Take | `excluded` | Import stock take. Owner decision 2026-12-09: stocktakes stay manual. |
| `PCKt019` | Transfer Customer Location Stock | `mapped` | Transfer customer location stock: needs a second location; the location and area lookups are empty and multi-location stock is off (re-checked 2026-12-09). |
| `PCKs013` | Export Invoice Details | `built` | Export invoice details (CSV). Vetted: no 'exported' flag; reads posted invoices, so no rows until accounting posts to Sage. |
| `PCKs011` | Export Specifications | `built` | Export specifications (CSV, one row per quantity break). Vetted: no 'exported' flag. |
| `SOPs016` | Export Customer Contacts | `built` | Export customer and prospect contacts (CSV). |
| `PCKs023` | Export Supplier Contacts | `built` | Export supplier contacts (CSV). |
| `PCKs027` | Export Marketing Campaign Data | `built` | Export marketing campaign contacts (CSV). No rows on 2026-12-09. |
| `PCKs016` | Unlock Printed PO | `excluded` | Unlock printed PO (admin fix-up). |
| `PCKs017` | Override Credit Check | `excluded` | Override credit check: password-protected, a credit-control decision. Owner decision 2026-12-09: stays manual. |
| `SOPs010` | Period End | `excluded` | Period end. |
| `UTLm009` | Create Accounting Calendar | `excluded` | Create accounting calendar. |
| `UTLm009a` | Update Accounting Calendar | `excluded` | Update accounting calendar. |
| `UTLm001` | Users | `excluded` | Users. |
| `UTLm002` | Programs | `excluded` | Programs (menu and access setup). |
| `PCKs020` | Archive Specifications | `excluded` | Archive specifications (bulk). |
| `PCKs022` | Amend Specification Customer | `excluded` | Amend specification customer (moves a spec to another customer). Owner decision 2026-12-09: stays manual. |
| `PCKs025` | Maintain Printed/Updated Invoices | `partial` | Invoice print/post status, tax codes and cost prices are readable; every other action edits the invoice. |
| `PCKs026` | Spec Pricing Access | `excluded` | Spec pricing access (access control). |
