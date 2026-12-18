# 02. Production and planning

Functional record of the old system's factory side: works orders (jobs), their routing, job
sheets, material issue, production bookings and waste, the shop-floor run screen, the
planning boards, machines and their set-up, the calendars and the production reports. It
says what a replacement has to build. Written 2026-12-11 for the RL Packaging rebuild.

**Sources.** The old-system connector repository on `origin/main` (`AGENTS.md` sections
"Machines", "Jobs", "Job routing", "Production bookings", "Quality reports", "Stock moves";
module docstrings in `writes/{jobs,bookings,shopfloor,quality,stock,production_calendar,
order_extras,spec_pricing,pallet_labels}.py`, `screens/{production,planning,machines}.py`,
`machines.py`, `reports/definitions.py`, `reference/tables.py`, `subscreens.py`,
`coverage.py`, `screen_snapshot.json`, `menu_snapshot.json`, `docs/COVERAGE.md`).
Also read-only opens of the live system on 2026-12-11: `WIPm002` with `ValidateMC` for every
machine, `WIPm002a/r/w`, `PCKm023` with `ValidateYear`, the planning board `PCKt020`, the
Production Plan `PCKe026`, the work-to list `PCKt037`, and the job screen `PCKt001ej` and run
screen `PCKt037a` for ZZTEST works order 300198. Nothing was pressed except
`Display`/`Refresh`/`Validate*`. Field inventories: `docs/screens/{PCKt001ej,PCKt037,PCKt037a,
PCKt020,PCKe026,PCKm023,WIPm016}.md` (and `WIPm001`, `WIPm002`, `PCKt001dr`, written by the
sales research).

**How sure each statement is.** Unmarked statements were verified live by the connector
project (usually on test customer `ZZTEST`) or read on 2026-12-11. **[inferred]** means we
worked it out from field names, labels, prompts, script or a few data points and never ran
it. **[unknown]** means nobody has seen it.

---

## 1. Domain overview

### 1.1 The life of a job

```
Spec (design)                 Sales order line              Works order (job) = "WO"
  process route  ──copied──►  created by Create Order  ──►   number = sales order (line 1)
  (PCKt001dr)                 (PCKt001eb, order type          or SO + 2-digit line (30014602)
                              "sales and works")              operations 10 ISM, 20.., 90 BTS
                                                              planned dates from the calendar
        │
        ▼
Job sheet printed (PCKt001ej Print)  ── marks "Printed On mm/dd/yy", loads ISM + first machine op
        │
        ▼
Issue Material (PCKt011)      board pallets → job; books the ISM operation; stock audit "RM ISS"
        │
        ▼
Operation 20 on machine A     Production Bookings (PCKt003) or run screen (PCKt037a)
   bookings (good qty)        ─► booked qty up, next operation LOADED by that qty
   waste (run screen only)    ─► "Total Scrapped Qty" up, outstanding down
   time (run screen timers)   ─► setup / run / down hours on the operation
        │
        ▼
Operation 30 on machine B     same; ... ; booking the LAST machine operation also books
        │                     Book To Stock and puts a pallet of finished stock on the order
        ▼
Operation 90 BTS (Book To Stock) finished stock on pallets for the order → despatch (domain 04)
        │
        ▼
Operations ticked complete (CompleteOpn) ; works order Complete (or closed with the order)
```

- A **works order** belongs to one sales order line. Its number is the sales order number
  for line 1 and sales order + 2-digit line for later lines (300146 line 2 = `30014602`).
  RL's works orders are always batch 1 (`batchno`). Stock jobs show customer `STOCK` on the
  plans.
- Its **routing** is a list of **operations**: sequence (10, 20, ...), machine (3-character
  code), operation code (PRI, GLU, ...), planned date, planned / loaded / booked quantity,
  material issue date, last booking date, completion tick and a **WIP key**
  (`0100300198001B020` = `01` + works order (8 digits) + batch `001` + `B` + sequence
  (3 digits)). Two pseudo-machines bracket every route: **ISM** (Issue Material, first) and
  **BTS** (Book To Stock, last, seq 90).
- The routing is **copied from the spec's process route** when the order is created. Later
  changes to the spec's route do not touch existing jobs, and job routing changes do not
  touch the spec (except via "Set Spec Route As Per Order", never used).
- **Planning** is per machine and day. Each operation has one planned date; the planning
  boards show how many hours each day/resource carries; run order within a day is a
  per-machine sequence number set by drag and drop on the Works Order Plan board.
- **There is no live machine state** in the old system. The run screen's Start buttons do not
  store anything; only Stop writes a time booking. The connector keeps running timers
  itself (Redis).

### 1.2 What staff actually use (evidence, 2026-12)

- Job sheets are printed and jobs are planned: 76 production-plan rows Nov 2026-Mar 2027;
  most first operations are planned on the due date or the working day before.
- Bookings are rarely entered as work happens: on 2026-12-04 `booked_qty` was 0 on every
  machine-jobs row.
- Reason codes (downtime) are empty, cost centres hold one entry (`DEF`), alternate
  machines and the per-size rate/waste tables are empty, outside processes hold one (`OP1`
  Digital Printing). Production Calendar and Resource Calendar are both set up.
- Transport, multi-warehouse and multi-location stock are off.

---

## 2. Functions and screens

Each entry: programs and menu label; what it does; entities and key fields; rules and state;
side effects; traps; connector coverage; **rebuild** (what to build, complexity S/M/L/XL).

### 2.1 Works order creation (from the sales order)

- **Programs.** Create Order `PCKt001eb` (manufactured specs, types B and X), from the spec's
  Orders screen; Add Stock Item on an existing order (no works order); Back-to-back
  `PCKt018` / `PCKt001ebp` (bought-in, no works order). See domain 01/03 for the sales side.
- **What it does.** With order type `sales_and_works` (default) one Update creates the sales
  order line **and** the works order, copying the spec's process route, planned quantity =
  line quantity, and planned dates [inferred rule, see section 3]. It can also raise the
  job's board PO (`board_order` section; domain 03).
- **Rules.** Unapproved specs are refused ("SPEC UNAPPROVED"). A line added later with "Add
  Stock Item" gets **no works order and no board PO** (verified 300137/02). Deleting a line
  unlinks (not deletes) its works order; re-adding the same part to the same order and line
  re-attaches the old operations with their old quantities (300144, 300137).
- **State on creation.** Status "Job Sheet Not Printed". On ZZTEST 300198 (created
  2026-12-10, not printed) the ISM operation already read loaded 1000 = order quantity and
  op 20 loaded 0 [observed once; the documented rule says the print loads ISM].
- **Coverage.** `create_order`, `add_order_line`, `delete_order_line`.
- **Rebuild.** Job generation from an order line: copy route, compute planned quantities and
  dates, number the job. **M**.

### 2.2 Spec process route (the job template)

- **Programs.** Pricing > Process `PCKt001dr` (route list), `PCKt001dra` (one operation),
  `PCKt001drb` (cost split per break: labour, overheads, outwork, minimum-order penalty).
- **Fields.** Per operation: `opnseq`, `mc`, `opncode`, setup (`setuphrs`/`setupmins`, hidden
  `opnsetup` hours), `runspeed` (blanks per hour), `nooperators` (crew), cost centre,
  `opntime1..10` (run hours per quantity break), `opncost1..10`; outside process tick,
  description and price per unit; `lockroute` (hidden at RL); `lockdown=Y` makes setup,
  speed and crew read-only.
- **Rules.** `ValidateMC` fills the machine's standard operation code, cost centre, setup,
  speed and crew from Maintain Machines. A board outside the machine's size limits answers
  "Outside machine tolerances, use X?" (`altmc`) offering an alternate machine;
  "Ignore Dimensions Check" (`ignorecheck`) overrides. The route is part of the spec's
  working copy and is saved, recosted, with the spec; approved sell prices are kept, so
  markup moves.
- **Calculation (verified on spec 200257, 2026-12-11).**
  `run_hours = quantity / run_speed` (500 / 1250 = 0.4 h).
  `operation_cost = (setup_hours + run_hours x crew) x labour_rate`:
  JMP 500: (0.5 + 0.4 x 2) x 88 = 114.40; GL1 1000: (0.8333 + 2 x 3) x 70 = 478.33. Setup
  is costed for one person (the Production Valuation report has a "full crew in setup"
  option). Variable and fixed overhead rates exist on the machine (all 0 at RL).
- **Coverage.** `spec_prices` (read), `update_spec_route`.
- **Rebuild.** Route editor on the spec with machine defaults, tolerance check, costing per
  quantity break. **M** (costing belongs to domain 01; the route data model is shared).

### 2.3 Job Status / the works order screen

- **Programs.** Job Status `PCKt024` (menu: Transactions and Planning) asks for the works
  order (`ValidateOrder` fills `storekey` = spec + version + order + line), then opens
  `PCKt001ej` (the job). Also reached from the spec's Orders screen and the plans.
- **Shows.** Customer, spec, sizes, board, closure, delivery address, job due date,
  status text (`jobstatuslit`: "Job Sheet Not Printed", "Printed On MM/DD/YY", "Works Order
  Complete"), finished stock on the order (`orderstock`), pallet breakdown, despatches, and
  the operations table (`opnseq`, `mc`, `mcdesc`, `opncode`, `planneddate`, `plannedqty`,
  `loadedqty`, `bookedqty`, `matissdate`, `prodbookdate`, `wipkey`, completion tick image).
- **Buttons / actions.**

| Button | Action | What it does | Used by connector |
| --- | --- | --- | --- |
| Print | `Print` | Prints the job sheet PDF, marks the job printed, loads ISM + first machine op | `job_sheet` |
| (date cell) | `UpdatePlannedDate` (`storewipkey`, `newdate`) | Moves one operation's planned date; later ops cascade; snaps to working days. Only when `allowdatechange=Y` | `set_planned_date` |
| (tick cell) | `CompleteOpn` (`storewipkey`) | Toggles one operation's complete tick | `complete_operation` |
| Complete | `Complete` | Toggles the works order complete/open ("Change Order Status - Are You Sure?"). With finished stock on hand (`showstock=Y`) the prompt is "This Will Close Works Order and Clear Remaining Order Schedule" and it closes the order line | `complete_job` (refuses the stock case) |
| Add / seq click | opens `PCKt001ejx` | Routing maintenance (2.4) | `add_operation`, `set_operation_machine`, `delete_operation` |
| Notes | opens `PCKt001ejn` | Job notes (2.5) | `update_job_notes` |
| Issue | opens `PCKt011` | Issue material (2.6) | `issue_material` |
| Booking | opens `PCKt003` | Production bookings (2.7) | `book_production` |
| (issue date) | opens `PCKt001eja` | The job's material issues | `get_job` `material_issues` |
| (booking date) | opens `PCKt001ejb` | Booking history and corrections (2.8) | `get_operation_bookings`, `correct_booking` |
| Load | opens `PCKt001ejm` | Machine-hours loading chart (no data) | excluded |
| (outwork) | `PrintOutWork` | Prints the outwork PO for an outside-process operation | never used |
| Refresh | `SetSpecRoute` | "Set Spec Route As Per Order": copies the job's routing back to the spec | never used |
| Cancel | `Cancel` | "WARNING THIS WILL CLEAR ALL BOOKINGS AND RESET STOCK" + "PLEASE CONFIRM?" | hidden for the API user; never used |
| Delete | `Delete` | "WARNING THIS WILL DELETE THE WORKS ORDER" + "PLEASE CONFIRM?" | hidden for the API user; never used |

- **State machine.**
  - Job: `not printed` → (Print) → `printed` → (Complete) → `complete` ⇄ (Complete again) →
    `open`. Reopening unticks every operation. Completing with stock on hand = close the
    order line and clear its remaining schedule.
  - Operation: `planned` → `loaded` (loaded_qty > 0) → `booked` (booked_qty > 0, partial
    allowed, bookings add up) → `ticked complete`. Completion is a manual toggle,
    independent of quantities. Completed operations drop off the machine work-to lists.
  - **Bookable** = job printed, job not complete, not ISM, and loaded (BTS needs no load).
- **Traps.** The status text is the only "printed" flag; once complete, printed is unknown.
  The JS of Job Status hard-codes spec 0 (File Error), the connector passes the real values.
- **Rebuild.** Job record with status, operations, quantities, actions above, audit. **M**.

### 2.4 Job routing maintenance

- **Program.** Maintain Works Operation `PCKt001ejx` (`updatetype` A existing / C new).
- **Fields.** `opnseq`, `machine`, `opcode`, `costcentre`, `setuphrs`/`setupmins`,
  `runspeed`, `nooperators`, `stockunit`, outside process (`outsidepro` tick, outwork code
  from `SERoutwork`, `outdesc`, supplier, `outworkprice`, contractor due date
  `duedd/mm/yy`). Actions: `ValidateMC`, `ValidateOpn`, `ValidateCC`, `ValidateUnit`,
  `ValidateOutwork`, `CalcTotSpeed`, `Update`, `Delete`.
- **Rules (verified on ZZTEST 300139).** A machine move keeps the WIP key and the loaded and
  booked quantities and moves the job between the machines' work-to lists, but the
  operation takes the **new machine's standard** operation code, setup, speed and crew
  (GL1 → JMP turned GLU into PRI). **Every save re-plans the whole job's dates** (first
  move: every operation, including undated ISM/BTS, got the job's latest planned date);
  there is no option to skip it. A new operation gets its own WIP key, planned = job
  quantity, loaded 0. Out-of-tolerance machines prompt `altmc`.
- **Connector rules worth keeping.** Refuse moving/deleting operations that have bookings,
  material issued or are ticked; refuse ISM/BTS; refuse adding after a booked operation or
  where a later non-final operation is loaded; refuse deleting a loaded operation (nothing
  would load the next). Put dates back after a move (`keep_dates`), earliest first.
- **Outwork.** Sending an operation to an outside processor (with a PO printed by
  `PrintOutWork`) is mapped, never used (policy question).
- **Rebuild.** Routing editor on the job **without** the forced re-plan; outwork as a
  purchase-order link. **M**.

### 2.5 Job notes

- `PCKt001ejn`: Job Notes / Special Requirements printed on the job sheet, stored as
  30-character lines; success is the alert "UPDATED". Coverage: `update_job_notes`,
  `get_job`. **Rebuild: S** (free text, no line limit).

### 2.6 Material issue

- **Programs.** Issue Material `PCKt011` (Transactions); `PCKt001eja` (the job's issues);
  Replace Material `PCKt011a`; Utilise WIP Stock `PCKt011b`; the run screen's material
  panel (`PCKt037a`, `booktype` M).
- **Flow.** `ValidateOrder` (`worksorder`, `batchno`, `opnseq`) lists the job's materials
  (`rawmat` long name, `rawmaterial` stock code, `rawmatweight` required, already issued)
  and, for the selected one, its stock bins (`binkey`, `binweight` available,
  `issueweight` to issue; `Nextbin` pages). Typing a quantity posts `IssueWeight` (stages,
  saves nothing, enables Update); `Update` (date `issuedd/mm/yy`) saves: "ISSUE COMPLETE".
- **Effects (verified 300164).** Board pallet reduced (bin order); stock audit "Stock
  Adjustment ... Type - RM ISS , Order - 300164 001"; the job's ISM operation booked += qty
  and its issue date set. Issue rows carry material, quantity, damaged, short, PO, advice
  note, GRN, location, cost per unit.
- **Rules / traps.** No undo: the field drops a minus sign; no return screen exists. Board
  is shared stock. Once issued, the order line can't be deleted. Replace Material picks a
  substitute stock board (`NewMaterial`); Utilise WIP Stock issues a part-converted item by
  cast number / PO / label number ("DETAILS ALREADY ENTERED" when already done); both
  unused. Board issued vs boxes converted feeds Material Conversion Efficiency (waste %).
  `autoissue` (backflush on the final op) is off at RL.
- **Coverage.** `issue_material` (needs `confirm_shared_stock`).
- **Rebuild.** Issue (and **return**) material against a job, by board from its stock as one
  (several boards in one issue; the pallets are taken for staff, the job's own first, then the
  oldest), with damaged/short, substitute board, audit. **M**. See "Board is issued from its
  stock as one" in [the departures](../departures.md).

### 2.7 Production bookings

- **Program.** Production Bookings `PCKt003` (Transactions); also reached from the job and
  from Bookings By Machine.
- **Flow.** `ValidateOrder` (`worksorder`) lands on the first bookable operation
  ("WORKS DOCUMENTS HAVE NOT BEEN PRINTED" if not printed); `ValidateOrderSeq` (`opnseq`)
  picks another ("OPERATION IS NOT LOADED", "UNABLE TO BOOK ISSUE OPERATION"). `AcceptQty`
  (`acceptqty`) fills the pallet table from the standard pallet quantity (`tablenopallets`,
  `tablepalletqty`, `palletstotqty`, which must equal the quantity); `NoPallets` /
  `PalletQty` adjust it. `SplitBatch` books: "BOOKING COMPLETE".
- **Other fields.** `raisedby` (operator, 5 characters free text), `notes1/2`, `machine`,
  `location`, `opncomplete` (tick op complete), `printlabels` (on by default; spools pallet
  labels), `labeltype`, `supplierlabel`, `issuecomplete`, `stockwastedqty` ("Stock Boards
  Wasted", only with backflush; not box waste), `salesorder`/`salesitem`, warehouse
  (off). Child `PCKt003t` = the job's time bookings.
- **Effects.** The operation's booked quantity and last-booked date rise; the **next
  operation's loaded quantity rises by the same amount**. Booking BTS adds finished stock
  for the part on the order's pallets.
- **Last machine operation trap (verified 300177, 300193).** When the next operation is BTS
  (`finalopn` = "BTS"), booking the last machine operation **also books BTS and puts a
  pallet of finished stock on the order**; a separate BTS booking would double the stock,
  and BTS's booked total is then *set* to that operation's total. Ticking `opncomplete`
  there also ticks BTS and completes the works order with stock on hand (closing the
  order), so ticks go through the job screen's `CompleteOpn` instead.
- **No negative bookings** (minus sign dropped; "5-" refused as non-numeric).
- **Coverage.** `book_production` (with `idempotency_key`, `complete_operation`,
  operator resolution against `WIPm019`; waste goes through 2.10). `PCKt033` Batch
  Production Bookings (every customer's jobs on one screen) is excluded.
- **Rebuild.** Booking good quantity per operation with pallets, operator, notes,
  auto-load of the next op, auto-book-to-stock on the last op, labels optional,
  idempotent. **L** (the stock/pallet side ties into domain 03/04).

### 2.8 Booking history and corrections

- **Program.** `PCKt001ejb` (job screen booking icon; opened with the job `storekey` and the
  operation `wipkey`).
- **Rows.** `tablekey` (WIP key + booking no.), `bkdate` (MM/DD/YY), `bktime`, `bkusername`
  (login), operator, note, `bkqty` (the only editable cell). Timer (time) bookings are rows
  of quantity 0. `Quantity` ("Amend Quantity Booked?") replaces a booking's quantity;
  `Delete` (`deletekey`) is not offered to the API user.
- **Effects of an amend (verified 300177).** Moves the operation's booked quantity, the next
  operation's loaded quantity, the Production Report passes and the run screen's
  outstanding by the difference (works on ticked operations). On the last machine
  operation it also moves BTS booked/loaded and the works order's finished stock ("Stock
  Adjustment" / "Book Adjustment"), taken from the first pallet and spilling over; an
  increase with no pallet books stock on no pallet. BTS's own history rows don't follow.
  Scrapped totals and time bookings are not changed. The old system allows a reduction that
  takes the next operation's loaded below its booked (the connector refuses).
- **Coverage.** `get_operation_bookings`, `correct_booking`.
- **Rebuild.** Bookings as immutable ledger rows with reversal/correction entries and
  consistent cascades (next op load, stock). **M**.

### 2.9 Shopfloor Data Collection: work-to list

- **Program.** `PCKt037` (Transactions). `ValidateMC` (`machine`) lists the machine's work in
  **running order**: plan date, then day `sequence` (9999 = never sequenced), with works
  order, customer, spec/part, description, customer reference, required quantity, the job's
  **board**, board stock and location, board due-in. The "Required Date" column is the plan
  date on that machine. `tablekey` (plan date + day sequence + works order + operation) is
  the run screen's `worktokey`. Lists operations about three weeks ahead, not fully booked,
  not ticked. `Print` prints the list.
- **SwapMC [inferred, never pressed].** An "add order" box (`neworder`, `ValidateOrder`
  shows `neworderdets`/`newcustref`) then an Add button that confirms a server message
  (`swapmesg`) and posts `SwapMC` with `swapkey`: pulls another job's operation onto this
  machine from the shop floor. Currently classed "not_needed" in the connector; it is a
  routing write.
- **Coverage.** `/machine-work-to` (read).
- **Rebuild.** Machine work queue (tablet) ordered by plan date + sequence, with board
  readiness. **M**.

### 2.10 Shopfloor Data Collection: run screen (timers, bookings with waste, material, quality)

- **Program.** `PCKt037a` (`worktokey`, `machine`, `Action=Refresh`; "CANNOT FIND WORKS
  ORDER" if the key no longer matches after a re-plan or re-sequence).
- **Panels and fields.**
  - Header: job, spec, sizes, pallet size/qty, bundle qty, die ref and location, boxes per
    blank, job notes and requirements (read-only), docs link (`Docs`, `docsexist`).
  - Operations table (`tablemc`, planned/loaded/booked/outstanding, `startdate`,
    `tablestarttime`, `tableprodtime`, `tableendtime`).
  - **Time recording:** Start Setup (`StartSetup`), Start Production (`StartProd`),
    Downtime (reason popup → `ValidateReason`, `reasoncode`), Stop (`Stop`); hidden
    `runinprogress`, `runtype` (S/P/D), `runstarttime`/`runendtime` (`HHMMSScc`),
    `elapsedhrs`, `stophrs/mins/secs`, `timestopped`; totals `recsetup`, `recprod`,
    `recdown` (hours); `passesperhour`; operator `mcoperator` (dropdown of the 15
    operators).
  - **Bookings** (`booktype` B): `bookedqty` (onchange `BookedQty` fills pallets),
    `scrappedqty`, pallet table, `location`, `opncomplete`, `printlabels`; totals
    `totalbookedqty`, `totalplannedqty`, `totalscrappedqty`, `totaloutstandingqty`; `Update`.
    "Cancel Last Booking" (`Cancel`, uses `lastbookqty`/`lastscrapqty`/`lastloadqty`/
    `lastmatworkkey`) appears only right after a run-screen booking.
  - **Material** (`booktype` M): up to two boards (`matl1/2`, required, issued, damaged,
    short, location, stock, totals) and the swap button to `PCKt011a`.
  - **Quality** (`booktype` Q): operator initials for First off / 25% / 50% / 75% / Last off
    (`check1..5operator`, shown in `qccheck1..5`; 2-4 disabled under 21 planned; a filled
    one can't be cleared).
- **How time is recorded (verified 2026-12-09, ZZTEST 300172).** Start writes nothing: it
  returns the page with the run type and the server's time of day. **Stop writes one time
  booking** = server now - the start time the page posts back (posted end time and elapsed
  hours are ignored). The hours add to the operation's setup/run/down, a Production Report
  row (operator) and a quantity-0 booking history row. A Stop without a start time booked
  23.48 h. The server clock is UTC/UK (about 7 h ahead of Alberta), and start times carry
  no date, so runs crossing the server's midnight must be split (the connector books up to
  12 equal segments). Downtime needs a reason code; none exist and an unknown code silently
  starts nothing.
- **Waste (verified 300164).** 10 good + 2 scrapped: booked +10, scrapped total +2,
  outstanding 500 → 488, next op loaded +10, one Production Report row, no time booking, no
  stock, no labels. The run screen refuses the final operation for waste. The scrapped
  total is not on the job screen. The operator must be one of the dropdown's staff
  ("OPERATOR AS NOT BEEN SELECTED").
- **Coverage.** `start_run`, `list_runs`, `get_run`, `stop_run`, `discard_run` (timers kept
  in Redis `olb:sfdc:runs`, one open run per machine, double-stop guard);
  `book_production` with `waste_qty`. Material and quality panels: policy (not built).
- **Rebuild.** A real shop-floor app: persistent run state per machine, start/stop/pause,
  setup/production/downtime with reasons, good + waste per booking, quality checks,
  material damaged/short, operator login, offline-tolerant tablets. **L**.

### 2.11 Bookings By Machine / Jobs By Machine

- **Program.** `PCKt036` (Transactions "Bookings By Machine", Planning "Jobs By Machine";
  `ValidateMachine`, `Display`, `Print`; filter `bookedqty`). Lists operations planned on
  or before a date that are not fully booked (arrears stay on it), not ticked: required
  date, works/sales order, line, customer, customer PO and reference, spec/part, order /
  planned / loaded / booked quantity, WIP key, document link; links to Production
  Bookings, the spec and Pallet Labels.
- **Coverage.** `/machine-jobs` (adds `loaded`/`bookable`; `bookable` null on BTS).
- **Rebuild.** A filtered view of the operation table. **S**.

### 2.12 Production enquiries

| Program | Menu | Shows | Coverage | Rebuild |
| --- | --- | --- | --- | --- |
| `PCKe002` | Outstanding Job Sheets | Order lines due by a date whose job sheet isn't printed (order item, customer PO, customer, spec, reference, required date/qty); `Print`, `PrintAll` print the job sheets in bulk | `/outstanding-job-sheets` | S (+ bulk print) |
| `PCKe003` | Job Status | Jobs due by a date (`jobtype`: WIP or all uncompleted), oldest first | `/job-status` | S |
| `PCKe026` | Production Plan / Production Planning | Order lines due between dates: plan date, despatch date, customer, spec, print, closure, board grade, board supplier/due/stock, board PO, quantity, **Route** (`tableroute`, the machine route text, e.g. "JLP GL1"; the connector documents it as a delivery route, which is wrong), **Load** (`tableloaded`, a machine code: the job's current/next machine), pallets; `Avail` (material availability view), `FindOrder`, `Export`, `Print`. Hidden: a per-row note (`ordernote` → `Note`) and, when `allowdateupdate=Y` (off), a schedule date + `Update` [inferred: bulk reschedule] | `/production-plan` | M |
| `PCKe009` | Board Shortages | Jobs whose board stock + on order < need (see domain 03) | `/board-shortages` | S |
| `PCKe012` | Works Order Plan (enquiry) | The planning board read-only (2.13) | `/works-order-plan` | (with 2.13) |

### 2.13 Planning boards: Works Order Plan, Machine View, machine schedule, arrears

- **Programs.** Works Order Plan board `PCKt020` (Transactions and Planning), its read-only
  twin `PCKe012`; Machine View / Works Order Plan by MC `PCKt020x`; job popup `PCKt020a`;
  machine schedule `PCKt020b`; arrears `PCKt020c`; day popup `PCKt020m` → `PCKt020z` (day
  machine schedule) → `PCKt020za` (job start time); resource calendar `PCKm023`.
- **The board (`PCKt020`).** Plan-from date (`duedd/mm/yy`, spin arrows), 5 or 10 days
  (`plandays`), `weekends`. One table per working day (`t1`..`t10`): works order, customer,
  next machine (planning resource), outstanding quantity, hours, flags `late` (L red / O
  orange order number), `full` (C red / F orange machine), material icon (green tick = board
  in stock, red cross = short, orange/outline ticks [unknown]); per day heading the
  resource hours (`day_resource_hours`) and a load flag. Rows are dragged between and
  within days (REDIPS drag library; `rowdropped=Y` marks unsaved changes).
- **Board actions.**
  - `Update` ("Update Plan - Are You Sure?"): `GetCellValues` posts every day's ordered list
    of `orderkey`s (`table1data`..`table10data`, blank slots as `99999999`). This saves
    each job's day and the day sequence for **all customers at once**. Never used by the
    connector.
  - `WhatIf`: posts the same lists without saving [inferred: recalculates hours/flags for
    the dragged layout].
  - `WorkTo` (per day, `whichdate`): prints a works-to list for that day. `Charts` (per day):
    writes chart data and opens `charts/chart.html`. `Print` / `Export` (CSV
    `PCKt020.csv`).
  - `Machines` / `Resource`: switch the view (by machine / by resource).
  - Arrears button (`arrearsexist=Y`) → `PCKt020c?...&Action=Extract`: "Reschedule Works
    Order Arrears", listing jobs planned before the plan date; its `Update` ("Update Plan -
    Are You Sure?") moves every listed job to one date and posts no job list [inferred:
    Extract builds a server-side list]. Never opened.
  - Click an order → `PCKt020a` (job popup: notes, supplier, `UpdatePlannedDate`, `Print`).
    Click a machine → `PCKt020b` (one machine's operations for about a week from today, any
    customer, plan/due date, quantity, hours, editable **priority** = the run sequence;
    `Update` posts every row's priority; the date window in its URL is ignored). Click a
    day → `PCKt020m` → `PCKt020z` (cost centre + machine + date + 4-digit sequence + order +
    operation) → `PCKt020za` (start hours/minutes; `Update`).
  - Resource calendar link → `PCKm023` (2.16).
- **Machine View (`PCKt020x`).** One table per **planning resource** (up to 16), 10 working
  days: order, customer, planned day (MM/DD, no year), quantity, flags. Display only.
- **Coverage.** `/works-order-plan`, `/machine-plan` (reads); `set_planned_date` (day
  moves). No sequence write (it would re-save every customer's plan). `PCKt020b` mapped,
  not built.
- **Rebuild.** An interactive capacity board (day x resource, drag to day and order,
  per-machine sequence, capacity bars, late/short flags, what-if without saving, per-day
  work-to print). Saving must be per job/operation, not the whole factory. **XL**.

### 2.14 Machines

- **Program.** Maintain Machines `WIPm002` (Maintenance and Planning; `ValidateMC`,
  `ValidateCC`, `ValidateOpn`, `ValidatePlanMC`, `Update`, `Delete`); sub-screens Alternate
  Machines `WIPm002a`, Production Rate Table `WIPm002r`, Board Cost Waste Uplift
  `WIPm002w`.
- **Fields (labels in brackets).** `machine`, `desc`; `setuphrs`/`setupmins` (Setup Time);
  `prodrate` (Production Rate, units/hour) with `useunitsperhour`; `hrsperday` (Hours Per
  Day), `startdayhrs/mins` (Start Of Day), `minsperday`; `operators` (No Of Operators),
  `extraoperators` + `extraoperatorslength/width` (extra crew above a size); rates
  `labourrate`, `variablerate` (variable overheads), `fixedrate` (fixed overheads),
  `stdtoolcost`; `minordqty` / `minordpent` (minimum order quantity / penalty), `minsqm`,
  `maxordqty`; board limits `min/maxboardwidth`, `min/maxboardlength`, `min/maxpanel`,
  `min/maxchop` (each with 1/16" fraction selects), non-die-cut trims `deckletrim` /
  `choptrim`; capability ticks `diecut`, `slotter`, `slitter`, `slitscorer`, `assembler`,
  `stitcher`, `gluer`, `casemaker`, `mcprinter`, `flutefeed` (either direction);
  `maxtools`, `maxknives`, `maxrevtools`; `costcentre`, `opcode` (standard operation);
  planning: `planmachine` (Planning Master Machine), `planprimarymc` (Planning Primary
  Machine), `plansecondarymc` (highlight colour N/R/Y/G/B/O/P/U), `planseq` (Sequence),
  `mcgroup` (0 N/A, 1 Production, 2 Die Cutter, 3 Finishing), `totcapacity` +
  `capacitytype` (C linear metres chop, D linear metres deckle, Q passes), `boardwaste`
  (%), `porefcode`, `recostspecs` (Recost Spec Process Cost?), `updatefiles` (Update Route
  and Works Orders?). Hidden settings: `planninginuse=Y`, `imperial=Y`, `mcwaste=X`,
  `divsinuse=Y`.
- **Sub-screens.** Alternate machines: up to 5 (`altmc1..5`) with min/max board width each
  (stored in 1/10000 inch: 180000 = 18"). Rate table (`ratetype` B board size, piece size,
  quantity, fixed overhead) and waste uplift (`extrapcent`, percent by size/quantity): up to
  3 tables of 15 length x width → rate rows, per flute and style. **All empty at RL.**
- **RL's machines (read 2026-12-11; master data, not customer data).** All cost centre
  `DEF`, 8 hours per day on the machine record.

| Code | Description | Op | Setup | Speed /h | Crew | Labour /h | Plan master | Primary | Seq | Board W x L limits (in) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| JSP | Jumbo Small Plain | PRI | 0:30 | 2000 | 2 | 88 | | yes | 9 | 18-34 x 35-94 |
| JMP | Jumbo Medium Plain | PRI | 0:30 | 1250 | 2 | 88 | JSP | | 9 | 35-40 x 95-120 |
| JLP | Jumbo Large Plain ("Jumbo") | PRI | 1:00 | 750 | 2 | 88 | JSP | | 0 | 41-80 x 121-181 |
| ROT | Rotary | DIE | 0:45 | 2000 | 2 | 75 | | yes | 0 | 18-64 x 24-105 |
| PFB | Pioneer Flatbed | DIE | 0:30 | 200 | 2 | 75 | | yes | 7 | |
| HDC | Hand Die Cutter | DIE | 0:30 | 500 | 1 | 75 | | yes | 8 | |
| SLO | Slotter | SLO | 0:30 | 4500 | 2 | 60 | | yes | 6 | |
| GUL | Guillotine | SLS | 0:19 | 5000 | 1 | 75 | | yes | 3 | |
| GL1 | Gluer | GLU | 0:50 | 500 | 3 | 70 | | yes | 3 | |
| AOL | AOPACK Large | CAS | 0:20 | 250 | 2 | 80 | | yes | 1 | |
| AOS | AOPACK Small | CAS | 0:15 | 300 | 1 | 80 | AOL | | 2 | |
| SLI | Slitter | SLS | 0:15 | 500 | 1 | 125 | AOL | | 5 | |
| LAM | Laminator | LAM | 1:00 | 60 | 4 | 75 | | | 0 | |
| SHE | Sheeter | SHE | 0:30 | 1000 | 0 | 80 | | | 0 | |
| H04..H31 | Hand Assembly 4..31+ cells | ASS | 0 | 500 → 30 | 0 | 75 (H09: 0) | | | 0 | |
| STE/STM/STH/STV | Stripping easy..extra hard | STR | 0 | 0 | 0 | 0 | | | 0 | |
| ISM, BTS, WAR, LAB, OP1 | Issue material, book to stock, warehouse/palletise, labour only, outside digital printing | own | 0 | 0 | 0 | 0 | | | 0 | |

  Planning resources (primary machines): JSP (carries JLP and JMP), AOL (carries AOS and
  SLI), ROT, PFB, HDC, SLO, GUL, GL1. Everything else is not on the board. Machines with
  crew 0 and speed > 0 (hand assembly, sheeter) cost labour x 0 for run time [inferred from
  the formula; check].
- **Coverage.** `/machines` (codes and names); `machines.py` holds aliases ("Jumbo" = JLP;
  "AOPACK" / "Box Machine" = AOL or AOS). Editing excluded (master data read-only).
- **Rebuild.** Machine master with capabilities, limits, speeds (optionally by size/flute
  tables), crew, rates, planning resource grouping, alternates. **M**.

### 2.15 Other production set-up lists

| Program | Menu | Fields | RL data | Rebuild |
| --- | --- | --- | --- | --- |
| `WIPm001` | Cost Centres | `costcentre`, `costdesc`, `location`, `material`, `overhead`, `subcont`, `orderbudget`, `despatchesbudget`, `defaultcc`, `trinity` [unknown] | 1 (`DEF`) | S |
| `WIPm003` | Operation Codes | `opcode`, `desc`, `manutime`, `multiop`, `outprocess`, `passwordreq` + `password` (maintenance is password-protected) | 22 (ASS, BTS, CAS, DIE, GLU, HAS, ISM, LAB, LAM, OP1, PAP, PRI, PS, PSD, ROT, SHE, SLO, SLS, STG, STI, STR, WAR) | S |
| `WIPm007` (+`WIPm007l`, `WIPm007a`) | Outside Process Spec's | process `speccode`, `specdesc`, expense codes `expcode1..3`; contracts per supplier: `suppcode`, `cost`, `stockunit`, `preferred`, `blanket` | 1 (`OP1` Digital Printing) | S |
| `WIPm019` | Operators | `operatorcode`, `desc` (name) | 15 | S |
| `WIPm004` | Reasons (downtime) | `reasoncode`, `desc` | 0 (so downtime can't be recorded) | S |
| `PCKs014` | Lead times (setting) | `salesleadtime`, `purchaseleadtime` | both 0 | S |

### 2.16 Calendars

- **Production Calendar `WIPm016`** (per machine, per year; `rectype` B = per machine, A =
  per cost centre). Grid of hours per day plus a class (W weekend, R marked weekday =
  holiday/short day, X no date). `New` asks for the first Saturday of the year; `UpdateAll`
  applies one machine's calendar to all. Observed: every machine checked has 0 h on
  Mondays from December 2026, Tue-Fri 9.5 h, holidays marked. Owner (2026-12-09): plant
  closed Mondays by default, four production days, Mondays run occasionally.
- **Resource Calendar `PCKm023`** (factory-wide, per year; opened from the board). Same grid.
  Observed 2026 and 2027: **9.5 h Monday-Friday including Mondays**, no marked days. So the
  two calendars disagree [which one drives the board's capacity is unknown].
- **Effect.** `UpdatePlannedDate` snaps to the next day with machine hours (2027-01-25 Monday
  → 01-26 on GL1 and JMP). Machine records also say 8 h per day.
- **Coverage.** `get_production_calendar` (read). Editing excluded. `PCKm023`: excluded.
- **Rebuild.** One calendar model: plant default + per-machine exceptions (holidays, short
  days, overtime). **S-M**.

### 2.17 Quality reporting

- **Programs.** Quality Reporting `PCKt035` (list: `custcode`, `orderno`, `specref`,
  `department`, `keyword1`, `openonly`; `Display`, `Export`); report `PCKt035a`.
- **Report fields.** Number (8 digits, `storekey`), customer (`custcode`), spec + version,
  customer reference, supplier, order number (`orderno`; "INVALID ORDER" for every order
  tried), department (`ncrdept`: Sales, Production, Accounts, Despatch, Machines, Slow Stock,
  Job Well Done, Supplier Issues, Continuous Improvement, Purchasing, ISO), instigated date
  (`ncrdd/mm/yy`), originator, instigator, notes (`ncrnotes`), investigation
  (`ncrinvnotes`, `ncrinvby`, `invdd/mm/yy`), corrective action (`ncrcorrnotes`), action
  notes (`ncractionnotes`), review by, close date (`closedd/mm/yy`; open = not closed).
- **Traps.** Notes lose line breaks (102-character lines). Reopening swaps day and year
  (04/12/26 shows as 26/12/4), so re-saving corrupts the date; the connector never amends.
- **Separate unused module.** Generic MRP non-conformance (`WIPt009` scrap / rework /
  concession dispositions, `WIPt001*`, `WIPe012*`): policy, ask staff.
- **Coverage.** `/quality-reports`, `get_quality_report`, `create_quality_report`.
- **Rebuild.** NCR / CAPA workflow linked to job, operation, order, spec, supplier, with
  attachments and close-out. **M**.

### 2.18 Pallet labels

- `PCKp007` (Documents): labels for a job's order line; the last pallet carries the
  remainder via the pallet popup (`PCKt001eca`); at most 99 pallets per run (100 crashed
  it); one label per pallet regardless of the spec's labels per pallet. `printlabels` on
  bookings would print them too. Coverage: `pallet_labels`. **Rebuild: S** (PDF/ZPL).

### 2.19 Production reports

| Program | Report | Inputs | Output | Notes |
| --- | --- | --- | --- | --- |
| `PCKp073` | Production Report | date range | CSV | One row per job, operator and day: passes (good qty), setup / run / down hours |
| `PCKp075` | Downtime Report | date range | CSV | Downtime with reasons (empty: no reasons) |
| `WIPp028` | Production Efficiency | date range, machine/cost-centre range, sequence machine/operator | PDF | Planned vs actual time and output |
| `PCKp063` | Production Valuation | date range, by machine or works order, full crew in setup | CSV/PDF | Value of production booked |
| `PCKp044` | Material Conversion Efficiency | date range, received/issued, first/last machine, sequence, completed only | CSV/PDF | Waste % = board issued vs converted |
| `PCKp022` | Material WIP Stock Valuation | part range | PDF | Value of material issued to open jobs |

All run through Print (spool file only). Coverage: `run_report`. **Rebuild:** these become
queries over bookings, issues and costs. **M** in total.

### 2.20 Generic MRP shop-floor modules (unused)

`WIPe008`/`WIPe010`/`WIPe011`/`WIPe015`/`WIPe024` (bill of materials, route, cost-centre
enquiries by part), `WIPm008a`/`WIPm009a` (BOM / route maintenance), `WIPt001*`, `WIPt004l`
(outwork contract lookup), `WIPt009`, `WIPe012*` (non-conformance, batch bookings,
operations by order), `WIPw001`..`WIPw005` (part enquiry). Crawled without a record; RL's
routes live on specs and jobs. Policy: ask staff. **Rebuild: none** unless staff use them.

---

## 3. The scheduling and planning model

### 3.1 Known (verified)

1. **One planned date per operation**, on a machine, in the job's routing. ISM and BTS may
   have no date.
2. **Working calendar.** A date set with `UpdatePlannedDate` snaps forward to the next day
   with hours on that machine's Production Calendar (Mondays and holidays are 0).
3. **Cascade.** Moving one operation's date also moves later operations, though not always
   all of them (op 10 → 01-21 moved op 20 from 01-26 to 01-22 and left op 30 and BTS on
   01-26). Earlier operations are not moved.
4. **Routing saves re-plan the job.** Any save on `PCKt001ejx` re-plans every operation; on
   300139 all went to one date (the job's latest planned date, 2027-01-21, later
   2027-01-26/27).
5. **Run order.** Per machine, per day, a 4-digit sequence (9999 = never sequenced) is part
   of the work-to key and of the machine schedule key (cost centre + machine + date +
   sequence + order + operation). Set only by the board's Update (whole factory) or the
   machine schedule `PCKt020b` (every row on one machine for a week).
6. **Planning resources vs machines.** The boards group machines by **planning master
   machine**: JLP and JMP plan as JSP; AOS and SLI as AOL. A machine with "Planning Primary
   Machine" ticked is a board column/table; `planseq` orders them [inferred for the order].
   For one exact machine use Jobs By Machine or the work-to list.
7. **Loading is not capacity.** "Loaded" quantity is a material-flow gate (what the previous
   operation produced), not a schedule concept.
8. **Lead times are 0** (`PCKs014`).

### 3.2 Inferred (data points, not tested)

1. **Initial dates at order entry:** the first machine operation is planned **on the order
   due date**, each later operation on the next working day of its machine (ZZTEST:
   300164 due 12-17 → op20 12-17, op30 12-18; 300172 due 12-18 → 12-18, 12-22 (skipping the
   closed Monday); 300198 due 12-31 → 12-31, 01-05 (skipping New Year's Day and Monday)). So
   later operations can land **after** the due date: forward from the due date, not
   backward. Staff then pull jobs earlier: of 76 real production-plan rows, 36 were planned
   the day before despatch, 19 on the day, the rest -11..+6 days.
2. **Board hours = total crew-hours of the job.** On 2026-12-31 the board showed 300198
   (1000 off) with 8.93 h. The spec route gives JMP (0.5 + 0.8 x 2) + GL1 (0.833 + 2 x 3) =
   2.1 + 6.83 = 8.93. So the board's "hours" looks like the costing formula (setup + run x
   crew) summed over the operations, using the spec route's figures (the job's own op 20
   reads JSP). One data point.
3. **Capacity.** The day's resource hours are compared with a capacity to set the
   C/F (red/orange) machine flags; capacity probably comes from the Resource Calendar
   (`PCKm023`, 9.5 h) or the machine's hours per day (8) [which one: unknown].
   `totcapacity`/`capacitytype` (linear metres or passes) are 0 everywhere.
4. **Late flags.** L/O on the order number probably mean planned after the due date / at
   risk [unknown which].
5. **Material icon.** Green tick = board in stock, red cross = short (matches Board
   Shortages); orange and outline ticks probably = board on order / part stock.
6. **What-If** recalculates the board for the dragged layout without saving.
7. **Arrears.** Jobs planned before today and not finished; the arrears screen moves them
   all to one date.

### 3.3 Unknown

- The exact re-plan algorithm on a routing save (why everything landed on one date).
- Whether planning is finite (pushes jobs when a day is full) or infinite (only flags). The
  flags suggest infinite.
- How `hrsperday` (8), `startdayhrs`, the Production Calendar (9.5, Mondays 0) and the
  Resource Calendar (9.5, Mondays 9.5) interact.
- What the board's Update does to operation dates beyond the first operation (does dragging
  a job to a day move all its operations, only the next machine's, or cascade?).
- Whether `PCKt020za` start times feed anything (work-to times on the run screen?).
- Rate tables (`WIPm002r`) and waste uplift (`WIPm002w`) effects: empty, so unseen.

### 3.4 What we would build instead

A small explicit scheduler: each operation has a machine, a duration
(`setup + qty / speed`, optionally speed by size/flute), a crew, an earliest start
(previous operation's end + transfer lag, board arrival) and a due date. Machines have a
calendar (plant default + exceptions + shifts). Default: backward from the due date (minus
a despatch buffer), finite capacity per machine and day, with manual pins (locked dates
and sequences) that the auto-planner respects. The board edits one job's operations at a
time; sequence is a per-machine ordered list, not a re-saved factory plan.

---

## 4. Proposed data model

```
machine (code PK, name, group, planning_resource_code FK machine, is_planning_resource,
         planning_seq, cost_centre FK, default_operation_code FK, setup_minutes,
         speed_per_hour, speed_unit, crew, extra_crew_rules json, labour_rate,
         variable_rate, fixed_rate, tool_cost, min_order_qty, min_order_penalty,
         board_min_w, board_max_w, board_min_l, board_max_l, panel_min, panel_max,
         chop_min, chop_max, trim_w, trim_l, capabilities set(diecut, slotter, printer,
         gluer, stitcher, casemaker, slitter, slitscorer, assembler, flute_either_way),
         max_tools, max_knives, board_waste_pct, hours_per_day, day_start, active)
machine_alternate (machine FK, seq, alternate FK machine, min_board_w, max_board_w)
machine_rate_table (machine FK, kind rate|waste, basis board|piece|qty|fixed, flute, style,
         length, width, value)
machine_alias (alias PK, machine FK)                       -- "Jumbo" -> JLP
cost_centre (code PK, name, location, overhead/material/subcontract codes, budgets)
operation_code (code PK, name, is_outside_process, multi_op, manual_time, requires_password)
outside_process (code PK, name) ; outside_process_contract (process FK, supplier FK,
         unit_cost, unit, preferred, blanket_po)
operator (code PK, name, active, user FK nullable)
reason_code (code PK, kind downtime|scrap|..., name)
calendar (id, scope plant|machine, machine FK nullable)
calendar_day (calendar FK, date, hours, kind normal|weekend|holiday|short|overtime)

spec_route_operation (spec FK, spec_version, seq, machine FK, operation_code FK,
         setup_minutes, speed, crew, outside_process FK nullable, outwork_unit_price,
         locked)  -- template, belongs to domain 01

works_order (id PK = number, sales_order_line FK nullable (stock jobs), spec FK +
         version, customer FK, batch, quantity, due_date, status not_printed|printed|
         complete|closed|cancelled, job_sheet_printed_at, completed_at, notes,
         special_requirements, route_amended bool, created_from_route_at)
job_operation (id PK (= wip key), works_order FK, seq, machine FK, operation_code FK,
         setup_minutes, speed, crew, planned_qty, planned_date, planned_start,
         planned_end, sequence_on_day, date_locked bool, loaded_qty, booked_qty,
         scrapped_qty, setup_hours, run_hours, down_hours, completed_at,
         outside_process FK, outwork_po FK, outwork_due)
         -- loaded_qty/booked_qty can be derived from bookings; keep cached columns
material_requirement (works_order FK, operation FK (ISM), material part FK, qty_required)
material_issue (id, works_order FK, operation FK, pallet FK, part FK, qty, damaged_qty,
         short_qty, po FK, grn FK, location, unit_cost, issued_at, issued_by,
         reversal_of FK nullable, substitute_for FK nullable)
production_booking (id, job_operation FK, kind good|time|correction, good_qty,
         scrap_qty, scrap_reason FK, operator FK, user FK, booked_at, notes,
         pallets json -> stock_pallet rows (domain 03), corrects FK nullable,
         idempotency_key unique)
machine_run (id, machine FK, job_operation FK, kind setup|production|downtime,
         reason FK nullable, operator FK, started_at timestamptz, ended_at,
         status open|stopped|discarded, booking FK nullable)
         -- unique partial index: one open run per machine
quality_check (job_operation FK, checkpoint first|25|50|75|last, operator FK, at, result)
ncr (id, number, customer FK, spec FK, works_order FK, operation FK, supplier FK,
         department, originator, instigator, raised_on, description, investigation,
         investigated_by, investigated_on, correction, action, reviewed_by, closed_on)
plan_snapshot (id, created_by, created_at, note)  -- optional what-if / history
```

Relationships: `works_order 1-n job_operation 1-n production_booking`; `job_operation 1-n
machine_run`; `works_order 1-n material_issue`; `machine 1-n job_operation`; machines group
under a planning resource (self FK). Bookings and issues create stock movements (domain 03).
The WIP key format can be kept as an external reference during migration.

---

## 5. Where our own app can do better

1. **Live machine status.** Persistent runs (setup / running / down / idle) per machine with
   operator and job, visible on a floor dashboard. The old system has none; its Start button
   stores nothing.
2. **Timestamps with dates and time zones.** No midnight splitting, no 23-hour stray
   bookings, no server-clock (UTC) confusion.
3. **Undo / corrections as ledger entries.** Negative or reversing bookings, material
   returns, issue reversal; the old system has none for issues and only an edit screen for
   bookings.
4. **Per-job planning saves.** Drag one job; save only it. Per-machine sequence editing
   without re-saving the factory.
5. **No forced re-plan** when a routing changes; show proposed date changes and let the
   planner accept them.
6. **Finite-capacity scheduling** with real durations, board arrival and calendar, plus
   what-if scenarios that can be saved and compared.
7. **One calendar model** instead of the machine calendar / resource calendar / hours-per-day
   triple.
8. **Waste with reasons** on every booking (machine and job), scrap visible on the job, and
   real efficiency/OEE reports (availability, performance, quality) from run data.
9. **Book-to-stock made explicit.** No hidden auto-booking of BTS from the last machine
   operation; one clear rule and no doubled stock.
10. **Shop-floor tablets:** work queue per machine with board readiness, documents, job
    notes, quality checkpoints, label printing, barcode scan of job/pallet.
11. **Quality**: NCRs linked to job/operation/order, with photos, and no date corruption.
12. **Notifications:** late jobs, board shortages against the plan, machine down too long.

---

## 6. Open questions for the owner

1. Which calendar is right: Mondays closed (Production Calendar) or open (Resource
   Calendar)? Is 9.5 h the shift, or 8 h (machine records)? Any second shift or overtime?
2. How do planners decide dates today: first operation on the due date then pull forward?
   Do they want backward scheduling from the despatch date with a buffer?
3. Is the drag-and-drop board's run order (sequence) used on the floor, or do operators pick
   jobs themselves? Do they use the machine schedule priorities (`PCKt020b`) or start times
   (`PCKt020za`)?
4. Should the board's hours be crew-hours (current behaviour, inferred) or machine-hours?
5. Do operators enter bookings, waste and time at the machine, or does the office enter them
   later? Do they want tablets per machine?
6. Downtime reasons and scrap reasons: which codes? (None exist.)
7. Quality checks (first off / 25 / 50 / 75 / last off): used? Required per job?
8. Material damaged / short at issue, substitute board, WIP stock utilisation: used?
9. Outwork (outside processes, OP1 Digital Printing): how often, and who raises the PO?
10. Hand assembly and stripping machines have crew 0 or speed 0: how should their time and
    cost be calculated?
11. Should an order line's job be re-planned automatically when its due date changes?
12. Are the generic MRP modules (BOM, non-conformance dispositions, batch bookings) used by
    anyone?
13. What does "Load" (current machine) on the Production Plan mean to staff, and is the
    "Route" column read there?
14. Labels: label format, labels per pallet, printer type (PDF vs thermal)?
15. Should completing a job with stock on hand close the order line (the old system's rule)?

---

## Appendix: connector coverage summary (production and planning)

| Area | Read | Write |
| --- | --- | --- |
| Jobs | `get_job`, `/job-status`, `/outstanding-job-sheets`, `/production-plan` | `job_sheet`, `set_planned_date`, `complete_operation`, `complete_job`, `update_job_notes`, `set_operation_machine`, `add_operation`, `delete_operation` |
| Bookings | `get_operation_bookings`, `/machine-jobs` | `book_production` (incl. waste), `correct_booking` |
| Shop floor | `/machine-work-to`, `list_runs`, `get_run` | `start_run`, `stop_run`, `discard_run` |
| Material | `get_job` `material_issues` | `issue_material` |
| Planning | `/works-order-plan`, `/machine-plan`, `get_production_calendar` | day moves only; no sequence, no board Update, no arrears |
| Master data | `/machines`, `reference_data` (cost centres, operation codes, outside processes, operators, reasons, lead times) | none (owner decision) |
| Quality | `/quality-reports`, `get_quality_report` | `create_quality_report` |
| Reports | `run_report` (production-report, downtime, production-efficiency, production-valuation, material-conversion-efficiency, material-wip-valuation) | n/a |
| Not covered | machine speeds/rates (`WIPm002` details), resource calendar, `PCKt020b/c/m/z/za`, SwapMC, run-screen material and quality panels, outwork, batch bookings, works order Cancel/Delete | |
