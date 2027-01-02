# Phase 1 API

The backend is one Effect RPC contract, `RlOneRpcs` in `packages/domain`, served at
`POST /rpc`. Phase 1 covers the order-to-cash and buy-to-stock backbone: every record a user
keys in the old system today, and every state change between enquiry and invoice. It has no UI
of its own; screens call these RPCs through `apps/web/src/rpc-client.ts`.

The [function inventory](function-inventory.md) and [functional specs](functional/) say what
each old program did. "Left for later" at the end lists what Phase 1 does not build.

## Conventions

- **One group per area.** Each area has `packages/domain/src/<Area>.ts` (schemas, errors, its
  `RpcGroup`) and `apps/server/src/<area>/` (services written against `SqlClient`, and a thin
  `handlers.ts`). `Rpcs.ts` and `apps/server/src/handlers.ts` merge the groups. RPC names are
  unique across groups.
- **Keys.** Customers and suppliers by account code; specs by `specNo` (+ `versionNo`, default
  latest); orders, works orders, POs, GRNs, despatches and invoices by their document numbers;
  everything else by a numeric `id`.
- **Numbers.** Document numbers come from `Sequences.next` inside the transaction that writes
  the document, so they are gap-free: job 10001-299999, spec 200000+, sales order 300000+,
  purchase 70000+, invoice 500000-599999, BOL 600001-699999, manual invoice 700000-899999,
  credit note 900000+. A series with a ceiling refuses to run into the next one. Taking a number
  locks its series until the save ends, so a save that also locks anything else (an item, an
  order line, stock) calls `holdNumbers` with every series it may use before it does; two saves
  taking the same locks in opposite orders deadlock. See
  [departures.md](departures.md#number-ranges).
- **Who.** Documents record the member of staff who created them (`created_by`, from
  `CurrentUser`).
- **Wire types.** Dates are `IsoDate` strings, instants are `Date`, money and quantities are
  numbers, dimensions are integer sixteenths of an inch. Inputs: optional fields are
  `Schema.optionalKey`; updates are patches (omit a field to keep it).
- **Line values.** Every priced line (sales order, invoice, purchase order) is valued by the
  SQL function `priced_value`: quantity / the unit's `perValue` x price, except a lot unit
  (`perValue` 0), whose price is the line's value whatever the quantity. A unit that measures
  (a tonne, MSF) covers one of itself whatever its `perValue`. That rule is `unit_per` in SQL and
  `priceUnitOf` in the domain package: never read `perValue` from the table anywhere else.
- **Codes.** Fields that name a reference code (rep, unit, tax code, ...) are checked with
  `References.check` and fail with `UnknownReference { field, value }`.
- **Sign-in and permissions.** Every group is staff-only (`.middleware(Authentication)`) and
  fails with `Unauthorized` without a signed-in user. `RPC_PERMISSIONS`
  (`packages/domain/src/RpcPermissions.ts`) names the permission each RPC needs; a caller
  without it gets `Forbidden { permission }`. Handlers can read `CurrentUser`, including its
  `permissions`. [auth.md](auth.md) describes roles. The one exception is `OrderStatusRpcs`,
  the customers' order-status page, which a token opens instead of a sign-in.
- **Errors.** Shared tagged errors in `Common.ts`: `NotFound`, `UnknownReference`,
  `InvalidState`, `ValidationFailed`, `AlreadyExists`, `InsufficientStock`. Database faults are
  defects.
- **Limits.** Every number a save takes has an upper limit by what it counts (`LIMITS` in
  `Common.ts`: `atMost`, `within`, `limited`), and sheets and boxes are whole. Only saves are held
  to them: a schema records are read back with never is. `limits.test.ts` fails on a new number
  without one.
- **Stock.** Only `StockLedger` changes pallet quantities; every change writes a
  `stock_movements` row. Writes that move stock (goods-in, bookings, issues, despatch) take an
  optional `idempotencyKey` so a retried request does not double the stock.
- **Lists** take `limit` (default 100, max 500) and `offset`, newest or most urgent first.
- <a id="paged-lists"></a>**Paged lists.** A staff list that grows also has a `page*` RPC that
  has no cap. It takes `after` (the `next` cursor from the page before; leave it out for the
  first page) and `limit` (default 100, max 500), and returns `{ rows, next }`; `next` is null
  on the last page. Search, filters and sort run on the server. Where the sort allows it the
  cursor is a keyset (the last row's sort values plus a unique tiebreaker), so a row added
  while somebody scrolls does not shift or repeat rows; the rest use an offset. A cursor is
  opaque: pass it back unchanged with the same filters.

## Groups

### Reference data: `ReferenceRpcs`

The small code tables (reps, areas, classifications, sectors, enquiry sources, lapsed and lost
reasons, outcomes, delivery codes, zones, CRM task types, units, pallet types, currencies, tax
codes, operation codes, cost centres, outside processes, reasons, operators, warehouses,
locations, standard PO notes, charge types) in one table keyed by `(kind, code)`, with typed
attributes per kind (unit type and `perValue`, tax `ratePct`, classification margin range and
nominal, delivery code and zone price with a checked unit, pallet weight, default warehouse and
cost centre, cost centre costing and budgets, operation code flags, outside process expense
codes).

| RPC | What |
| --- | --- |
| `listReferenceCodes` | Codes of one kind (active only unless asked), all of them unless `limit` is given. |
| `upsertReferenceCode` | Add or change a code and its attributes. With `seenAttributes` (those the form opened with), only the attributes changed since are saved. A new code that differs from one there only in its capitals is refused. With `create`, so is one already there, retired or not. |
| `referenceCodeUses` | What still uses a code: how many customers, suppliers, addresses, items, open documents and setup records hold it, most first. Setup asks before retiring one in use. |
| `setReferenceCodeActive` | Retire or restore a code (codes are never deleted). |
| `listOutsideProcessContracts`, `upsertOutsideProcessContract`, `deleteOutsideProcessContract` | Which suppliers do an outside process, at what cost per unit, which is preferred, and any blanket PO (the old system `WIPm007l`). With `create`, one the supplier already has for the process is refused. |
| `listNumberSequences`, `setNumberSequence` | See and raise the next document numbers (to continue the old system's series at cut-over; never lowered). |
| `listProvinceTaxCodes`, `saveProvinceTaxCodes` | Tax by province: the tax code goods delivered to each province, the United States and other countries take. Null: none set, so the customer's code is used, with a warning. |
| `taxForShipTo` | The tax code a customer's goods take when delivered to a province with no code on the address, and why (its own province, exempt, the province's code, or none set), and what is wrong with it there (`tax_code_problem`). With the address's own code (`taxCode`), only that it has no rate or is retired. |
| `getOrderEntrySettings`, `setOrderEntrySettings` | How a new order is filled in, kept with the system parameters: whether its jobs that need board start ticked to go to Board decisions, on order entry and when a quote is converted. Off until someone turns it on. |
| `getLeadTimes`, `setLeadTimes` | Sales and purchase lead times in days (`PCKs014`), kept with the system parameters: they propose a new sales order line's due date and the due date of a PO line entered without one. 0, as at RL, proposes nothing. |
| `proposedDueDate` | The due date to suggest `days` calendar days from a day (the sales lead time when left out): the plant's dated closures are not counted, and it is a day the plant is open. `workingDays` counts only days the plant works, for a lead time given to a customer. Order entry, quote conversion and stock jobs fill it in. |

### Customers, prospects and CRM: `CustomerRpcs`

Old programs: `SLPm010`, `PCKm006`, `PCKm008`, `SLPm011`, `PCKm015`, `PCKt001na`, `PCKe008`.

| RPC | What |
| --- | --- |
| `listCustomers` | Search by code/name/postcode; filter by account type (customer/prospect), rep, inactive. |
| `pageCustomers`, `customerListSummary` | The customer list a page at a time with no cap: search, account types, pipeline stages, reps, credit statuses, area, classification, market and sector codes, and active or inactive on the server, sorted by any of its columns, the last contact and next follow-up among them ([paging](#paged-lists)). `customerListSummary` gives the list's headline numbers over every account. |
| `getCustomer` | Full account: address (with city, region, country), codes, credit, tax, delivery restrictions, home or export, cash account and apply delivery charge, whether it is emailed proof of delivery (`emailProofOfDelivery`, off by default), notes, the account-opening checks, and the last contact, quote and order dates (derived, never typed). |
| `createCustomer`, `updateCustomer` | Create (code must be free) and patch an account, including its pipeline stage (`pipelineStage`, cleared by `convertProspect`), the two to five letters its item and quote numbers start with (unique, not XXX). `prepayOrders` is how many of a pro forma customer's first orders are paid for before they ship, null for every order; left out as an account goes on pro forma, it takes the company's number (2 unless changed). Creating can also open the default ship-to (`shipTo`) and the buyer as its first contact (`buyer`), all in one transaction. A change of rep can give the new rep the account's open quote follow-ups and the old rep's other open tasks on it (`moveFollowUps`). Also whether it must be told, or invoiced, before goods ship, and the note for the driver alone (`ShippingRules`). `updateCustomer` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `suggestItemPrefix` | The letters the customer's next item or quote takes: its own, else those its account code starts with, else free ones suggested from its name. |
| `renameCustomer` | Change an account code; every record that names it follows. |
| `previewCustomerMerge`, `mergeCustomers` | Merge a duplicate account into the one that stays (`setup.edit`): its orders, quotes, items, invoices, contacts, addresses, CRM records and the rest move in one transaction, and the duplicate stays on file, inactive, with `mergedInto`. The preview counts what would move and lists why it can't be done; a merge refuses (`InvalidState`) across currencies, into a prospect, off stop, or with the house account. |
| `convertProspect` | Turn a prospect into a customer account, optionally under a new code. Refuses while the new customer form or credit application is not recorded unless staff override it, and records who converted it and whether they overrode. |
| `recordOnboardingCheck` | Record (or clear) when the new customer form or credit application came in; who recorded it is stamped. |
| `listContacts`, `createContact`, `updateContact`, `deleteContact` | Contacts (surrogate ids, so renames are edits), each marked for the documents it is offered when one is emailed: `getsInvoices`, `getsAcknowledgements`, `getsPickupNotices`. `updateContact` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `listDeliveryAddresses`, `createDeliveryAddress`, `updateDeliveryAddress` | Numbered delivery addresses, each with its own phone, contact name and contact email, restrictions, delivery code, zone and an optional tax code (overrides the account's for goods sent there). With no country given, the address takes its province's or state's (a US state is in the US); a state given with the other country is `ValidationFailed`. An address can ask for the same stops before shipping as its customer, and have its own note for the driver. Moving the address clears its place on the map unless the save gives one. `updateDeliveryAddress` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `listCustomerActivities`, `logCustomerActivity` | The contact log: one row per call or visit (contact, outcome, notes, who logged it); logging can raise a follow-up task. |
| `listCrmTasks`, `createCrmTask`, `updateCrmTask`, `completeCrmTask`, `deleteCrmTask` | Follow-up tasks per account or spec, assigned to a member of staff by work email (default: whoever raises it); completing can raise the next task. "My CRM" is `listCrmTasks` by assignee (or one task by `id`, open or completed), with `listSpecs` by creator for the person's unapproved items. Completing a task about a spec can set the spec live or dead (with a lost reason; needs `estimating.edit`) in the same transaction, and completing a quote's follow-up can mark the quote lost (`quoteStatus`, the same permission). `updateCrmTask` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `pageCrmTasks` | `listCrmTasks` a page at a time with no cap ([paging](#paged-lists)). |

### Suppliers: `SupplierRpcs`

Old programs: `POPm004`, `POPm008`, `PCKt016x`.

| RPC | What |
| --- | --- |
| `listSuppliers`, `pageSuppliers`, `getSupplier`, `createSupplier`, `updateSupplier` | Supplier accounts, with board-order terms (minimum MSF, small-order premium, shipping tolerance), buyer, home/import and default nominal code. `pageSuppliers` is `listSuppliers` a page at a time with no cap ([paging](#paged-lists)). `updateSupplier` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `renameSupplier` | Change a supplier code; every record that names it follows. |
| `listSupplierContacts`, `createSupplierContact`, `updateSupplierContact`, `deleteSupplierContact` | Contacts, with fax, a 6-character contact code, one main contact, who gets remittances (`isRemittance`), and who is offered when a PO or a quote request is emailed (`getsPurchaseOrders`, `getsQuoteRequests`). `updateSupplierContact` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `listSupplierAddresses`, `createSupplierAddress`, `updateSupplierAddress`, `deleteSupplierAddress` | Order / collection addresses; delete only while no PO uses one. `updateSupplierAddress` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |

### Estimating master data: `EstimatingRpcs`

Old programs: `PCKm014`, `PCKm003`/`PCKm003d`, `PCKm001`, `WIPm002`, `WIPm016`, `PCKm023`.

| RPC | What |
| --- | --- |
| `listFlutes`, `upsertFlute` | Flutes with glue flap, thickness, stack height, board flutes, take-up and partition end cell difference. With `create`, a flute already there is refused. `opened` is the flute as the form had it: refused when somebody else changed the same field since. |
| `listStyles`, `getStyle`, `createStyle`, `updateStyle`, `setStyleRoute` | Styles per flute with flags, dimensions mode, FEFCO blank layout, components, and the standard process route (cost centre and row conditions) new specs copy. `setStyleRoute` with `seen` (the route the editor opened with) is refused when somebody else changed it since. |
| `cloneStyle` | Copy a style with its components and route to a new style number or flute. |
| `listMaterials`, `createMaterial`, `updateMaterial` | Board grades, each with its ECT and Mullen burst test (read from the name when left out on create). `updateMaterial` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `addStandardMaterials` | Add rl-erp's price-book grades (ECT and # test, by wall) in one flute, named as the old system's names them ("ECT 32 C"), leaving grades already set up alone. |
| `listSupplierMaterials`, `upsertSupplierMaterial`, `deleteSupplierMaterial` | A grade from a supplier, with currency, a Contract Prices flag and up to 10 ft² price bands; `create` is refused when the supplier already has a price for the grade; deleted only while no spec uses it. |
| `listMachines`, `getMachine`, `createMachine`, `updateMachine` | Machines with speeds, crew (and extra crew above a sheet size), rates, sheet, panel and chop limits, tooling and order limits, capabilities, planning resource. `updateMachine` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `applyMachineStandards` | Carry a machine's standards to spec routes that can still change and to open jobs' steps not yet started. |
| `listCalendarDays`, `setCalendarDay`, `deleteCalendarDay` | Plant and per-machine working hours exceptions, each with a class (normal, closed, holiday, short, catch-up). |
| `setCalendarDays`, `clearCalendarDays`, `copyMachineCalendar` | Set or clear a range of days at once (up to a year, chosen weekdays), and give every machine one machine's calendar. |

### Specifications and customer prices: `SpecRpcs`

Old programs: `PCKt001` and its sub-screens (`a`, `d`, `dr`, `dcp`, `f`, `x`, `dx`), `PCKt015`,
`PCKe006`, `PCKe027`, `PCKe023`.

| RPC | What |
| --- | --- |
| `listSpecs` | Catalogue by customer, status, text, creator; the approval queue is `status: unapproved`. |
| `pageSpecs` | The catalogue a page at a time with no cap: search (also by customer), statuses, archived, with stock, AI not checked and imported items with no original quote on the server ([paging](#paged-lists)). |
| `searchSpecsBySize` | Specs within a tolerance of L x W x D, any customer; optionally one customer's, or one style's (`styleNo`). |
| `pageSpecsBySize` | `searchSpecsBySize` a page at a time with no cap ([paging](#paged-lists)). |
| `searchQuotesBySize` | Quotes not yet made into items within a tolerance of L x W x D, any customer, closest first; a requoted quote shows as its newest version. No prices. |
| `pageQuotesBySize` | `searchQuotesBySize` a page at a time with no cap ([paging](#paged-lists)). |
| `getSpec` | One version (`CPP1000.1` names the second) with quantity breaks, route, charges, and the list of versions. Break prices are Canadian dollars; `currencyCode` is the customer's currency, and for a US dollar customer `usdPrices` has what an order for each break's quantity is priced at today, with the selling divisor (null without `prices.view`). |
| `createSpec` | The customer's next item number, version 1, status pending; route copied from the style (rows whose conditions the design meets) unless given; glue flap from the flute and blank and scores from the quote engine when the style lays them out. |
| `updateSpecVersion` | Patch design fields of a version. With `prices.edit`, any version of an item not archived, in place: jobs not started follow it and their printed sheets are void; started jobs and issued papers keep the item as it was. `reason` is needed to change what is made, or the price unit, once ordered. Without it, only the latest version while it is pending or unapproved and has no orders ([departures.md](departures.md#an-item-is-edited-in-place)). |
| `markSpecChecked` | The costing, or the route, still holds after a change to the design: takes its "out of date" notice off. |
| `raiseSpecVersion` | Copy the latest version to a new one with a reason (existing orders keep theirs), with `design` changed on the way when given. |
| `cloneSpec` | New pending spec from a version, for the same or another customer: design, route, breaks and charges, not prices or stock. For another customer, nothing that is the first one's (references, address, contact, plate, requirements, notes, fixed prices). |
| `moveSpec` | Move a spec to another customer (`PCKs022`); refused while it has open orders, jobs, purchases or stock. |
| `renumberSpec` | Give an item a new number, every version with it (after a customer's item letters change): parts, quotes, recosts, comments and watches take it, everything else follows by id; the old number stays searchable, opens the item and is in its history (docs/departures.md, "Item numbers"). Managers and admins (`setup.edit`). |
| `setSpecQtyBreaks` | Up to 10 breaks: cost snapshot, markup and approved price (either drives the other), and a minimum order value. With `prices.edit`, in place at any status; orders already entered keep their prices. |
| `setSpecMinOrderValues` | The minimum order value of each quantity break, in place at any status. |
| `setSpecPalletPrice` | What each pallet costs the customer (0 for free, null for no pallet charge), in place at any status; orders already entered keep theirs. |
| `getSpecCosting`, `costSpec` | Cost a spec on the box quote engine: the inputs saved or worked out from its design, and applying them writes the blank, scores and each break's cost and price. An approved or ordered version whose design changed since can be costed again with `prices.edit`; its blank and scores stay. Its own group, `SpecCostingRpcs`. |
| `setSpecRoute`, `setSpecCharges` | Replace the process route / additional charges of a version. Charges, like breaks, in place at any status with `prices.edit`; a route at any status but archived with `production.edit`; with `estimating.edit` alone an approved or ordered version's only while a change to its design left it out of date, or it has none. |
| `setSpecCustoms` | Set the item's tariff (HS) code and country of origin, for the commercial invoice of a cross-border shipment (on the spec, every version). |
| `setSpecOrdering` | Set how the item is ordered: its minimum quantity, lead time in working days and how often the customer orders it (on the spec, every version). Order entry shows them. |
| `setSpecPotentialValue` | Set or clear the spec's estimated value a year (on the spec, every version). Sales may (`sales.edit`) as well as whoever sets prices. |
| `markSpecAiReviewed` | Mark an item converted by AI as checked against its file; until then no version is approved (docs/departures.md, "AI-converted items and quotes"). |
| `setSpecStatus` | Pending, unapproved, approved, live, dead (+ lost reason) with allowed transitions; an ordered version cannot go back to pending or unapproved. Approving with `transferStock` brings the free stock of the version before it across. |
| `moveSpecVersionStock` | Move the free stock of one version of an item to another that is approved or live: each pallet is taken off the old version's part and received on the new one, and the stock audit names both. |
| `archiveSpec` | Archive or restore; archiving is refused while the spec has open orders, jobs, purchases or stock. |
| `previewSpecArchive`, `archiveOldSpecs` | Archive specs not ordered since a date, optionally one customer's (`PCKs020`): preview, then archive the previewed list. |
| `listSpecEvents` | A spec's history of copies, moves, archiving and restoring. |
| `setToolLocation` | Where a cutting die or print plate is kept, by its reference on the spec, in the tooling register; shown on every spec using it and printed on the job sheet. Any spec status. |
| `listSpecSamples`, `createSpecSample`, `updateSpecSample`, `makeSpecSample`, `replySpecSample` | Sample requests (changed until the customer replies), the job that makes one (raised once, for an item at any status) and replies. A sample can be asked for from a quote with no item yet (`quoteNo`); converting the quote puts it on the item. |
| `sendSpecSample`, `getSamplePackingSlip` | When a sample went to the customer, how, its tracking number and where to (null `sentOn` takes it back; refused while its job is still making it); what its packing slip prints. |
| `pageSpecSamples` | `listSpecSamples` a page at a time with no cap ([paging](#paged-lists)). |
| `listSpecDocuments`, `addSpecDocument`, `updateSpecDocument`, `removeSpecDocument` | The spec's documents (`PCKt001g`): a reference, a link to where it is kept and notes; those marked "remind on job sheet" are listed on the job sheet. |
| `listCustomerPrices`, `setCustomerPriceBands`, `listCustomerPriceHistory` | Per-customer price bands for a part, with a reasoned history. A list can name one of the customer's delivery addresses: a deliver-to price (`PCKt001dd`), which orders delivered there use before the default list. |
| `pageCustomerPriceHistory` | `listCustomerPriceHistory` a page at a time with no cap ([paging](#paged-lists)). |
| `pageCustomerPrices` | `listCustomerPrices` a page at a time with no cap ([paging](#paged-lists)). |
| `getDeliverToPricing`, `approveDeliverToPrices` | Margins on a deliver-to price list (`PCKt015a`): each band's price with the item's cost at that quantity (needs `costs.view`) and the cost it was last approved at; approving saves the prices, the costs and who approved them. |

### Sales orders: `SalesOrderRpcs`

Old programs: `PCKt001eb`, `PCKt014`/`PCKt014a`/`PCKt014x`, `PCKp033`, `PCKt030`, `PCKe004`,
`PCKe005`, `PCKe010`, `SOPe017`.

| RPC | What |
| --- | --- |
| `listSalesOrders` | Orders by customer, status, date, or open orders whose acknowledgement was never sent or changed since; each with where its acknowledgement stands. |
| `pageSalesOrders` | The order book a page at a time with no cap: `listSalesOrders`' filters plus a search (order, customer PO of the order or of a line, customer), statuses, acknowledgement states, orders taken (`taken`: cancelled ones left out, by the rule the figures of orders taken count by) and price flags (an open line at a typed price, an order on a price hold, an order waiting for payment before it ships), sorted by date, number, customer or PO ([paging](#paged-lists)). |
| `listOrderLines` | Lines across orders: by customer, part/spec, outstanding only, due or entry dates, converted quotes only. Covers orders by customer / by date, order history by spec, outstanding orders. `outstandingValue` is what is left to ship of a line, beside the whole line's `lineValue`. |
| `pageOrderLines` | `listOrderLines` a page at a time with no cap ([paging](#paged-lists)). |
| `getSalesOrder` | Header, lines (with despatched quantity, works order and the delivery trip an open line is planned on, `plannedTrip`), charges, its price hold and its invoices not issued yet. |
| `createOrderFromSpec` | Turn a quote into an order line in one transaction: new or existing order, line priced from the spec break or customer price as they stood on the order date (a typed price below it needs `priceReason`), refused below the break's minimum order value unless accepted, part and customer price created on the first order, works order number order x 100 + line with the spec route (sales + works / works only), spec set live, credit check (on stop refuses). |
| `listOrderItems` | What a customer can order: their approved and live specs that are not archived, most recently ordered first, with the breaks, and the quote's one-time charges until the first order. Each says how it is ordered (minimum, lead time, how often) and what it has no record of (`gaps`: pieces, blank, board, route). |
| `previewOrderLine` | What a new line would cost: the proposed price with its source (break, band or deliver-to band) and any price increase it carries (the nearest break or band when none covers the quantity: its `fromQuantity` is then above `orderQuantity`; null only when the item has no price), the other prices on file, the minimum order value, the price per pallet (the item's, converted), and whether it is the first order. Lines for one item share its break: `otherQuantity` is what the lines entered with it take, and what is on `orderNo` already is counted (`orderQuantity`); `otherLines` are the saved lines that would re-price. Also what went wrong with the item before for that customer (`itemHistory`: complaints, returns and redo jobs) and the last job's notes. |
| `enterSalesOrder` | A whole order in one transaction: header, lines (each with its own quantity, price, price per pallet (`prices.edit`), due date, customer PO and call-offs, and its own works order) and charges. A price typed below the one on file needs `priceReason`, and under the minimum margin waits for a quote approver ([sales.md](sales.md), "A price below the quoted one"). A refused line names its number and nothing is saved. A quantity, price or charge that is probably a slip is refused with a question (`NeedsConfirming`) until the save comes back with a yes ([Is that right?](surprising-numbers.md)); so are the saves that add, amend or charge below. |
| `addSalesOrderLines` | More lines and charges on an open order, by the same rules. `repriceOtherLines` re-prices the order's other lines for the same items at the break they now share (default: they keep their prices). |
| `addOrderLine` | Repeat order of an existing part, priced as any line is ([sales.md](sales.md), "How a line is priced"); works order optional. |
| `updateSalesOrder` | Customer PO, delivery address, special instructions, order date. A new `orderDate` is refused once any of the order has shipped; `repriceLines` puts the open lines on the prices on file at that date, except one typed, rolled back or awaiting approval, and is refused once an invoice bills the order. `updatePendingInvoices` puts the PO on the order's invoices not issued yet too, where they have none or the old one. `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `updateOrderLine` | Quantity, price, price per pallet (`prices.edit`), dates, customer PO; quantity and due date flow to an unstarted works order. Quantity, due date and price changes are recorded as amendments. Refused below the minimum order value unless accepted. `purchaseLines` changes the PO lines staff confirmed in the same transaction (`purchasing.edit`). `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `previewOrderLineAmendment` | What amending a line to a new quantity or due date would do: the re-priced price, the new cost price, whether its works order can follow, and the back-to-back and board PO lines bought for it, each at the quantity it would take or with why it can't change (received on, or its PO printed and locked). Also the delivery trip the line is planned on (`plannedTrip`), planned or already left. `otherLines` are the order's other lines for the item that the new quantity, or with `cancel` its cancellation, would move to another price break. |
| `amendOrderLine` | Amend a line's quantity, due date or price with options: whether the job's quantity and due date follow, and whether the price is kept, re-priced or typed (one below file needs `note` as its reason, and under the minimum margin waits for approval). The cost price follows; the change is kept on the line's history. `repriceOtherLines` re-prices the preview's `otherLines` with it (default: with `reprice` only), each recorded on its own history. Refused below the minimum order value unless accepted. Changing the job voids its printed sheet and tells Production ([notifications.md](notifications.md#jobs-the-office-changes)). Cut to what has shipped, the line closes; `closeJob` closes its job by the rules of `cancelOrderLine`, with its `madeStock` and `boardPo`. A line planned onto a delivery trip stays on it when its due date moves, unless `removeFromTrip` asks for it to come off a trip still planned (kept on the history as "Taken off RT-…"); a trip that has left keeps its lines. `dueReason` and `customerTold` say why the date moved and whether the customer knows ([sales.md](sales.md#moved-dates)). |
| `recordCustomerTold` | Record that the customer knows of a moved date (`changeId`, from an order line's or a job's `dateMove`): who and when. Told once, it stays; needs `orders.edit`, `despatch.edit` or `production.edit`. |
| `setLateOrderStep` | What happens next about an order line due later than promised, and whose job it is (a staff email), shown in the At risk panel; an empty step with nobody's name takes it off. Same permission as `recordCustomerTold`. |
| `cancelOrderLine` | Cancel a line with nothing despatched; cancels its unstarted works order and frees its board. A job already booked, issued or received on is completed as it stands instead, and stock it made is written off or kept as free stock as `madeStock` says (`ValidationFailed` without it). Board on order for the job fails with `BoardOnOrder` unless `boardPo` says to cancel the PO lines not yet received (`purchasing.edit`) or keep them as free stock. A bought-in line's back-to-back PO line is cancelled with it when `boughtInPo` says so, and the line is refused while that PO line is received on or locked. `repriceOtherLines` re-prices the order's other lines for the item at the break for what is left (default: they keep their prices). |
| `closeOrderLineShort` | Close an open line that has shipped in part, with the rest never to ship: what closing it short on its BOL does, for a line left open then. Its quantity stays what was ordered. Its job is closed by the rules of `cancelOrderLine`, with its `madeStock` and `boardPo`; the order completes with its last line; the line's history keeps "Closed 20 short of 1,100". Refused with nothing shipped, or with call-offs still to deliver. |
| `cancelSalesOrder` | Cancel every open line of an order by the rules of `cancelOrderLine`, all or none; the refusal names the line. |
| `changeOrderCustomer` | Move an open order to another customer while nothing has shipped, been drafted to ship or been invoiced: same currency, items theirs or stock items. Lines priced from file take the new customer's prices; the acknowledgement counts as not sent and the order's status links stop working. |
| `listOrdersWithPo` | The customer's other live orders with this PO, on the order or a line: a warning that one is being entered twice. |
| `setOrderPriceHold` | Put an order on hold for a price dispute, with a reason, or clear it: its invoices can't be issued meanwhile. |
| `recordOrderPayment` | A payment a customer made before its order ships, which lets the order's BOLs be made once what was asked is paid ([sales.md](sales.md), "Prepayment"). `shipAnyway`, or 0, releases it before that and needs a note. Not an accounting entry. |
| `removeOrderPayment` | Take off a payment recorded by mistake, with a reason; the order's History keeps it. |
| `changeOrderLineItem` | Put an open line with nothing despatched on another approved or live version of its item, or another of the order's customer's items; dates stay, cost follows the item, and the price stays unless `useNewPrice` (with `prices.edit` the line takes the new item's price and price per pallet; without, it keeps its own and the new one awaits approval). Its job follows while nothing is booked, issued or received on it: the job sheet prints the new item and is marked unprinted (a printed copy is recorded void in `job_sheet_void_note`), and its steps are replaced when the new route differs. Refused (`InvalidState`) for a started or complete job, a bought-in or kit line, or outwork on the job, with what to do instead; returns notes on what to check. |
| `previewOrderLineItemChange` | What `changeOrderLineItem` would do, worked out and rolled back: the refusal if any, whether the job follows, what to check, and the line's price, price per pallet and cost beside the new item's. |
| `listOutdatedOrderLines` | Open lines (of an order, a job's line or an item) on an older version than the item's latest approved or live one, with why any must stay on it. |
| `decideOrderLinePriceChange` | Approve (the line takes the new item's price and price per pallet, recorded as an amendment) or reject a price awaiting approval after an item change, or a price cut under the minimum margin; needs `prices.edit`, and for a cut `quotes.approve` as an approver of quotes (`Forbidden` otherwise). |
| `setOrderCharges` | Extra charges (tooling, pallets, carriage), one-off or recurring, each optionally a charge item (`chargeType`) whose income account its invoice line goes to. |
| `rollBackOrderLinePrices` | Put open lines back to their price before the customer increase they carry, with a reason (an exception after the increase took effect). |
| `getOrderAcknowledgement` | What the order acknowledgement prints (`Prt Ackn`, `PCKp033`): bill-to and ship-to, customer PO, our quote, ship date, terms, lines (with their delivery reference, call-off schedule, exact quantity and disposable pallets) and charges with prices, total, the over/under %. A cancelled order lists the lines it had, with nothing to pay. `revision` counts the times it was corrected after it went, and `changes` says what differs from the one sent (prices blank without `prices.view`). |
| `markOrderAcknowledgementSent` | Record when (and by whom) the acknowledgement went to the customer; a cancelled order's too. |
| `listOrderAcknowledgements`, `markOrderAcknowledgementsSent` | The batch run: acknowledgements of up to 100 orders by order number or date range (optionally only those not sent or changed since), or by the order numbers picked, cancelled ones included, and mark them all sent. |

### Order-status links: `StatusLinkRpcs`, `OrderStatusRpcs`

A read-only page under `/s/<token>` that tells a customer how their order is getting on, with
no sign-in (go-live questionnaire X4). Staff make the link from the sales order (or one per
customer for all their open orders) and send it themselves. The closest old program is the
customer portal (`PCKm029`); customer sign-in logons are not built. [auth.md](auth.md) has the
token rules.

| RPC | What |
| --- | --- |
| `listStatusLinks` | An order's links, or a customer's links for all their open orders: who made each, when it expires, when it was last opened, whether it was revoked. |
| `createStatusLink` | A new link for an order (not cancelled) or a customer, with an optional last day, and for a customer's link whether it takes quote and order requests; returns the token once. |
| `revokeStatusLink` | Turn a link off for good. |
| `replaceStatusLink` | For a lost link: revoke it and make a new one with the same scope and last day, in one step; returns the new token once. |
| `getOrderStatus` | Customers, no sign-in: the token's order (or the customer's open orders) with each line's description, the customer's part number, quantity ordered and shipped, progress, ETA, call-offs and shipments (BOL number, date, the carrier and its PRO number when one took it, and once our driver delivered it the day and who signed), and whether the page takes requests. No prices, costs, notes or staff names. |
| `getOrderStatusProof` | Customers, no sign-in: the customer's copy of a signed delivery (a JPEG without the photo or the driver's note), else the signed BOL staff uploaded and let the customer see, for a BOL on the token's orders. |
| `countOrderStatusView` | Customers, no sign-in: the browser shows the page, so count one view of the link (how often and when it was last opened). |

### Customer quote and order requests: `PortalRequestRpcs`, `CustomerRequestRpcs`

Old programs: `PCKt022` Customer Quote Requests, `PCKt023` Customer Order Requests. A customer
opens a customer-wide status link that staff created with requests allowed and asks for a quote
or for a repeat of an item they already buy. Nothing becomes a quote or an order by itself:
staff accept a request (raising the quote, or the order through order entry with its rules) or
decline it with a reply, and the customer reads the outcome on their page. RL One sends no
email; new requests show on Customer requests and the dashboard. [auth.md](auth.md),
"Customer pages", has the rules.

| RPC | What |
| --- | --- |
| `getPortalRequests` | Customers, no sign-in: the link's customer's items they can ask to repeat (ordered before, approved; no prices) and their requests with status and reply. |
| `requestQuote` | Customers: a quote request (who, what it is, style, board, size, colours, closure, their reference, one to six quantities, notes), every field capped. |
| `requestOrder` | Customers: a repeat-order request for one of their items, with quantity, PO and wanted date (today or later). At most 25 requests wait at once. |
| `listCustomerRequests`, `getCustomerRequest` | Staff: requests by kind, status and customer, with who asked and the account's credit status. |
| `pageCustomerRequests` | `listCustomerRequests` a page at a time with no cap ([paging](#paged-lists)). |
| `acceptQuoteRequest` | Start a quote of the chosen type for the customer, at the size and quantities asked for when they can be read, with their reference, the request in its internal notes, and mark the request accepted with an optional reply. |
| `acceptOrderRequest` | Enter the order through order entry (on-stop accounts, prospects, unapproved items and minimum values refused as usual), with quantity, due date, PO and price changeable, and mark the request accepted. |
| `declineCustomerRequest` | Decline with a reply the customer reads (needs what accepting would). |

### Call-off schedules: `CallOffRpcs`

Old program: `PCKt001es` (delivery schedule / call-offs). Brought into phase 1 by the go-live
questionnaire (S6, 2026-12-14); [sales.md](sales.md) describes the rules.

| RPC | What |
| --- | --- |
| `listCallOffs` | The call-off schedules of an order's lines: each instalment's date, quantity, reference, despatched and outstanding, and the line's scheduled, unscheduled and remaining balances. |
| `setCallOffs` | Enter or amend a line's whole schedule: within the line's quantity, never below what an instalment has despatched. |

### Production: `ProductionRpcs`

Old programs: `PCKt024`/`PCKt001ej`/`ejx`/`ejn`, `PCKt003`, `PCKt036`, `PCKt011`, `PCKt037`,
`PCKe026`, `PCKt020`/`PCKt020x`, `PCKe002`.

| RPC | What |
| --- | --- |
| `listWorksOrders` | Jobs by status, customer, machine, due dates (outstanding job sheets, job status), jobs to book to stock, and a search; paged. |
| `pageWorksOrders` | `listWorksOrders` a page at a time with no cap ([paging](#paged-lists)): the Production list. |
| `worksOrderCounts` | The Production list's figures: open, in progress, due this week, late, job sheets to print, jobs to book to stock. |
| `getWorksOrder` | Job with operations (machine steps, and steps a supplier does), bookings, what it has cost, material issued, stock receipts, the pallets they made, and `lateFinish`, its last step planned after it is due. |
| `createStockWorksOrder` | A job for stock (no order line), numbered from the job series; its stock goes in at the spec's cost. |
| `updateWorksOrder` | Notes, special requirements, quantity, due date, and whether the job is rush (kept on its order line, or on its kit's, when it has one; [sales.md](sales.md#rush)). |
| `markJobSheetPrinted` | Record that the job sheet went to the floor. |
| `markJobSheetsPrinted` | The same for the sheets of several jobs, in one save. A cancelled job is left out and named in `refused`. |
| `getJobSheet` | What the job sheet prints: the job with its order, customer, spec, scores, board and route; a kit's components, or the kit a component is for; rush. |
| `listOrderLineJobs` | The jobs made for a sales order's lines (kit components included): next machine, made quantity, job sheet printed, board state, `lateFinish` (its last step is planned after it is due: the rule of `jobsAtRisk`) and `dueClosed` (due on a day its last machine is closed: a holiday, or outside the working week). Needs only `orders.view`. |
| `getOrderJobSheet` | A job's sheet seen from its sales order, for a job made for one of its lines; needs only `orders.view` and records nothing. |
| `addJobOperation`, `updateJobOperation`, `deleteJobOperation` | Edit a job's routing (operations with bookings cannot be deleted). A supplier's step needs no machine. |
| `setJobSteps` | Give jobs with no steps their whole route in one save, planned on their suggested days, and optionally put the same route on their item (`saveToItem`). Refused, all of it, when a job has steps already. |
| `reorderJobOperations` | Put a job's steps in another order in one call; refused with `JobRouteChanged` when the steps are not the ones the caller saw. |
| `planOperation` | Set an operation's planned date and run order; snaps to a working day and can push later operations. |
| `replanWorksOrder`, `previewReplan` | Re-plan a job's steps still to do: back from its due date as a new job is planned, or from a start day, each on its machine's next working day. The preview says which steps would change day and saves nothing. |
| `machineSchedule` | Planned operations per machine and day with hours and capacity, each with its job's route, its step (current, in progress, later and what it waits for) and board (where it is, its stock and location, in stock or short) (works order plan, machine view, work-to list). `doneFrom` adds the steps finished that were planned from that day on. A job whose order has shipped in full is left out. |
| `planHours` | Hours planned against hours booked, by planning line and day, with the steps planned and finished and the downtime. |
| `machineJobs` | One machine's outstanding operations planned on or before a day, arrears included, with its step, loaded quantity, bookable flag, customer PO and reference (Bookings By Machine / Jobs By Machine). |
| `moveOperation` | The planning board's drag and drop: an operation to a machine of the same planning resource or operation (or one of its machine's kept alternates), a day and a place in that day's run order. |
| `planWhatIf`, `applyPlanMoves` | What-if (`PCKt020`): the board as it would be after a list of moves, worked out and rolled back; then save the same moves in one go, and answer with what each step had before. |
| `undoPlanMoves` | Put the steps of a bulk move back exactly as they were (day, run order, lock, machine and its standards), all or none; refused when one has been moved, booked on or finished since. |
| `previewPlanMoves` | The steps whose day a list of moves would change, the job's later steps that follow included; saves nothing. Asked before a card is moved, so nobody pushes a step past its due date unseen. |
| `planArrears`, `rescheduleArrears` | Arrears: operations still to do that were planned before a day; move them (all or some) to a working day, at the end of its run order. The answer is what `undoPlanMoves` puts back. |
| `unplanOperation`, `unplannedOperations` | Take an operation off the plan; list the operations nobody has planned (new jobs are planned on their suggested days instead). |
| `weekCrew`, `setMachineCrew`, `copyWeekCrew` | Which operators run which machine in a week; copy a week's crew to another. |
| `usualMachines` | Each active operator's usual machine as of a day: most days booked in 13 weeks, else most weeks crewed in 26. |
| `dailyTasks`, `saveDailyTasks`, `clearDailyTasks` | The daily tasks sheet, kept per day, and the latest before it that a new day's starts from. |
| `upcomingJobs` | Outstanding jobs due on or before a day (overdue too), soonest first, with route and quantity: the daily tasks sheet's jobs due soon. |
| `planSuggestions`, `acceptPlanSuggestions` | Suggested days for unplanned operations, worked back from the due date less the planning buffer; plan one job or many on them. A new job is planned on them as it is made. |
| `workingWeek`, `setWorkingWeekDay`, `clearWorkingWeekDay` | The company's hours per weekday (catch-up days included) and each machine's own weekdays. |
| `planningSettings`, `updatePlanningSettings` | The planning buffer (working days between a suggested plan's finish and the due date) and the board lead days (working days before the customer's due date an unplanned job needs its board: Board to order's and Board decisions' estimated "Board needed by"). A setting left out stays as it is. |
| `bookProduction` | Good and scrap quantity, time and operator against a machine operation; or, for hand work, the crew size and who leads it, with no hours. Takes the job's planned rolls off stock at the feet used (`rollUsed`, else the planned feet). `bookedAt` dates work typed in later, never after today; every report counts it on that day. |
| `bookToStock` | Receive finished stock from a job onto one or more pallets allocated to it, at the order line's cost, with a reason when it is more than the job made. With `final`, it is checked first (close-out checks): any warning needs a reason, kept on the receipt. |
| `bookProductionToStock` | Book production on a job's step and its finished goods to stock in one transaction (the office's booking dialog on the last step booked complete): both or neither, with every rule `bookProduction` and `bookToStock` apply. |
| `jobCheckFacts` | What a job's close-out checks read: its board issued and what each sheet gives, the order and its over/under allowance, the item's packing, good and scrap booked, the last-off, and the yield tolerance. |
| `closeOutJob`, `listJobCloseOuts` | Reconcile a job, planned against actual, in one transaction: board issued, returned or switched (as a substitute), scrap and good booked on its steps, the finished goods' count corrected on its receipts; and the job's reconciliations. |
| `reverseJobReceipt` | Take a stock receipt back off its pallets while they are untouched. |
| `amendJobReceipt` | Amend a stock receipt to the quantity it should have been, with a reason: the receipt and its job's stock move together (a decrease comes off the job's undespatched pallets). |
| `bookProductionBatch` | Batch production bookings (`PCKt033`): up to 100 bookings in one call, each through `bookProduction`'s rules; each line is booked or refused with the reason. |
| `correctBooking` | A correcting booking (bookings are never edited). |
| `listBookings` | Bookings by machine, job or date (bookings by machine). |
| `pageBookings` | `listBookings` a page at a time with no cap ([paging](#paged-lists)). |
| `issueMaterial`, `reverseMaterialIssue` | Issue board to a job from its stock as a whole (the job's own sheets first, then free ones oldest PO first; one issue row per lot it came off, each with its PO), from one PO lot (`fromPoRef`, as on the load tag) or from one named pallet; or return an issue to the lot (and PO) it came from. |
| `completeOperation`, `completeWorksOrder`, `reopenWorksOrder`, `cancelWorksOrder` | Close out operations and jobs, and reopen a complete job. |
| `splitWorksOrder`, `mergeWorksOrders`, `mergeableJobs` | Split a job nothing was done on, part of its quantity going onto a new job for the same order line (or for stock); merge such jobs of one line, or of stock, into one; and the jobs one can be merged with. |
| `holdWorksOrder`, `releaseWorksOrder` | Put an open job on hold with a reason, so no timer is started or resumed on it, and take it off again. Its plan stays, and the office can still book it. |
| `setJobCadReady` | Mark a job's CAD ready, or take the mark off (`estimating.edit` or `production.edit`). Who and when show on the job and on planning; it stops nothing. |

### Production plan: `ProductionPlanRpcs`

Old program: `PCKe026` (Production Plan / Production Planning).

| RPC | What |
| --- | --- |
| `productionPlan` | Jobs due in a range with their order line (customer PO and reference), route, next machine, the machines of steps with no run speed, and pallets, and their board: grade, supplier, board PO and when it is due, sheets needed, board in stock and where. Filters on whether the board is in stock (the material availability view), and narrows to one customer or one sales order. |
| `pageProductionPlan` | `productionPlan` a page at a time with no cap ([paging](#paged-lists)). |

### Purchasing: `PurchasingRpcs`

Old programs: `POPt001`, `PCKt005`, `PCKt016`, `PCKt018`, `PCKt006`, `PCKt008`, `PCKe007`,
`PCKe019`.

| RPC | What |
| --- | --- |
| `listPurchaseOrders` | POs by supplier, type, outstanding, date. A search finds the PO number, the supplier, the supplier's own order number, a job, an item or part, a board grade, a size, a line's words, a delivery note and a load tag. |
| `listPurchaseOrdersSentToOldAddress` | Open POs, delivered straight to a customer, whose supplier was sent another address than the PO gives now: number, supplier and when it was sent. Of sales orders (`orderNos`), of a delivery address, or of a customer; asked after any of them is saved (departures.md, "A sent PO says when its address moves"). Anyone who sees orders or purchasing. |
| `setPurchaseOrderSupplierNo` | The supplier's own number for a PO, typed from their acknowledgement; blank clears it. For finding the PO: it is on no document, and entering it does not unlock a printed PO or mark it changed since sent. |
| `pagePurchaseOrders` | The purchase order list a page at a time with no cap: search (PO, supplier), types, statuses (part received is open with goods in) and outstanding only, sorted by number, supplier, type or date ([paging](#paged-lists)). `noPriceLines` counts the lines its value is without, as nobody has priced them. |
| `listPurchaseOrderLines` | Lines across POs: by supplier, part, job, category, order, due or expected date (the supplier's ETA, else the due date), outstanding, unacknowledged; sorted by due, expected or order date (PO order book, chase list, collection schedule), or by collection status. Each line carries its acknowledgement, expected and received values, the customer and spec it is for, the sales order line it is bought for (with its due date and the customer's PO), the pallets and area still to come, its collection status and the collection trip it is on (with that trip's date). |
| `pagePurchaseOrderLines` | `listPurchaseOrderLines` a page at a time with no cap ([paging](#paged-lists)). |
| `setPurchaseOrderLineAcknowledged`, `setPurchaseOrderLineExpectedValue` | PO order book entries (`PCKt008`): the supplier's acknowledgement of a line (who and when), and the value the buyer expects to be invoiced (needs `costs.view` too). |
| `getPurchaseOrder` | Header (with who raised it, and the customer's delivery address when the supplier delivers there), lines with values and received quantities (and, on board still to come for a job that waits for it, the day the job runs: `runsOn`), receipts, each time it was sent and whether it changed since (`sendState`), with the delivery address the supplier has when the PO now gives another (`supplierHasAddress`). |
| `createPurchaseOrder` | Sundry, board (job or stock; sheets per MSF, chipboard rolls in pounds per ton; board only of a grade the supplier supplies), stocked-product and back-to-back POs, all numbered from one series; delivered to our works, the customer, or blank (no address). A quantity, price or charge that is probably a slip is asked about first, here and on every save of PO lines or charges ([Is that right?](surprising-numbers.md)). |
| `updatePurchaseOrder` | Its supplier until it is first sent (prices kept, so the same currency, and no board lines), notes, delivery, supplier address, exchange rate (foreign POs). A back-to-back PO set to deliver to the customer goes wherever its sales order goes. Refused while the PO is printed (locked). `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `setPurchaseOrderCharges` | What the supplier charges beside the lines (tariff, freight, ink, setup, pallets), in the PO's currency: in the PO's value and print, waiting to be billed. Replaces the list; one a supplier invoice bills stays as it is. Not once the PO is printed or cancelled. Needs `costs.view` too. `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `addPurchaseOrderLine`, `updatePurchaseOrderLine`, `completePurchaseOrderLine`, `cancelPurchaseOrderLine` | Line maintenance with the open / part received / complete states; expense coding on sundry lines, pack size and supplier ref on bought-in lines, local price on foreign POs. A printed PO's lines are locked, except for the job of a sundry that isn't stocked. `updatePurchaseOrderLine` takes `opened` too. `completePurchaseOrderLine` with `askForRest: false` closes a line short without asking the supplier for the rest. |
| `cancelPurchaseOrder` | Cancels every line of a PO and asks the supplier for nothing more: what was still to come and its open asks to send the rest go. Once goods have come it needs `received`: `keep` closes the lines at what came, `cancel_receipts` cancels each receipt as `cancelGoodsReceipt` does, all or none (needs `goods.receive`). |
| `recordPurchaseOrderSent` | Records that a PO went to the supplier: how (email, phone, post, other), to whom, a note, who and when. Each send is kept. The first send locks the PO. |
| `listPurchaseOrdersToPrint`, `listBoardOrdersToPrint`, `markPurchaseOrdersPrinted` | Board orders in one print run (`PCKp005` batch, `PCKp045` selection): the POs picked, or those of a type, supplier, order dates and Print board orders tab (stock board or job orders; not printed yet only, if asked). `listBoardOrdersToPrint` lists one tab's open board POs not yet printed or sent (or its recently printed ones) with their lines, sheets, MSF and due date. Marking them printed locks them: the header and lines cannot change, while receiving, completing and cancelling stay open. |
| `unlockPurchaseOrder` | Unlock Printed PO (`PCKs016`): clears the lock so the PO can be changed and printed again; the last unlock is kept. |
| `listStaleBoardOrderLines`, `cancelPurchaseOrderLines` | Delete Board Orders (`PCKs003`): open board lines with nothing received, ordered before a date, for no live job or sales order, narrowed by a customer code range; then cancelled together, all or none, by the rules of `cancelPurchaseOrderLine`. |
| `pageStaleBoardOrderLines` | `listStaleBoardOrderLines` a page at a time with no cap ([paging](#paged-lists)). |
| `listSupplierRequests`, `getSupplierRequest`, `createSupplierRequest`, `updateSupplierRequest`, `recordSupplierRequestSent`, `recordSupplierRequestReply`, `cancelSupplierRequest` | Supplier quote requests (`SupplierRequestRpcs`; `PCKt001dq`, `PCKp023`): a supplier, a kit list of up to twenty items (`PCKt001dk`), each an item or a description with up to eight quantities, and a reply-by date; printed from the browser and marked sent (how and to whom), then the supplier's price per quantity entered (needs `costs.view`). Changeable while a draft. `quoteNo` is the quote the prices are for. Drawings go on it as attachments (kind `supplierRequest`). Needs `purchasing.edit` or `estimating.edit`. Whoever asked, and the author of the quote it is for, hear when the reply is due and when it comes in. An item can be board sheets (`board`: a grade and size), and its price can be per another unit than it is counted in (`priceUnitCode`: sheets priced per MSF). `otherSuppliers` makes the same request to up to seven more suppliers; `groupNo` ties them together. |
| `askOtherSuppliers` | A draft request to each of more suppliers for the same things as one already made, compared with it. |
| `supplierRequestChoices` | For each price on a reply: the PO line it makes (board per MSF), what stops it, and the kept prices it would change, for buying and for quoting, now and then. Needs `costs.view`. |
| `raiseSupplierRequestOrder` | Raise a PO to the supplier at chosen prices, one an item, all of one kind (board, bought-in or sundry); `keepPrices` keeps them as the supplier's too. Needs `purchasing.edit` and `costs.view`. |
| `keepSupplierRequestPrices` | Keep chosen prices without a PO: the supplier's grade price for orders of that size, or its price for a bought-in product, and for board the tier of its price list that quotes start from. |
| `pageSupplierRequests` | `listSupplierRequests` a page at a time with no cap ([paging](#paged-lists)). |
| `listPurchasableParts` | What a supplier can be sent a stocked-product PO for, with the price on file: bought-in, receive-to-stock items, and stocked parts of the kind Other (tape, wrap), which have no item. |
| `listSupplierPartPrices`, `upsertSupplierPartPrice`, `deleteSupplierPartPrice` | A supplier's price, unit, pack size and reference per bought-in product. `opened` is the price as the form had it: refused when somebody else changed the same field since. |
| `receiveGoods` | A GRN against PO lines; stocked lines become pallets at the PO price, job board is allocated to its job. A stocked line is split by the item's pallet quantity (one pallet when it has none, or when that makes more than 200) unless `pallets` says how (quantities to 2 decimals that add up to the line's; never on board). Up to 10% over the ordered quantity is booked once confirmed (`acceptOverReceipt`); more is refused with `OverReceiptRefused`, except on roll (`per_ton`) lines, which are booked over 10% once confirmed and flagged. Records damaged quantities with a note. A complete line takes a receipt only once confirmed (`acceptCompleteLine`). A foreign PO's stock is costed at its exchange rate. With `directToCustomer`, on a PO that delivers to the customer, it closes the lines and puts nothing into stock; that receipt alone needs only `purchasing.edit`, any other `goods.receive`. A stocked line's `locationCode` is where its pallets are put (the main warehouse when left out); a pallet can name its own. Refused for board and for lines never stocked. |
| `receiveSupplierDelivery` | One supplier delivery note over lines of several of the supplier's POs: one GRN per PO, each with the delivery note number, all booked or none. |
| `enterBackToBackOrder` | A back-to-back order: the sales order and the supplier's back-to-back PO for its lines (sales line n on PO line n), in one transaction, to one of the customer's delivery addresses or the account's own; the supplier delivers to our works, to that address, or as arranged. Needs `orders.edit` too. |
| `listGoodsReceipts`, `getGoodsReceipt` | Receipt history. |
| `goodsReceiptTags` | What the load tags of a receipt's pallets say: item, customer, order, job, and each pallet still in stock. Board gives its sheets and the item it was bought for, with no pallets. None for rolls. |
| `pageGoodsReceipts` | `listGoodsReceipts` a page at a time with no cap ([paging](#paged-lists)). |
| `cancelGoodsReceipt` | Cancels a GRN booked by mistake: its pallets are emptied, its quantities come off the PO lines (which reopen), its follow-ups are cleared, and outwork it booked comes off the job step, which reopens. Refused once its stock has been issued, moved, allocated, adjusted or despatched, or when its job is no longer open. The GRN is kept, marked cancelled. One of goods delivered straight to the customer (`directToCustomer`) needs a `reason`, and only `purchasing.edit`; any other needs `goods.receive`. |
| `listPurchaseFollowUps`, `clearPurchaseFollowUp` | What to take up with suppliers: damaged or over-received goods and goods billed that have not come (ask for credit; the last goes by itself when they come) and lines closed more than 10% short (ask them to send the rest); cleared by staff, recording who and when. |
| `acceptReceivedBoard` | Accepts a receipt line's sheets that came as another size or grade than was ordered (`receiveGoods` with `notAsOrdered` sets them aside), so they count for their job. |
| `pagePurchaseFollowUps` | `listPurchaseFollowUps` a page at a time with no cap ([paging](#paged-lists)). |
| `rollNeeds` | The rolls a won chipboard partition or sheeter quote (or the spec made from it) needs, by grade and roll width, in MSF, linear feet, pounds and tons, with the roll part's free stock and stock on order. |
| `raiseRollPurchaseOrder` | A board PO for those rolls in one action: MSF converted to pounds at each roll part's basis weight (adding missing roll parts), priced per ton, for general stock. |
| `listJobBoardProposals` | Jobs on mill board short of board, each with a proposed board PO line (the spec's sheet size, the sheets needed less those still on order, held or issued, the spec's supplier at its band price; a job with some board is proposed as a top-up once short by more than the supplier's tolerance) and hints: the supplier's minimum, a price break, a cheaper supplier, a cheaper stock sheet, the shipping tolerance (go-live questionnaire U1, U2). A spec with a second component's blank gets a second line (`component` 2) for that component's sheet, covered only by board of that size. Free sheets of exactly the line's grade and size, left over from other jobs, come off what it orders (`freeSheets`), each counted for one job; a job they cover is listed with 0 to order until they are held for it. Leaves out a job whose order has shipped. |
| `listJobsWithoutBoard` | Open jobs on mill board whose spec names no board, and nothing ordered, held or issued for them, their order not shipped yet: Board to order cannot propose them. Both lists take a job due-date range. |
| `raiseJobBoardPurchaseOrders` | The lines a buyer confirmed, as one board PO per supplier with each line for its job and component, at that component's sheet size (adding the board part of the grade and size when missing). Free sheets of the job's own size that make up what is not ordered are held for it. |
| `holdFreeBoardForJob` | Holds the free sheets of a job component's own grade and size (`freeSheets` on its Board to order line) for the job, so fewer are bought, or none (`purchasing.edit`). Refused when there are none left for it. |
| `listKitPartProposals` | Bought-in components open kit jobs are short of, less what is used, held or on order for the kit, each with a proposed PO line (the kit spec's supplier, at that supplier's price on file, else the kit spec's cost). |
| `raiseKitPartPurchaseOrders` | The kit part lines a buyer confirmed, as one bought-in PO per supplier (bought-in specs apart from other parts) with each line for its kit job, so goods-in holds the parts for the kit. |

### Expected deliveries: `ExpectedDeliveryRpcs`

No old-system program (Trello card gzqTGmMy): when the office expects each PO line still to
come, kept apart from its due date, which locks once the PO is sent. Reading needs
`stock.view`, so the forklift drivers (Shop floor) see it; changing needs `purchasing.edit`.

| RPC | What |
| --- | --- |
| `listExpectedDeliveries` | Every PO line still to come (not drop-shipped to a customer), by kind (sheets, rolls, bought-in boxes, dies and plates, other) and supplier, up to a day: its ETA (the office's, else its collection trip's day, else its due date) with morning or afternoon, status (not confirmed, confirmed, late, part received), days after the due date, sheet size and grade, quantity and pallets still to come, the customer and job it is for, the day the job is planned to run (and whether the ETA is after it), where it is unloaded and the last change. |
| `setExpectedDeliveryEta` | Sets the ETA of up to 200 lines at once, with morning or afternoon, confirmation and a short note, each change recorded with who and when. |
| `setExpectedDeliveryDetails` | A line's unload spot (staging or a machine) and the pallets coming, when the office knows better than the estimate. |
| `listExpectedDeliveryChanges` | Every ETA change of a line, newest first. |

### Board sourcing decisions: `BoardDecisionRpcs`

No old-system program: the office sends a job for a board decision, whoever holds
`purchasing.decide` chooses stock sheets or an order and from which supplier, and the office
processes it ([departures](departures.md#board-sourcing-is-decided-then-processed)).

| RPC | What |
| --- | --- |
| `listBoardDecisions` | Decisions by status or job (open ones by default), each with its job, its customer's due date and when its board is needed (as Board to order works it out), the board it needs and has on order, held or issued, the decision and its history. Prices need `costs.view`. |
| `sendForBoardDecision` | Sends an open job on mill board for a decision, with a note; one sent back goes again on the same decision. Needs `orders.edit` or `purchasing.edit`. Order entry offers it per line. |
| `getBoardDecisionOptions` | What the decider chooses from: the job's proposed board order (sheet size, sheets still short, suppliers with their price bands) and the free stock sheets of its grade; and what each of its other components (a second component, an inner sleeve) is short of. |
| `decideBoardSourcing` | Stock sheets (any stock sheet, of any grade, sheets no more than are free and not promised to another open job; the blank must fit) or an order (a supplier of the grade, sheets, price, due date), with a note; changeable until processed. `withOtherComponents` has processing order the job's other components too. |
| `listStockBoardSheets` | Every stock board sheet with free stock, of any grade, with its grade, flute and liner read from the grade's text, size, free sheets (less those promised to open jobs, which `promised` gives; job `woNo`'s own count as free) and cost (blanked without `costs.view`): the stock board picker's list, on Board decisions, Board to order and issuing a sample's board. Needs `stock.view`, so the shop floor can pick a sample's sheet. |
| `useStockBoardForJob` | Board to order's "Use stock board": sends the job for a decision (or takes its open one) and decides stock sheets on it in one step (`purchasing.decide`). |
| `returnBoardDecision` | Sends a decision back to the office with a question, which is required; whoever sent the job for the decision is told on the bell. Sending it again (`sendForBoardDecision`) carries the office's answer, and tells whoever sent it back. |
| `processBoardDecision` | Raises the board PO for an order decision, for the job, refused once its board is covered; marks a stock decision processed, its job sheet printing the stock sheet. `issue` (sheets, a PO, the extra percent) issues a stock decision's sheets to the job in the same transaction, by `issueMaterial`'s rules and permission, so the docket prints them as issued: `issuedSheets` says how many. Refused for board on order, for a decision changed since the user opened it (`wasDecidedAt`), for a job with board already issued, and when there are not enough sheets (`InsufficientStock`); nothing is then processed. With `withOtherComponents` it also orders the job's other components as Board to order proposes them, on the same PO when it is the same supplier (`otherOrders` lists any other PO), or holds free sheets that cover them. |
| `cancelBoardDecision` | Cancels an open decision with a reason; cancelling or completing the job cancels it too. Needs `orders.edit` or `purchasing.edit`. |

### Supplier returns and invoices: `SupplierReturnRpcs`, `PurchaseInvoiceRpcs`

Old programs: `PCKt001err` (Return), `PCKp062`, `PCKt017` (with `PCKt017d`, `PCKt017s`),
`PCKt008a`, `PCKp066`.

Supplier invoices are matched in RL One, by Purchasing or Accounts (`purchasing.edit` or
`invoicing.edit`; [departures.md](departures.md), "Supplier invoices are matched in RL One"); nothing
is sent to an accounting system. `markPurchaseInvoicesPosted` records the hand-off, as
`markInvoicesPosted` does for sales invoices. Every invoice RPC needs `costs.view` too. One dated in a
closed accounting period is refused.

| RPC | What |
| --- | --- |
| `returnToSupplier` | Send goods back from a receipt line, with a reason, in one transaction: the quantity comes off the receipt's pallets (free ones first) and off the PO line's received quantity, unless the goods are kept in stock for a credit ("Retain Stock"). The line reopens when the supplier is to send them again; otherwise it keeps its state and a follow-up asks for credit. Goods the supplier has billed go back too: the answer says on which invoices and at what (the goods not billed go first, then the latest invoice), and a follow-up asks for that credit even when a replacement comes. Refused on a cancelled receipt, beyond what is left of the line, when the stock is no longer on its pallets, and on lines that pay for outwork or a back-to-back job (cancel the receipt). A receipt with returns can no longer be cancelled, unless they are. |
| `cancelSupplierReturn` | Undo a return recorded by mistake, with a reason, in one transaction: the goods go back on the pallets they came off and onto the PO line, and its open credit follow-up is cleared. It stays listed, cancelled. Refused once the follow-up has been cleared (the credit was dealt with) or the replacement has been received. |
| `listSupplierReturns` | Returns by supplier, receipt, PO, date and cancelled or not (`PCKp062`), with their value at the PO price, the supplier invoices that had billed them and the follow-up still asking for the credit (values blanked without `costs.view`). |
| `listUnallocatedReceipts` | Receipt lines with a quantity no supplier invoice covers (received less returned out of stock, less matched), with its value at the PO price in the PO's and the home currency and the expense account its invoice line starts with, optionally as at a day (`PCKp066`, the goods-received-not-invoiced accrual). The home value is null on a PO in another currency with no exchange rate. |
| `receivedNotInvoiced` | The accrual as at a day: the same lines (the oldest 5,000) with the line count and home total of all of them, and how many are on a PO with no exchange rate, which the total leaves out. |
| `billedNotReceived` | The other half, as at a day: goods on supplier invoices that have not come, and goods sent back that the supplier has not credited, by PO line, with the invoices that bill them and the home total. Needs `costs.view`. |
| `listPurchaseVariances` | Invoice lines billed off the PO price, charges with no receipt and credits, by supplier and invoice date, with the PO, the job it was bought for and the difference in the invoice's and the home currency. |
| `allocatePurchaseInvoice` | Match a supplier's invoice (number, internal ref, dates) to receipt lines of that supplier and currency: all that is unmatched or part of it (a split), at the PO price or the invoiced value, which needs `acceptVariance` when it differs; charges with no receipt (delivery). A line's expense account is the one given, else the PO line's, else the supplier's default nominal; a charge has only the one given. A new invoice with no `dueDate` takes it from the supplier's payment terms. `taxes` is the tax as the supplier printed it, by tax code. A charge may bill a charge on a PO (`poChargeId`) or name the PO or job it is for (`poNo`, `worksOrderNo`), whose cost it goes on. The same invoice number again adds to the entered invoice. A bill for more than came is refused unless `acceptNotReceived` is set: the extra is then kept as billed and not received, and `orderLines` does that for goods of which none has come. Dated in a closed period, it keeps its date and counts from the first open day (`accountingDate`). |
| `recordSupplierCredit` | A supplier's credit note: what is credited and its tax, keyed above 0 and counted below zero, optionally against an invoice (`creditedInvoiceId`) and settling the follow-ups that asked for it. Moves no stock. |
| `listUnbilledPurchaseCharges` | Charges on purchase orders no supplier invoice bills, by supplier and optionally as at a day, and whether any of the PO has come in; the home value is null on a PO with no exchange rate, as for receipts. |
| `listLandedCosts` | Purchase orders with charges, by supplier, PO and order date: goods received, charges expected and billed, and what the goods landed at, in C$. A PO in another currency, or a charge on it, with no exchange rate is marked `noRate` and has no C$ figures. |
| `getSupplierPostingTotals` | The same filters as `listPurchaseInvoices`: counts and totals by currency, day, expense account and tax code, and the documents to look at before keying them. |
| `updatePurchaseInvoice` | Correct an entered invoice's number, internal ref, dates, notes, tax and its lines' expense accounts; History keeps what they were. Needs `purchasing.edit` or `invoicing.edit`. Refused once posted, and for a number the supplier's other invoice has. |
| `removePurchaseInvoiceLine` | Clear a receipt or charge from an entered invoice; the last line takes the invoice with it. |
| `listPurchaseInvoices`, `getPurchaseInvoice` | Invoices and credit notes by supplier, type, status, date, due by a day (then soonest due first), number and the PO or PO line they bill (`PCKt008a`); one with its lines and each line's variance from the PO price. |
| `pagePurchaseInvoices` | `listPurchaseInvoices` a page at a time with no cap ([paging](#paged-lists)). |
| `purchaseInvoiceTotals` | The same filters: how many invoices match and what they come to, by currency, and with `dueBy` how many of the rest have no due date. |
| `exportPurchaseInvoiceLines` | The same filters, or named invoices (`ids`, a batch just posted), line by line with each invoice's values (GRN, PO, expense account, PO and invoiced value), oldest first: accounting's CSV file (`PCKt017`). At most 50,000 lines. |
| `markPurchaseInvoicesPosted` | Accounting has keyed the invoices, with its reference: they no longer change. |
| `markPurchaseInvoicesExported` | Record that accounting is given these (the export file does it), so a change to what it keys sets `changedSinceExport`, which `listPurchaseInvoices` filters by. With `corrected`, that QuickBooks has been corrected too, which clears it. Needs `invoices.issue`. |
| `undoPurchaseInvoicesPosted` | Take back a "Mark posted" made by mistake, with a reason: the invoices are entered again and can change. Who undid it, when and why stay on the invoice and in its history. |

`listPurchaseOrderLines` carries each line's supplier invoices, invoiced quantity and value,
and "Inv Comp" (complete, and everything received is invoiced). A receipt on a supplier invoice
cannot be cancelled until it is cleared from the invoice.

### Outwork: `OutworkRpcs`

Work a supplier does for us: one step of a job's route, or an order line's whole item
(go-live questionnaire P9). Goods come back through `receiveGoods` on the purchase order,
which books and completes the step, or puts the bought item into stock for its line.
docs/departures.md, "Outwork".

| RPC | Purpose |
| --- | --- |
| `listOutwork` | Steps and whole items with suppliers, for one job, one order or all open: to order, ordered, out, part back, back; what was sent and received; when it is due back. `quoted` is what the job's quote priced a step at: supplier, price and shipping at the job's quantity (money with `costs.view`). |
| `raiseOutworkOrder` | The subcontract PO for a job step: a sundry PO, category out work, linked to the job and step, in sheets for a step before the job is cut (`inSheets`); or, called off against the supplier's blanket PO (`WIPm007`), a new line on that open outwork PO. `shipping` goes on the PO as a charge; `onSheets` says how many sheets pieces go out as. |
| `raiseLineOrder` | The back-to-back PO for an order line's whole item; its job, if any, comes off the plan. |
| `recordOutworkSend` | Pieces sent out to the supplier against the PO line; a negative quantity corrects. |

### Shop floor: `FloorRpcs`

Old program: `PCKt037` (its run screen, `PCKt037a`). Tablets at the machines with live setup,
run and downtime timers (go-live questionnaire P2, P3, X3, 2026-12-14). A stopped timer is an
ordinary booking through `bookProduction`'s service, so the booking rules apply.

| RPC | What |
| --- | --- |
| `floorMachine` | One machine's tablet: the timers running on it (several only for multi-op steps) and its operations planned for today or earlier and still to do, in the planning board's run order, each with its step of the job (current, in progress, later and what it waits for). |
| `floorJob` | A job by its number (scanned from the job sheet) on that machine, planned or not. |
| `startTimer` | Start setup, run or downtime (with an optional reason) on a job operation. One timer per machine; refused when the job could not be booked (board not issued, closed, with a supplier) and for kits and hand work, which are booked by crew. |
| `stopTimer` | Stop it and book its hours, less any pauses and with the time held on the operation by timers stopped for now; a run also takes good, scrap and a waste reason, and can finish the operation. `workedMinutes` books a clock left running for the time it really ran, on the day it ran, with its count on the day it is stopped. Time before the plant's midnight is a booking of its own, on that day. Can start the next timer (setup to run, run to downtime and back) at the same moment, for the same operator or for the one taking over at a shift change. |
| `runningTimers` | Every timer on a machine now, paused ones included, for the job and planning screens. |
| `setTimerHelpers` | Say who else works a running timer (at most 6), or take them off. They carry on to its next timer and show on the booking; hours and costs do not change. |
| `pauseTimer`, `resumeTimer` | Pause a setup or run timer (with an optional reason: break, lunch, another job, waiting, other) and carry on. Paused time is not booked; a paused timer still holds the machine. |
| `holdTimer` | Stop for now: a setup or run timer stops without a booking and frees the machine; its time, less pauses, is booked with the next timer stopped on the same operation, to whoever ran it on the day they ran it. |
| `updateTimer`, `discardTimer` | The office puts a running timer right (start, operator, what it times, reason; a start over time already counted on the machine is refused unless `overBooked`) or throws it away without booking. |
| `floorOperator`, `linkMyOperator` | The operator code the signed-in account is linked to, and linking it the first time. |
| `listOperatorAccounts`, `setOperatorAccount` | The office's list of operators and the Microsoft 365 account each signs in with. |
| `floorNotices` | Planning's notices still showing on the floor (sent in the last 7 days, not withdrawn), newest first, with which tablets closed each, who and when. |
| `sendFloorNotice`, `withdrawFloorNotice` | Send a notice to every tablet or to chosen machines (a machine with sizes is one tablet), and take it off every tablet. |
| `closeFloorNotice` | A tablet closes a notice; `floorMachine` returns the notices that tablet has still to close. |
| `reorderFloorJobs` | The operator's own run order for today (Trello card 102): the operations given first, in that order, then the rest of the day's list; behind ones given move to today. The planning board shows the new order; other days are planning's. |
| `itemRunNotes`, `addItemRunNote` | Notes for next time on an item (Trello card 102), for one machine or the whole item, with who wrote each and when; the floor adds them from the job screen. |
| `updateItemRunNote`, `deleteItemRunNote` | Put a note right or remove it: who wrote it, or the office (`production.edit`). |

### Sheet requests and the Forklift screen: `SheetRequestRpcs`

Beyond the old system (Trello card 1mJYpwWj; [sheet-requests.md](sheet-requests.md)).

| RPC | What |
| --- | --- |
| `machineSheetRequests` | A machine's tablet: whether its planning line takes requests, and its open requests and those of today. |
| `requestSheets` | Ask the forklift for the next load for a step (sheets on its first step, the work of the machine before on a later one), now or in 15 or 30 minutes, or for a pallet pickup, empty pallets or scrap removal. Refused while the line is off and while the same request for the step still waits for a driver. |
| `cancelSheetRequest` | The operator calls a request off before it is delivered. |
| `forkliftBoard` | The Forklift screen: open and recent requests, each line's running job and next steps with sheet size, sheets, board and its ETA. |
| `takeSheetRequest`, `deliverSheetRequest` | A driver's Got it (on the way, with who took it) and Delivered. |
| `sheetRequestMachines`, `setSheetRequestsOn` | Which planning lines take requests, and turning one on or off (Setup › Machines). |

### Problems from the shop floor: `FloorProblemRpcs`

Beyond the old system (Trello card 118; [floor-problems.md](floor-problems.md)).

| RPC | What |
| --- | --- |
| `machineFloorProblems` | A machine's tablet: whether its planning line takes problem reports, and its problems not fixed yet and those fixed today. |
| `reportFloorProblem` | Report a problem with the job open on the tablet: its kind, whether the machine is stopped, an optional note and a photo already in the job's Documents. Fills in the machine, operator, item, and the board's supplier and PO or the die's or plate's number, and alerts the people set for the kind on the bell. Refused while the line is off. |
| `listFloorProblems` | The office list: problems not fixed yet (stopped machines first, then the longest waiting), those fixed in the last 30 days, or one job's. |
| `answerFloorProblem` | Seen or Fixed, with a short reply the tablet shows. Anyone who sees jobs may answer. |
| `floorProblemSettings`, `setFloorProblemsOn` | Which planning lines take problem reports, and turning one on or off (Setup › Machines). |
| `setFloorProblemRecipients` | Who each kind of problem alerts: people and roles. With nobody set, everyone with the Admin, Manager or Production role. |

### Stock: `StockRpcs`

Old programs: `PCKp046`, `PCKt001s`, `STKw002`, `PCKt010`, `PCKt012`, `PCKm007`, `PCKp048`,
`PCKp078`, `PCKt019`.

| RPC | What |
| --- | --- |
| `listParts`, `getPart` | Parts (finished, board, other) with physical, free, allocated and on-order quantities, and pallets. |
| `pageParts` | `listParts` a page at a time with no cap ([paging](#paged-lists)). |
| `createPart`, `updatePart` | Board sizes, chipboard rolls (width and basis weight, stocked in pounds) and other stocked items; minimum and re-order levels, sheet cost. `updatePart` takes `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `listPallets` | Pallets by part, customer, job, location, finished or material stock; free only; board held for an outstanding job with none issued yet. Each pallet carries its part's description and kind. `palletId` finds one pallet by its number, used up or not; `locationCode` is matched whatever its capitals and spaces. |
| `pagePallets` | `listPallets` a page at a time with no cap ([paging](#paged-lists)). |
| `openPalletCounts` | How many pallets have stock, and how many of those are allocated to a job. |
| `adjustStock` | Add or remove stock with a reason; a new pallet can take a reference, a job and a cost. With no cost, a new pallet of a finished part takes its item's cost (the costing of the break at or below the quantity, else of the smallest break) and any other part its own unit cost; `adjustPalletStock` does the same. `movedOn` dates it when it is keyed later (default today, never ahead); `adjustPalletStock` and `recordWarehouseUse` take it too. Shared stock (board, rolls, bought-in parts) needs `confirmSharedStock`. |
| `adjustPalletStock` | Adjust Pallet Stock (`PCKt010`): new quantities for several of a part's pallets and new pallets (number × quantity, location, reference, job, cost), with one reason, all or nothing. |
| `recordWarehouseUse` | Used in warehouse: take stock out for RL's own warehouse team, from a chosen free pallet or free pallets oldest first (never a job's), as `warehouse_use` movements with an optional note. Parts are marked with `updatePart` `warehouseUse` and listed with `listParts` `warehouseUseOnly`. |
| `transferStock` | Move stock from one part to another (e.g. to a new spec version), onto a new pallet at a chosen location and warehouse. |
| `listLoadTags` | What the load tags of up to 200 pallets say, in the order asked: the item and its size, the quantity, and the order and customer the goods are for, from their job or the PO line they were bought on. Any pallet, made here or not; one that is gone is left out. |
| `splitPallet` | Split a finished pallet: so many boxes onto a new pallet with the same part, job hold, location, warehouse and cost; the rest stays on the original. Both then need a new load tag; the stock audit shows the split as a transfer out and in. Board is not split. |
| `movePallet` | Put a whole pallet at another location. Its part, job, quantity and cost stay; the stock audit shows the move. Board has no location. Shop floor may, as the forklift driver. `from` is where the person moving it last saw it: refused (`PalletsMoved`, with where it is now, who moved it and when) when it is no longer there. |
| `movePallets` | `movePallet` for up to 200 pallets, all or none. Undo is the same moves the other way round. |
| `allocatePallet` | Reserve a pallet for a job, or free it. |
| `listStockMovements` | The stock audit, with who made each movement, when it was keyed and the day it happened (`movedOn`, which the date filters go by). Each movement says the location it was at. |
| `pageStockMovements` | `listStockMovements` a page at a time with no cap ([paging](#paged-lists)), by the day each happened: the latest first, or `oldestFirst`. |
| `stockAdjustmentTotals` | Stock adjustments, stocktake variances, warehouse use and trim between two dates, by asset account and cause: what went on, what came off and the net, at each pallet's own cost, for the period-end journal. Counts the movements of stock at no cost. Needs `costs.view`. |
| `stockValuation` | Quantity, average cost, value and asset account per part as at a date, by the day each movement happened (`movedOn`), not the day it was keyed, with the raw material, work in progress and finished goods figures and stock by asset account. `noCostQty` is stock held at $0 that should have a cost, and `noCostOnly` lists and totals only those parts. `dayEnd` is the value at the end of the day by the dates on the documents, as the valuation reports have it, and `datedLater` what paperwork dated later will change it by. |
| `minimumStockList` | Parts against their minimum and re-order level: all with one, or physical, free + on order, or free + on order − open requirements below the minimum or at or below the re-order level, flagged to re-order; by part range and style (`PCKp042`). |
| `listStockBoard` | Board stock (`PCKm007`): each stock sheet size (and job board, if asked) with grade, ECT, width × length, on hand, set aside, allocated, on order, required, available, the jobs short of it (`shortFor`), for a custom sheet what its jobs still have to buy on Board to order (`toBuyForJobs`: in available, but never re-ordered here), minimum and re-order level, usage a week over 4, 13 and 52 weeks, weeks of cover, the quantity and levels suggested from usage, the last price paid, whether it is below its minimum or due a re-order, the sheets that bring it back up, and the suppliers that sell its grade priced for them. Costs and prices are blank without `costs.view`. |
| `raiseStockBoardPurchaseOrders` | The stock sheet sizes a buyer ticked, as one board PO per supplier to general stock, at the supplier's band price, else the last price paid them for the grade, unless one is typed (for a supplier whose breaks count the whole order, the band of the PO's total area). |
| `reviewStockBoardOrder` | Stock sheets being ordered, worked out without ordering: each size's MSF, price tier and next cheaper break, weeks of cover now and after at its usage, the suggestion from usage beside the next break and the re-order level, and each supplier's PO total against its minimum; with `poNo`, that board PO's other lines count. Money is blank without `costs.view`. |
| `setStockBoardSettings` | A stock sheet size's minimum, re-order level, target and maximum weeks of cover, and sheets per bundle. |
| `listRollGrades` | Roll stock (Trello card 72): every roll grade with its basis weight (lb per 1,000 sq ft), caliper, whether it is directional, its supplier, and each width stocked with its minimum on hand (rolls) and full-roll weight. |
| `upsertRollGrade` | Add or change a roll grade and its stocked widths; a field left out of a change is kept; its basis weight is copied to every roll part of the grade. |
| `deleteRollGrade` | Remove a roll grade from setup; its roll parts and their stock stay. |
| `listRollSupplierRules` | Each roll supplier and how its trucks are ordered: the rolls that make a full truck (22 until set), and the most rolls and pounds a truck takes. |
| `setRollSupplierRule` | A roll supplier's full truck in rolls, and its maximum rolls and pounds. |
| `rollStock` | Every roll in stock with its weight in tons, pounds, linear feet and square feet, and the totals per grade and width with what is on order, open job demand and the minimum on hand. |
| `rollJobDemand` | Open jobs sheeted off a roll grade: the stocked width that fits the sheet best (both ways round unless the grade is directional), the linear feet and square feet the job takes with its waste, and what is still to come off the roll after issues. |
| `jobRolls` | A job's rolls (Trello card 99): the rolls planned for it with the linear feet each holds (worked out from the sheet size and quantity unless typed, set-up waste on the first roll), sheets across, cuts and trim, whether a roll is too short; the rolls used when the run was booked; and the rolls of its grade in stock it could run off, the one that wastes least first. |
| `planJobRoll` | Plan a roll for an open job, or change a plan's roll or feet; the feet are held on the roll until the run is booked. |
| `removeJobRoll` | Take an unused roll off a job's plan, releasing its feet. |
| `setJobRollWaste` | A job's set-up waste, linear feet added to its first roll. |
| `rollStockToOrder` | Roll stock to order: for each roll supplier, each width's on hand, on order, open demand and minimum, the rolls it is short, and a full truck proposed (shortages first, then the most-used widths up to the truck's minimum, within its maximum). |
| `raiseRollStockOrder` | One roll PO for a supplier's truck as edited: each width's rolls in pounds at a price per ton, to general stock, adding a roll part where none exists. |
| `listInks` | Ink (docs/ink.md): every ink colour, stock or customer ink, with its customer, supplier and price on file (blank without `costs.view`), unit and pail size, minimum and re-order level, the amount a job usually takes and the least to order, on hand, free, on order and used in the last 90 days, the open jobs still to print with it and what they need, the plates linked to it, and whether it is below its minimum, short for jobs or waiting on a PO, and when it was last counted and by whom. |
| `upsertInk` | Add an ink (a new stocked part, kind other) or change one: colour, type, customer, supplier, the supplier's price per unit on file (`costs.view`), unit (litres for a new ink), pail size (20 for a new ink in litres), minimum, re-order level, amount per job, least to order, in use. |
| `listPlateInks` | A print plate set's colours and the ink each is linked to. |
| `setPlateInks` | Link or unlink a plate set's colours to inks; links for colours no longer on the plate go. |
| `jobInks` | The inks a job prints with, from its item's plate: each with free stock, on order, booked against the job, and whether it is in, on order (or late), to order, or already booked; and the plate colours not linked to an ink. |
| `inkToOrder` | Ink to order: inks whose free stock plus on order does not cover their open jobs, and stock ink below its minimum, by supplier, each with on hand, its last count, the jobs waiting (with the day each is planned to run) and the quantity proposed (at least the least to order, in whole pails for ink bought in pails) and the pail size. |
| `raiseInkOrder` | One sundry PO to a supplier for the inks given, in each ink's unit at the price on file unless one is typed; receiving it puts the ink in stock. An ink with no supplier on file takes this supplier. |
| `countInk` | A count of an ink on the shelf: on hand becomes the amount counted, as stock adjustments whose reason gives the old and new amounts (who and when are on the movement), refused if on hand moved since it was typed; kept as the ink's last count even when nothing changed. Past job costs are untouched. |
| `listPalletSizes` | Empty pallets (docs/empty-pallets.md): every pallet size (a `pallet_type` code) with whether RL stocks it and, for a stocked size, its stock part, supplier, cost per pallet on file (blank without `costs.view`), minimum, usual order, on hand, on order, the open jobs packed on it and the pallets they will still use, the items packed on it, whether it is below its minimum, and its last count (who, when, old and new amounts); retired sizes only when asked. |
| `upsertPalletSize` | Add a pallet size or change one: its description, whether it is stocked (adding its stock part), supplier, cost on file (`costs.view`), minimum, usual order, empty weight and in use. A second active code for the same size is refused, and with `create` a code already there; a size stops being stocked, or is retired, only with nothing on hand or on order. |
| `countEmptyPallets` | Set a stocked size's count: the difference is an adjustment ("Empty pallet count") with who and when; refused when stock has moved since the screen showed it. |
| `addReusedPallets` | Add pallets kept from deliveries to a stocked size, at no cost and with no PO (`pallet_reuse`). |
| `takeOffEmptyPallets` | Take broken pallets, or pallets used otherwise, off a stocked size with the reason; never more than are on hand. |
| `emptyPalletHistory` | A stocked size's changes, newest first: each count, booking, reuse, take-off or receipt as one row with who, when, and the count before and after. |
| `emptyPalletsToOrder` | Pallets to order: stocked sizes whose on hand plus on order is short of what open jobs need plus the minimum, by supplier, each with the jobs and the quantity proposed (at least the usual order). |
| `raiseEmptyPalletOrder` | One sundry PO to a supplier for the pallet sizes given, at the cost on file unless one is typed; receiving it puts the pallets in stock. |
| `locationStock` | Location Stock (`PCKp046`): each part's physical, allocated and free stock per location, finished or material. |
| `customerLocationStock` | Customer Location Stock (`PCKp048`): customers' finished stock per part and location, with the customer's sales area; by customer, area range, location range, or only at customer locations. |
| `locatedStock` | Located Stock (`PCKp078`): stock per warehouse and location bin, finished or material, customer locations marked. |
| `pageLocationStock`, `pageCustomerLocationStock`, `pageLocatedStock` | `locationStock`, `customerLocationStock` and `locatedStock` a page at a time with no cap ([paging](#paged-lists)): the screens load every page, so the whole report shows, prints and downloads as CSV. |
| `transferCustomerLocationStock` | Transfer Customer Location Stock (`PCKt019`): move a customer's finished stock between locations, to and from its customer locations, all lines or none. |

A customer location is a stock location (`location` code) whose attributes name a customer: a
site of the customer's own where RL keeps that customer's finished stock. How it counts for
despatch, invoicing and the valuation is in [departures.md](departures.md),
"Customer locations are RL's stock at the customer".

### Board by the sheet and trim: `BoardLotRpcs`

Board is received, held and issued as sheets, with the sheets left per PO (the PO on the
supplier's load tag) behind each size's total; trim is reused at $0 (docs/departures.md,
"Board is tracked by the sheet, by PO" and "Trim is reused at $0").

| RPC | What |
| --- | --- |
| `listBoardLots` | Board sheets per PO lot (free, or held per job), oldest first: one part's, what a job can be issued, or trim only. Cost a sheet blank without `costs.view`. |
| `traceBoardPo` | Recall tracing from a board or roll PO number: every job and customer order that used it, as sheets, rolls (in pounds), tracked trim or rack trim, what is still in stock, and what was moved or added to trim. |
| `getTrimSettings`, `setTrimSettings` | The trim cut-off: the sheets of one size and grade from which a lot is tracked (50 to start) and the smallest sheet worth tracking (blank = none). |
| `moveToTrim` | Move to trim: sheets into trim stock at $0 by size and grade with their original PO. A job's leftovers keep their cost on the job (not a return); stock board is taken out and written off with a reason (`stock.adjust`). Under the cut-off it needs `acceptBelowCutOff`. |
| `addTrimLot` | Add trim that was never on a job or in stock in RL One (an opening count, sheets found on the floor): size, grade, sheets, the PO on the load tag (null = unknown) and a reason. Goes in at $0 on the trim part `moveToTrim` uses; nothing is taken from a job or stock board, or written off. The same cut-off and `acceptBelowCutOff`. |
| `moveTrimToRack` | A trim lot run down below the cut-off: what is left goes to the trim rack and the count is cleared. |
| `listTrimMoves` | Moves to trim and lots added by hand (`source` `added`), newest first, with who, when and why, and the write-off value of stock board (blank without `costs.view`). |
| `getJobTrim` | A job's rack trim and leftovers moved to trim. |
| `markRackTrim`, `unmarkRackTrim` | Used rack trim: the job ran on uncounted rack trim from a PO (or unknown); no stock moves, and the job no longer waits for board. |

### A customer's own sheets: `CustomerSheetRpcs`

Labour-only jobs: the customer sends the sheets. A receipt is against the job, with no PO, stock or
cost ([departures.md](departures.md#a-customers-own-sheets-are-received-against-the-job)).

| RPC | What |
| --- | --- |
| `jobCustomerSheets` | A job's receipts of the customer's sheets, how many are in, and whether the job runs on them (its item names no board of ours). |
| `receiveCustomerSheets` | Sheets in for an open labour-only job: how many, what they are, the customer's slip, where they were put and the day. |
| `removeCustomerSheets` | Takes off a receipt entered by mistake. |

### Stocktakes: `StocktakeRpcs`

Old programs: `PCKp020`, `PCKp021`, `PCKs007`, `PCKs028`, `PCKp029`, `PCKp030`. Counts are
taken on a scanner or tablet (go-live questionnaire K1, 2026-12-14).

| RPC | What |
| --- | --- |
| `createStocktake` | Freeze a count list: the book stock of every part in scope (finished, material or all; a location; a customer) per part and location, split into numbered count sheets (each location starts one; optionally at most so many lines each). A part and location is on one open stocktake at a time: `StocktakeOverlap` names the open ones and how many lines each has, and `leaveOutCounting` freezes the rest. |
| `listStocktakes`, `getStocktake` | Stocktakes with progress and their book, counted and variance values (`PCKp029`/`PCKp030`), and the count list with book, current, counted, variance, counted value and variance value per line (an uncounted line has no counted value). |
| `listPartStocktakes` | The stocktakes a part was counted on (`PCKt001sa`), newest first: one row per stocktake and location with its status, book, counted, variance, who counted last and when it was posted. A count that agreed with stock is here and nowhere else. |
| `listStocktakePallets` | The pallets with stock on a stocktake's lines, for the printed count sheets: a blank per pallet. |
| `recordStocktakeCount` | Add a count to a line by a scanned or typed part or pallet number (or a line picked from the list); stock found off the list gets a line with a book of 0. Several counters count at once. Stock that has a count is refused (`AlreadyCounted`, naming each earlier count with who and when) until `ifCounted` says replace or add: the same pallet, the same part by part number, or a part by number whose pallets were counted and the other way round. `countsSeen` are the counts the answer was about; if they have changed it asks again. A part listed only at other locations until `foundHere` says it is at this one too. `elsewhere` names the location being counted: a pallet the books have in another is refused (`PalletElsewhere`) until it says `move` (moved here in the books, then counted) or `leave` (counted where the books have it). |
| `importStocktakeCounts` | Counts from a scanner file or spreadsheet in one save, with each refused row's reason. Several rows for one part add up; rows for stock counted before the import come back in `counted` (marked when they are the very same row, a file imported twice), and are sent again with `ifCounted` or left out. A `wholeLine` row (the exported count list's Counted) is refused on a line already counted. |
| `listStocktakeCounts`, `changeStocktakeCount`, `deleteStocktakeCount` | The counts entered (all, one line's or one's own), and correcting or removing a mistaken one while counting. |
| `postStocktake` | Post every counted line's variance (counted − stock now) to stock in one step as `stocktake` movements, each pallet counted by its number set to its count; optionally count uncounted lines as zero. A line whose stock moved after it was counted (`movedSince`) is refused until `confirmMoved` names it with the stock that was looked at. |
| `cancelStocktake` | Drop a stocktake without posting. |

### Stock reports: `StockReportRpcs`

Old programs: `PCKp015`, `PCKp017`, `PCKp016`, `PCKp052`, `PCKp043` (and `minimumStockList`
for `PCKp042`): the stock reports people use (go-live questionnaire R1, 2026-12-14). Each
screen prints and exports CSV.

| RPC | What |
| --- | --- |
| `materialStockList` | Material parts: stock, allocated, free, set aside (came other than ordered: not available), on order, sheets open jobs still need (board bought for a job by its size too), available; by part range. Rolls count in pounds, and other parts what open kits still need. |
| `materialStockValuation` | Material quantity and value as at a date at pallet cost; stock board or bespoke; by part range; per pallet when detailed. At most 5,000 parts are listed; the totals, `lineCount` and `noCostLines` cover all of them. `noCostOnly` lists stock held at no cost. |
| `finishedStockValuation` | Finished stock quantity and value as at a date at pallet cost, by customer, location, part range and style, with the last movement date. Totals, the cut and `noCostOnly` as on `materialStockValuation`. `datedLater` as on `stockValuation`. |
| `customerStockStatus` | Customer finished stock against open order lines and work in production. |
| `finishedStockCover` | Finished items kept in stock, all versions together: used a week over 4, 13 and 52 weeks, weeks of cover, minimum, re-order level and maximum, and how many to make; by default only those outside their levels. |
| `customerStockRetention` | Customer pallets held since on or before a date, with their age and value; by part range and style. |

### Complaints: `ComplaintRpcs`

| RPC | What |
| --- | --- |
| `createComplaint` | What a customer was unhappy with: a reason (`complaint_reason` codes), notes, the date, and the order or BOL it is about. `returnNo` links that return from the start and takes its BOL. Needs `orders.edit`. |
| `updateComplaint` | Change what it says or what it is about, close it with what was done (`outcome`), or open it again. `opened` is the complaint as the form had it: refused when somebody else changed the same field since. |
| `pageComplaints` | Complaints newest first, a page at a time ([paging](#paged-lists)), by customer, order (complained about, or its redo), BOL, return, status, reason and date. |
| `getComplaint` | One complaint with its links: returns, redo orders and jobs, and credit notes, each with its status. A linked return's credit note shows without being linked. A redo or a return's remake carries what its material cost, null without `costs.view`. |
| `linkComplaint`, `unlinkComplaint` | Link a return, redo order, redo job or credit note of the same customer, or take one off. Changes nothing on the record linked. |

### Despatch and invoicing: `DespatchRpcs`, `CustomerReturnRpcs`, `InvoiceRpcs`

Old programs: `PCKt004`, `PCKt009`, `PCKt027`, `PCKt028`, `PCKt031`, `SOPe017`, `SOPe018`,
`PCKm012`, `PCKe013`, `SOPe002`, `PCKt007`, `PCKt013`.

| RPC | What |
| --- | --- |
| `listDespatchableLines` | Open order lines with their job's stock, the part's free stock, what of it is ready once the item's deliveries due first have theirs (`readyQty`; it adds up over lines, as free stock doesn't) and the customer's credit status (delivery requirements); a line with a call-off schedule shows one row per instalment still to deliver, on its date, and one for the quantity no instalment calls off. Filters by customer, due-from and due-to dates and delivery address; each row gives the post code, customer reference, pallets required, its value (with `prices.view`) and how many notes its order has. Each row names the open draft note it is on (`draftNo`; `onDraft` filters on it for the report types "despatch note not printed" and "despatch not confirmed"), the back-to-back PO that delivers it straight to the customer (`dropShipPoNo`, listed even with no stock) and the trip it is planned on (`tripNo`, also a filter). `notifyBeforeShipping` and `invoiceBeforeShipping` say what whoever ships must do first. `lastCarrier` is the carrier the order's last BOL to the address went by. |
| `pageDespatchableLines` | `listDespatchableLines` a page at a time with no cap ([paging](#paged-lists)). |
| `getShippingCustomer` | The customer as whoever ships to it needs it: delivery terms, carrier, standing instructions, what comes first, credit status and other addresses. For roles that can't open the customer. |
| `previewDespatchInvoice` | What the invoice of a shipment not made yet comes to before tax, and the pallets in it: it makes the shipment and undoes it. No figure for callers without `prices.view`, or when the lines can't ship. |
| `createDespatch` | Ship lines of one customer on one note; takes stock from pallets, closes lines, puts lines at a price increase in effect by its date (docs/sales.md, "Increases on open orders"), invoices goods and order charges with tax (the delivery address's tax code, else its province's, else the account's), each invoice line with its order and customer PO, all in one transaction; make-only (`works_only`) lines get no invoice line, and a despatch with nothing to bill raises none. On-stop customers are refused, and so is an order its pro forma customer has not paid for ([sales.md](sales.md), "Prepayment"). A line with a call-off schedule records the instalment delivered (the one named, else its earliest outstanding). A line may ship over its order quantity by up to the over/under % (quoting settings), no more (`OverShipment`); `listDespatchableLines` gives each line's `maxQuantity`. Records the pallet count, the pallets by size (which must hold what ships) and each line's pallets; takes a BOL number keyed by hand (unused, below the series); `moveOrdersToAddress` ships to another delivery address and moves the orders there. A line bought on a back-to-back PO delivered to the customer can ship direct from the supplier (`dropShip`), taking no stock. `tripNo` puts the new BOL on a planned trip as its last stop (despatching the trip's drops for one customer). A customer or ship-to that must be told or invoiced first is refused without `customerNotified` or `invoiceSentFirst` ([transport.md](transport.md), "Before it ships"); `driverNote` is for the driver alone, never printed; a line can give its pallets by size. A line's `pallets` are the ones loaded, and the stock leaves those; left out, the ones on its printed pick list, else its job's pallets, then the oldest free ones. |
| `cancelDespatch` | Undo a despatch whose invoice is still pending, with a reason: stock back on its pallets, each order line's despatched quantity worked out again from its other live despatches less what came back on returns that reopened it (reopened while anything is left to ship), one-off charges back on the order, a price increase it brought onto a line taken off again, invoice void. Refused once the invoice is issued or goods have come back against it (credit it instead), unless every return on it is cancelled. |
| `recordCustomerReturn` | Goods a customer sent back against a BOL (docs/quote-to-invoice-gaps.md 5.10): lines and quantities (never more than is left of each, credit notes that took goods back included), a reason from a list and notes. Each line goes back into stock on a new pallet at what it cost when despatched (`customer_return` movement, WHSE unless another location is given) or is scrapped (no stock, a loss at that cost). `reopenLines` takes the quantity off the order lines' despatched quantity, reopening them and their order to ship it again. A line's `toReplace` is what a job could make again. |
| `makeReturnReplacements` | Raise a job for each scrapped line of a return its customer still wants (`toReplace`: up to what the order line has left to ship), due the day given: the order line's own job when it has none, else split from it, so what it makes ships on that line. Production is told. The return line links to it (`replacementWoNo`). `InvalidState` when there is nothing to make: made already, or a kit or bought-in item. |
| `cancelCustomerReturn` | Undo a return recorded by mistake, with a reason, in one transaction: restocked goods come off their pallets, and order lines it reopened count the quantity as shipped again (completed when nothing is left to ship). It stays listed, cancelled, and counts for nothing. Refused once a credit note credits it (void that first), while a job makes its goods again (cancel that first), once its goods are no longer all on their pallet, or a line it reopened has shipped again. |
| `listCustomerReturns`, `getCustomerReturn` | Returns by customer, BOL, sales order, credit note, credited or not and date; one with its lines and pallets. Costs are blank without `costs.view`. |
| `pageCustomerReturns` | `listCustomerReturns` a page at a time with no cap ([paging](#paged-lists)). |
| `creditCustomerReturn` | Raise a credit note for a return against its BOL's issued invoice, each returned line at the invoiced price, with any of the invoice's `charges` asked for (its pallets, say), without restocking the goods again; the return records it. Once per return (unless that credit note is voided), and refused for one whose goods came off the invoice before it was issued. |
| `linkCustomerReturnCredit` | Link a credit note raised by hand for the same customer to a return, or unlink it (null). Refused for a void credit note or one that took the goods back itself. |
| `setCustomerReturnNoCredit` | Say why a return needs no credit note, which takes it off the returns to credit; null puts it back. Refused once credited or cancelled. |
| `listDespatches`, `getDespatch` | Despatch history and one note: what the bill of lading prints (sold-to and ship-to addresses, delivery instructions, lines with ordered and shipped quantities and pallets). `missingProof` lists confirmed notes still without a proof of delivery. |
| `pageDespatches` | Despatch history a page at a time with no cap: search (BOL, invoice, customer), statuses, order, dates, missing proof of delivery, deliveries with a problem not dealt with (`openProblem`) and pickups ready but not collected (`readyForPickup`), sorted by BOL, date or customer ([paging](#paged-lists)). |
| `setDespatchBlind` | Print the note blind (no RL Packaging name, logo or address) or not; also settable on `createDespatch`, which defaults to blind for a delivery tagged blind on the delivery board or an address that always ships blind. |
| `correctDespatch` | Fix a confirmed BOL's ship date, pallets, weights, volume or notes without cancelling it. A pending invoice takes the date and, with `updateInvoice`, the pallets and automatic freight; an issued invoice never changes, and refuses a new ship date; so does a pending one across the start of a price increase on what shipped ([transport.md](transport.md), "Correcting a BOL"). The driver's note too. `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `setDespatchDelivery` | Change a confirmed despatch's delivery method, window, freight terms, call-ahead, carrier and the carrier's PRO number, bill-to, freight class and declared value; `createDespatch` copies them from the customer ([transport.md](transport.md)). Terms under which somebody else pays the carrier need `freightReason` when the load bills freight. `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `setDespatchFreight` | Change or remove the freight line on a despatch whose invoice is still pending, or work it out again from the freight settings. Freight on a Collect or Third party load needs `freightReason`. `createDespatch` adds the freight the settings give unless it is given one (`freight`) or told none (null) ([transport.md](transport.md), "Freight"). `opened` (what the form was opened on): refused where somebody else has changed the same fields since ([live-updates.md](live-updates.md), "Two people on one record"). |
| `uploadProofOfDelivery`, `getProofOfDelivery` | Store the signed proof of delivery (PDF or photo, up to 5 MB, replacing any earlier one) and fetch it to view or download. With `forCustomer`, the copy that may go to the customer with the invoice: a driver's receipt as its customer's copy, else the scan. |
| `getPastReceipt` | The signed receipt of a delivery record changed since (`DespatchDetail.pastDeliveries`). |
| `setProofOnFile` | The signed copies of up to 500 BOLs are kept on paper, or are not after all, so they stop counting as missing. One with a proof uploaded is left as it is; a cancelled one refuses them all. Answers with those it changed. `despatch.edit`. |
| `resolveDeliveryProblem` | A delivery that went wrong needs no return or credit, with why; null opens it again ([transport.md](transport.md), "Deliveries with a problem"). `despatch.edit`, `orders.edit` or `invoices.issue`. |
| `setReadyForPickup` | A BOL the customer picks up is packed and waiting, or not after all. The first tells the customer's rep, whoever entered its orders and its watchers; the customer is emailed nothing until staff do (`emailPickupReady`). |
| `emailProofOfDelivery` | Email the customer's copy of a driver-mode delivery (the signature, never the photo) from orders@rlpackaging.ca now, to the delivery address's contact email, else the order's contact: for a delivery that was short, damaged or refused once the office has spoken to the customer, or to send one again. Only a delivery our driver confirmed, to a customer switched on to Email proof of delivery; never a carrier's scan. Every attempt is kept with its outcome ([email](email.md)). |
| `listDespatchHistory` | Despatched lines across despatches (SOPe018): order, customer PO, item, customer reference, due date, quantity, value or weight, and early, on time, late or not delivered, with `why` for the last two ([sales.md](sales.md#moved-dates), "On time"); filters by dates, customer, order, BOL, box style, bought-in only and late only. |
| `despatchTimingCounts` | How many of the shipped lines `listDespatchHistory` finds were early, on time, late and not delivered, every one counted, and `share`: how many deliveries were on time of those `onTimeDeliveries` counts for the same dates, customer, order and items (null for one BOL, or late ones only; `started` false while the first day is still to come, `carriedOver` those late since before it: with nothing else counted there is no share to show). |
| `pageDespatchHistory` | `listDespatchHistory` a page at a time with no cap ([paging](#paged-lists)). |
| `rescheduleDeliveries` | Move several delivery requirements (order lines or call-off instalments) to one new due date; an order line moves as when amended. `reason`, `note` and `customerTold` say why and whether the customer knows ([sales.md](sales.md#moved-dates)). Without `orders.edit` a reason is required. |
| `listOrderNotes`, `addOrderNote` | An order's notes, and adding one from the delivery requirements. |
| `setProofForCustomer` | Let the customer open the uploaded proof from their order-status page, or stop it. Refused for a driver's receipt, which has a customer's copy of its own. |
| `createDraftDespatch` | Save a despatch as a draft note for picking (`PCKt027`): the same header and lines as `createDespatch` without pallets, checked the same way (customer on stop, open lines of the customer, one delivery address, over/under allowance, drop-ship) but moving no stock and raising no invoice. A line (or call-off instalment) is on one open draft at most. |
| `listLinePallets` | The pallets each order line can ship from: where each is, what is on it, its place in walking order and the other draft whose printed pick list names it. `draftNo` is the draft being confirmed, whose own list doesn't count as another's. |
| `listDraftDespatches`, `getDraftDespatch` | Draft notes by status (open by default) and customer; one with its lines, what each still owes and the stock on hand now, and the addresses it prints. |
| `pageDraftDespatches` | `listDraftDespatches` a page at a time with no cap ([paging](#paged-lists)). |
| `confirmDraftDespatch` | Confirm a draft (`PCKt028`): `createDespatch` from it, with every check that makes, optionally with the quantities and pallets as loaded and lines left out; the draft records its BOL. Asks for the same answers before shipping as `createDespatch`. A line's `pallets` are the ones loaded; left out, the ones its pick list was printed with. |
| `cancelDraftDespatch` | Cancel an open draft, with a reason; nothing moves. |
| `markDraftDespatchPrinted` | Record that an open draft note was printed, now, by the caller. |
| `listInvoices`, `getInvoice` | Invoices and credit notes by customer, type, status, date, sales order, part and number range (by date or by number); only those never marked sent (`notSent`); one with what it prints (addresses, terms and the due date they give, each line's order and PO, price units, tax by component, and the despatch's haulier, weights, volume, stillages and date); an issued one's addresses, terms and tax number are those of the day it was issued. |
| `pageInvoices` | `listInvoices` a page at a time with no cap ([paging](#paged-lists)). |
| `manualInvoiceLineDefaults` | What a manual invoice line for a part starts from: description, price (spec break, else customer price), price unit, cost, and what one piece comes to (ft², lb, pieces per pallet) for a price typed per area, weight or pallet. |
| `invoiceableOrders` | The customer's open orders with something a manual invoice can still bill: lines with quantity left to invoice (ordered, less shipped, less billed ahead) and one-off charges not invoiced. |
| `createManualInvoice` | An invoice with no despatch: free-text or part lines (price and cost defaulted from the part; a price per area, weight or pallet is saved per 1,000 pieces, refused without the part's size, weight or pallet quantity), optionally linked to one of the customer's orders, with haulier and note number. Lines can bill the order's lines ahead of despatch (up to what is left, `OverInvoiced`; invoice only) and its one-off charges, which then count as invoiced and are not billed again by a despatch. Not invoice-only, it also issues each part line's quantity from free pallets (oldest first or named); a void puts it back. Each line can have its own slip number (`deliveryRef`), else the order line's. |
| `createCreditNote` | Credit lines of an invoice (never more than was invoiced), at the invoiced price or at a price of their own (an overcharge), with its own reference and PO. `goodsBack` says what became of the goods and is required when a part's quantity is credited: not returned, restocked (each on a new pallet, at what it cost when it shipped) or scrapped. No more comes back of a BOL's line than it shipped, returns included, and none while a return of it waits for its credit. A line can instead take a `percent` of what it billed, or tax alone (`taxValue`, of one tax by `taxName` or of all), up to what is left of it; the goods stay billed. |
| `createCreditOnAccount` | A credit note for a customer and no invoice in RL One: typed lines with a price, tax code and income account, a reason and optionally the old system's invoice number. Nothing checks it against what was billed. It is issued, posted, amended, voided and exported like any credit note. |
| `setCreditReplacement` | Name the invoice raised in place of the one a credit note credits (not void; the same customer, or another with `otherCustomer: true` when the wrong one was billed), or take it off. Each shows the other. |
| `createDeposit` | A deposit on an open order, an amount or a percentage of its lines and one-off charges: a manual invoice of one line, at most what is left to invoice less deposits not used. Each invoice that bills the order takes off what is left of it. |
| `moveDeposit` | Carry what is left of a deposit to another open order of the same customer and currency. |
| `orderDeposits` | An order's deposits (billed, taken off, credited, left and its tax), the value a percentage is of, and the most a new one can be. |
| `listBilledNotShipped` | What customers were billed for that will not ship: goods billed ahead on order lines closed or cancelled since, and deposits left on orders no longer open, each with the invoice line to credit. |
| `markInvoicesSent` | Record that issued invoices went to their customers: how, to whom, and whether the signed BOL went too. Each time is kept. |
| `issueInvoices`, `markInvoicesPosted` | Move invoices along pending, issued (optionally dated; given the open accounting period its date is in, none when no year covers it yet; one dated in a closed period is dated today), posted (to accounting; optionally only those issued in the current period, the old system's 'Only Update Where Period Matches'). Issuing is refused while one is on a price hold, lacks a PO its customer requires and no `withoutPoReason` is given, or has a customer who requires a signed BOL and none on file for the shipment. |
| `undoInvoicesPosted` | Take back a "Mark posted" made by mistake, with a reason: the documents are issued again, waiting for posting, their posting reference cleared. Kept with their amendments. |
| `markInvoicesExported` | Record that accounting is given these (the export file does it) and which file had them, so an amendment or void after it sets `changedSinceExport`. With `corrected`, that QuickBooks has been corrected too, which clears it. |
| `setInvoicePriceHold` | Put a pending invoice on hold for a price dispute, with a reason, or clear it. |
| `getCompanySettings`, `updateCompanySettings` | RL Packaging's name, address, contact details, tax registrations and payment instructions, printed on invoices and despatch notes (Setup > Company), and the morning numbers' revenue-per-labour-hour target (null without `prices.view`), and how many first orders a customer put on pro forma prepays. A field left out of an update is kept. An admin changes any field; `company.tax` (Accounts) only the tax registrations. Also the origin and maker lines printed on invoices for goods going to the United States. |
| `voidInvoice` | Void a pending manual invoice, or a credit note not posted yet. An issued credit note's void is kept with its amendments. Refused when goods it restocked are gone, or a one-off charge it credited has been billed again. So is an issued credit note dated in a closed period. |
| `updatePendingInvoice` | Correct a pending invoice or manual invoice before it is issued: customer PO and notes, each line's price, tax code and PO, a lower quantity of goods that didn't all arrive or came back (`quantityReason`, kept with the amendments; never above what shipped), which settles a return whose goods are all off and puts it back when they are billed again, and a forgotten charge added (or one added this way taken off); goods, tax and totals worked out again. |

**Finance routines** (`FinanceRpcs`, [finance.md](finance.md)). Old programs: `UTLm009`,
`UTLm009a`, `SOPs010`, `PCKs013`, `PCKs025`, `PCKs017`.

| RPC | What it does |
| --- | --- |
| `getAccountingCalendar` | The account years with their periods (closed, current, future; who closed each and the sales and supplier invoices not posted in it), the current and next period, the last closed one, who closed and reopened what, the pending sales invoices and unposted supplier invoices dated up to the current period's last day, and the next year's proposed number, first day and last. |
| `createAccountingYear`, `updateAccountingYear` | An account year (2627) of up to 13 periods of whole weeks, or twelve calendar months; the first names its first open period (`firstOpenPeriodNo`, else its first one) and how many periods that closes (`closes`), refused when it would close another number. A year with a closed period no longer changes. |
| `createNextAccountingYear` | The next year, shaped like the last and starting the day after it. |
| `closeAccountingPeriod` | Period end: close the current period (named) and move to the next; needs the next year's calendar to close a year's last period. Recorded with who closed it and how many sales invoices were pending or unposted and supplier invoices unposted. |
| `reopenAccountingPeriod` | Open the last closed period again (named), with a reason: it is current until it is closed again. Admin only (`periods.reopen`); kept with who and when. |
| `exportInvoiceLines` | Issued and posted invoices and credit notes, one row per line with the header's values (terms and due date as issued), by invoice or posting date or by number (a posting batch); credit notes negative. The web app saves it as a CSV file. |
| `getSalesTaxSummary` | The GST, PST and other tax charged on invoices dated in a filing period, in C$: issued and posted invoices less credit notes, each counted once however many lines it has, by tax name and code. Also how many pending documents the period has, and foreign ones with no exchange rate, which are left out, and with `costs.view` the tax on the supplier invoices of the same dates. Needs `prices.view`. |
| `getPostingTotals` | What `exportInvoiceLines` gives for the same dates comes to: counts and totals by currency, day, income account and tax code, and the documents to look at before keying them. Needs `prices.view`. |
| `listAccountingExports` | Every file noted as given to accounting and every batch marked posted, sales and supplier invoices, newest first: when, by whom, how many documents, and which of them changed since or were removed. Needs `invoices.issue`. |
| `listIncomeAccountRules`, `setIncomeAccountRule` | Which income account a new invoice line gets by its item's style, or for items with no style, pallets, an order's charges, freight and deposits; null is the default account. Also each style's stock (asset) and cost of sales accounts, and those of board, rolls and other supplies. Setting one needs `setup.edit` or `invoicing.edit`. |
| `listItemAccounts`, `setItemAccounts` | The items and stock parts with accounts of their own, before their style's, and which differ from it; all three empty takes an item off. Same permissions. |
| `listVoidInvoices` | Void invoice and credit note numbers by invoice date, with why, who voided them and when: the auditor's list. |
| `salesByRep` | What each rep sold on the invoices and credit notes dated in a range, by the rep each was issued under, in Canadian dollars before tax: sales, what is left out and by which rule (the charge item's own setting; for a charge with no item, the word in its description; a BOL's freight and pallets always), the commission base, and the commission when the rep has a percentage; with every invoice behind it. Needs `periods.close`. |
| `getCommissionSettings`, `setCommissionSettings` | The words that leave a charge with no charge item out of the commission base, kept with the system parameters. |
| `amendIssuedInvoice`, `listInvoiceAmendments` | Amend an issued, not yet posted invoice or credit note (customer PO, notes, date, each line's price, price unit, tax code, cost and PO, or the account's address, terms and tax number as they are now) with a reason; each changed value is kept with who changed it, and the history read back. Prices are kept to 3 decimals; one per area, weight or pallet is saved per 1,000 pieces. One dated in a closed period keeps its date, quantities, prices and tax. |
| `listCreditOverrides`, `createCreditOverride`, `cancelCreditOverride` | Credit-check overrides: one lets one order (with the lines later added to it) or one despatch through for an account on stop, with the reason, who gave it and what it let through; an unused one can be cancelled. |
| `pageCreditOverrides` | `listCreditOverrides` a page at a time with no cap ([paging](#paged-lists)). |
| `pagePalletCollections` | Empty pallets drivers collected, by BOL and size, with the credit due (from which invoices, at the price billed; prices need `prices.view`), and the credit note for them or why none is due; `waiting` for those accounts have not dealt with ([empty-pallets.md](empty-pallets.md)). |
| `listPalletBalances` | Each customer's pallets billed, collected, credited and still to credit. |
| `settlePalletCollection` | Link the credit note for a BOL's collected pallets, or say why none is due; both null puts it back. |

**Transport setup** (`TransportSetupRpcs`, [transport.md](transport.md))

| RPC | What it does |
| --- | --- |
| `listDrivers` | Drivers, active ones unless asked for all. |
| `saveDriver` | Add a driver (`create`: refused when the code is taken) or change the fields given: name, mobile, the work email they sign in with. |
| `setDriverActive` | Retire or reinstate a driver; not the usual driver of an active truck. |
| `listTrucks` | Trucks with floor spots, maximum weight and usual driver. |
| `saveTruck` | Add a truck (`create`: refused when the code is taken) or change the fields given. |
| `setTruckActive` | Retire or reinstate a truck. |
| `getTransportSettings` | The plant's location, how trips are timed and when trucks should be back. |
| `updateTransportSettings` | Change the ones given. |

**Freight** (`FreightRpcs`, [transport.md](transport.md), "Freight"). Setup tables need
`setup.view` to read and `setup.edit` to change; amounts are blank without `prices.view`.

| RPC | What it does |
| --- | --- |
| `getFreightSettings`, `updateFreightSettings` | How freight is worked out (none, the default; delivery code; zone of the delivery post code; default delivery cost per pallet) and the default delivery costs (PCKm019: pallet cost and stack quantity for single and double wall, standard pallet size). A setting left out of an update is kept. |
| `listDeliveryPostCodes`, `saveDeliveryPostCode`, `deleteDeliveryPostCode` | Post codes mapped to zones (PCKm020), one code or every code starting with it, with an optional price of their own and a schedule colour. `create` is refused for one already listed; a field left out of a change is kept. |
| `proposeDespatchFreight` | The freight the settings give for a despatch about to be made (needs `despatch.edit`), with how it was reached, or why there is none. |
| `getFreightRateCard`, `saveFreightZone`, `deleteFreightZone` | The zone rate card: each zone's rates per pallet or trip by number of pallets and service, its minimum and its cities, and the fuel %. Anyone signed in reads it, with no zones without `prices.view`; saving one replaces its rates and cities and needs `prices.view` too. |
| `proposeFreight` | What the rate card gives for a delivery to one of a customer's addresses (needs `sales.view`): the zone, the amount in Canadian dollars and how it was reached, or why there is none. |

**Item flags** (`ItemFlagRpcs`; Setup > Item flags, Trello card 70). Coloured markers for the
kind of product an item is. Anyone signed in reads them (every list shows them); the flags and
what each quote sheet type gets need `setup.edit`; an item's own flags need `estimating.edit`.
List rows carry `flagIds`, read with the SQL function `item_flag_ids(spec_id, item_type)`.

| RPC | What it does |
| --- | --- |
| `listItemFlags` | Every flag (name and colour from a fixed palette) and the flags each quote sheet type gives its items. |
| `saveItemFlag`, `deleteItemFlag` | Add, rename or recolour a flag (names unique, ignoring case; colours may repeat), or remove it from every type and item. |
| `setItemTypeFlags` | Replace the flags a quote sheet type (slotted, pad, tray, ...) gives its items. |
| `getSpecFlags`, `setSpecFlags` | The type an item is taken as (its costing, else its latest quote, else its style's layout), the flags that gives it, and the extra flags on the item itself (`estimating.view` to read). |

**Trips** (`TripRpcs`, [transport.md](transport.md)). Reading needs `despatch.view`, changing
`despatch.edit`; without `contacts.view` a stop shows its address by name only and no location.

| RPC | What it does |
| --- | --- |
| `getTripBoard` | One day: its trips, with load, estimated times and the trips that want the same driver or truck at the same time, and the own-truck despatches waiting for one (never a BOL the supplier delivers). Today's also counts what each earlier day left behind: loads never on a trip, trips still out and trips that never left. |
| `getTrip` | One trip with its stops in order. |
| `createTrip` | A trip on a truck, with the truck's usual driver unless another is given, and stops if given. |
| `updateTrip` | Change a planned trip's truck, driver, departure time or notes. |
| `setTripStops` | A planned trip's stops in driving order, with floor spots set by hand; replaces the stops it had. Its collection stops keep their place, or go where `pickups` puts them. |
| `addTripStops` | Put waiting BOLs on a planned trip after the stops it has, whatever else has gone on it since; one already on it stays where it is. |
| `moveTripStop` | Put a shipped BOL on another planned trip as its last stop, or take it off its trip; the BOL and its invoice stay as they are. |
| `setTripStatus` | Planned, out (dispatched) or done; out goes back to planned to change it. |
| `setStopCalled` | The call-ahead tick on a stop. |
| `deleteTrip` | Delete a planned trip; its despatches wait for another. |
| `listUnmappedPlaces` | Addresses with a BOL or an open order line to go there on our trucks and no place on the map, the soonest first. Empty for staff without `contacts.view`. |
| `planTrips` | The day packed into the fewest trips by floor spots and weight, on trucks with what each site needs, back by the day's end where they can be; each stop says what it could not be given. Leaving and ending times can be given for the one plan. Applied, it replaces the day's planned trips, except those with order lines or a pick-up on them, and says which it replaces. |
| `listTrips` | Trips across days, by status (outstanding, planned, out, done), truck and driver. |
| `pageTrips` | `listTrips` a page at a time with no cap ([paging](#paged-lists)). |
| `planOrderLines` | Plan open order lines onto a planned trip before they ship, or take them off. |
| `saveTripPickup` | Add or change a collection stop on a planned delivery trip: a supplier, the address to collect from, its place among the drops and the PO lines to pick up there. |
| `removeTripPickup` | Take a collection stop off a planned delivery trip; its PO lines can go on another trip. |
| `getTripSheet` | A trip with its goods and the pallets to pick, for its pick list and drop list. |

**Collection trips** (`CollectionTripRpcs`, [transport.md](transport.md), "Collection trips").
A collection trip is a trip (same trucks, drivers, RT- numbers and statuses) that fetches PO
lines from suppliers. Reading needs `despatch.view`, changing `despatch.edit`; without
`contacts.view` a collection shows its supplier by name only. Collection statuses are
purchasing's (`purchasing.edit`).

| RPC | What it does |
| --- | --- |
| `listCollectionTrips` | Collection trips across days, by status (outstanding, planned, out, done), truck and driver. |
| `pageCollectionTrips` | `listCollectionTrips` a page at a time with no cap ([paging](#paged-lists)). |
| `getCollectionTrip` | One collection trip with its PO lines in collection order, pallets, suppliers and area. |
| `createCollectionTrip` | A collection trip on a truck, with the truck's usual driver unless another is given, and PO lines if given. |
| `updateCollectionTrip` | Change a planned collection trip's day, truck, driver, departure time or notes. |
| `setTripCollections` | A planned trip's PO lines in order, with the quantity to collect, pallets or pallets by type set by hand; replaces those it had. A line a trip has collected part of goes on another for the rest. |
| `setCollectionTripStatus` | Planned, out or done; done marks its lines collected. |
| `deleteCollectionTrip` | Delete a planned collection trip; its lines can go on another. |
| `planCollections` | Put outstanding PO lines on a planned collection trip from the collection schedule, or take them off. |
| `setCollectionStatuses` | The collection schedule's Update Status: each line's On order, Ready, Collected or Late. |

**Delivery schedule** (`DeliveryScheduleRpcs`, [transport.md](transport.md), "Delivery
schedule"). Needs `despatch.view`; without `contacts.view` a row has no town or post code.

| RPC | What it does |
| --- | --- |
| `deliverySchedule` | Open order lines due between two dates with stock, job, zone and trip; planned/unplanned and stock filters. |
| `pageDeliverySchedule` | `deliverySchedule` a page at a time with no cap ([paging](#paged-lists)). |
| `deliveryScheduleByDay` | The same over ten of the plant's working days, a list a day. |

**Delivery board** (`DeliveryBoardRpcs`, [transport.md](transport.md), "Delivery board"). The
Delivery schedule's drag-and-drop Board view (Trello card 62). Viewing needs `despatch.view`;
moving cards, tags, appointments and notes needs `despatch.edit`.

| RPC | What it does |
| --- | --- |
| `deliveryBoard` | Lanes for a span of days: unscheduled, hold and customer pick-up, then each weekday with its notes, its trips and their order lines, and the lines planned with no trip yet. |
| `moveDeliveryCard` | Move an order line (or a call-off instalment) to a lane: onto a trip, onto a day with no trip, or off its trip into hold, pick-up or unscheduled. |
| `orderDeliveryLane` | Put a delivery board lane's cards in order, top first: Unscheduled, Hold, Customer pick-up / courier, a day's no-trip cards, or a planned trip (its order of planned lines). Cards left off keep their places. |
| `setDeliveryCardTags` | Tick and untick a card's tags, leaving its others. |
| `setDeliveryCardAppointment` | Set a card's appointment time or delivery window and note, or clear it. |
| `listDeliveryTags`, `saveDeliveryTag`, `deleteDeliveryTag` | The board's tags: list, add or change one (name, colour, blind ship, part of the day), remove one from every card. |
| `saveDeliveryNote`, `deleteDeliveryNote` | Add, edit (text and colour) or delete a free-text note on a day, on a trip or courier trip, in hold or in pick-up. |
| `moveDeliveryNote` | Move a note to a lane, day, trip or courier trip, at a place among that lane's cards. |
| `saveQuickStop` | Add or change a quick stop on the board: a pick-up or drop-off that is not an order, with an address (typed, or from a customer or supplier), a description, and optional contact, phone, pallets and notes. |
| `addPoPickup` | Put open PO lines on the board for pickup, as a collection stop in a lane, on a day or on a planned trip. |
| `moveBoardStop`, `deleteBoardStop`, `setBoardStopDone` | Move a board stop to another lane, day or trip; delete it; mark it done or not. |
| `saveCourierTrip`, `deleteCourierTrip` | Add a courier trip to a day or name its carrier, or delete it (its deliveries stay on the day). |

**Driver mode** (`DriverRpcs`, [transport.md](transport.md)). A driver (`deliveries.drive`,
the Driver role) reaches the trips they drive, found by their work email; `despatch.edit`
reaches any driver's.

| RPC | What it does |
| --- | --- |
| `getDriverDay` | A driver's trips for a day with their stops, and their collection trips with what to pick up; the signed-in driver's own unless despatch staff name another. Today has the trips of earlier days not finished as well. |
| `recordDelivery` | Who signed (nobody need be named when it was refused), how it went (all good, short, damaged, refused), a note, how many of each line arrived when short, the empty pallets collected (which go into stock), where the phone was, and the receipt image, which becomes the proof of delivery unless one was uploaded by hand, plus the customer's copy (the signature without the photo, the location or the note). Once saved, an all-good delivery to a customer switched on to Email proof of delivery emails them that copy. Retries with the same key record it once, and email nothing more. Stamped by RL One's clock, less the time it waited on the phone. |
| `recordNotDelivered` | A stop's load came back, with the reason: the stop counts as done on its trip and the BOL may go on another. For the trip's driver, or `despatch.edit`. Retries with the same key record it once. |
| `changeDelivery` | Change what was recorded for a BOL (outcome, who received it, note, counts), keeping the record as it was. The driver who recorded it for 30 minutes; `despatch.edit` at any time. Emails nobody. |
| `moveRestOfTrip` | What a truck that is out has not delivered goes on another trip, planned already or new, in one save; on the first each is not delivered, with the reason. For `despatch.edit`. Runs once however often it is sent. |
| `recordDeliveryWithoutTrip` | The delivery of a BOL on no trip, by a carrier or picked up by the customer, recorded by the office (`despatch.edit`) with the same outcomes and counts; a pickup can carry the signature drawn on screen. Refused for our own truck, but not for a drop-ship. Emails nobody. Retries with the same key record it once. |
| `markStopCalled` | The call-ahead tick, from the driver's phone. |
| `markQuickStopDone` | A quick stop on the driver's trip done (or not), from the driver's phone; the first puts a planned trip on the road and the last of its stops makes it done. |
| `confirmCollection` | A collection picked up at the supplier (all of it, or the quantity given), or not after all, from the driver's phone: the trip records what it collected, and the PO line is collected once nothing is left; the first puts a planned collection trip on the road and the last makes it done. |

### Quoting: `QuoteRpcs`

Costing worksheets per quote type, priced by the engine in `packages/domain/src/quoting`
against the board price books and quoting rates. [quoting.md](quoting.md) has the design.

| RPC | Purpose |
| --- | --- |
| `getQuotingSetup` | Settings, saved rate tables, the active machines on Setup › Machines with their rates, and active price books: everything the engine reads. |
| `updateQuotingSettings`, `setQuotingRates` | Shared settings (benefits, FX, approval, terms, starting margins by customer type) and one rate table. Approval settings that free a submitted quote take it out of approval. A rate table with an `effectiveDate` after today waits for that day; `scheduledId` changes one that waits. |
| `listScheduledQuotingRates`, `cancelScheduledQuotingRates` | The rate changes waiting for their day, soonest first; remove one. |
| `quotingRatesImpact` | The items and open quotes whose margin falls under a target when a rate table changes: figures typed but not saved (`value`), waiting ones (`scheduledId`), or the table's last change. Needs `costs.view` and `prices.view`. |
| `latestFxRate` | The latest Bank of Canada USD/CAD rate RL One has saved (null before the first fetch); any signed-in staff. |
| `getExchangeRates` | Today's US$ buying rate (the bank's if under a week old, else Setup's; `costs.view`) and selling divisor, with the standard US$ pallet price (`prices.view`), for the C$ figure beside a US$ one; any signed-in staff. |
| `refreshFxRate` | Fetch the Bank of Canada's rate now, save it, and set the buying FX to it while "follow the bank" (`fxAuto`) is on. |
| `countItemPalletCharges`, `applyItemPalletCharge` | Existing items by their pallet charge against the default pallet price, and giving them that price in one go: only items with no pallet charge, or all items (Setup > Quoting rates > Pallet prices > Apply to items). Every version that is not dead of each item that is not archived; order lines and invoices keep what they took (`prices.view` to count; `setup.edit` and `prices.edit` to apply). |
| `listPriceBooks`, `upsertPriceBook` | Board price books: base grid + adders as the supplier prints it. Prices dated after today wait for their day (`scheduledId` changes ones already waiting); a new book dated ahead starts on its day. A flute that is not a standard one, in Setup or in the saved book is refused. |
| `listScheduledPriceBooks`, `cancelScheduledPriceBook` | Prices waiting for their day, and dropping them. |
| `priceBookImpact` | The items and open quotes whose margin falls under a target when a book's prices change: waiting prices (`scheduledId`), a supplier increase (`increaseId`), or the book's last change. Needs `costs.view` and `prices.view`. |
| `addBoard` | Put a board on the board list for everyone, all or nothing: its grade, the supplier's price and a price-book row (`rates.edit`). |
| `listPriceBookHistory`, `restorePriceBook` | Earlier versions of a book, and putting one back. |
| `listQuotes`, `getQuote` | Quotes by status, approval, customer, type (a Custom quote also under the type its style names), author; one quote with its breaks and events. |
| `pageQuotes`, `listQuoteFilterOptions` | The quotes list a page at a time with no cap: search, statuses, approvals, types, customers, their reps, authors, mine and expired on the server, sorted by any of its columns, the price ones at the quote's smallest quantity ([paging](#paged-lists)). A sort by a price or margin the caller may not see is dropped. `listQuoteFilterOptions` names the customers, reps and authors quotes have, for the filters. `wonFrom` and `wonTo` list the quotes won between two days, as `morningNumbers` counts them. |
| `createQuoteRequest`, `updateQuoteRequest` | Record what somebody asked us to price (a customer, a prospect or a company not on file), who is to price it and by when; change, close or open it again. `intake` holds what to ask at the call, all optional (size, board, quantities, print, use, delivery limits, budget, one-time or repeat); a quote started from the request takes it. Tells whoever it is assigned to, or the Quoting staff while nobody has it, and whoever logged it when a colleague closes it. Needs `estimating.edit` or `sales.edit`. |
| `pageQuoteRequests`, `getQuoteRequest` | The queue of quote requests, soonest due first, a page at a time ([paging](#paged-lists)), `dueBefore` a day for the late ones, and one with its quotes. Where one stands follows from its quotes. |
| `createDesignRequest`, `updateDesignRequest` | Ask the outside designer for a drawing: what to draw, for whom (a customer on file or a name), the item, the box in words, files, the day it is due, rush, a CAD number; and change it while it is open. Tells the designers what is new or changed. |
| `moveDesignRequest` | Move it to another step (new, in progress, on hold, to check, done, cancelled), with a note kept as a comment and the CAD number. The designer (`designs.draw`) may only start it, ask about it (a note is needed) or send it to be checked; accepting, cancelling and opening again need `designs.edit`. Tells everyone on the request. |
| `pageDesignRequests`, `getDesignRequest` | The design requests, open ones first (rush, then soonest due), a page at a time ([paging](#paged-lists)), and one. The account code is null without `sales.view`. |
| `createQuote`, `saveQuote` | Start a quote of a type, or from a quote request (`requestNo`); save inputs, header and manual prices (the server recalculates). `quoteType` says which type the inputs are for: refused once the quote has been moved to another. `seenUpdatedAt` (the version the editor loaded): refused when somebody else saved since. A save that changes only the notes or header keeps the prices as saved. A price, quantity, charge or overs that is probably a slip is asked about first, and one past the limit is refused by name ([Is that right?](surprising-numbers.md)). |
| `previewQuoteTypeChange`, `changeQuoteType` | Move a draft Custom quote to the type it really is (tray, die cut, slotted, pad). The preview takes up to 100 quotes and says for each where its style sends it, what does not carry across, what to check, and its prices before and after; the change keeps the quote's number and every typed price, or refuses ([quoting](quoting.md#changing-a-quotes-type)). |
| `duplicateQuote`, `deleteQuote` | Copy a quote (optionally to another customer, leaving the first one's references, notes, terms and files behind), with its files when the customer stays the same; `requestNo` makes the copy an answer to that quote request. Delete a draft. |
| `saveQuoteSet`, `deleteQuoteSet` | Make or change a multi-part quote: a customer's draft quotes in order (part A first), how many of each go in a set, which is included in another's price, and whether the customer is quoted a price a part or a set. Once a part is no draft only the name changes. Deleting takes it apart; the quotes stay. |
| `setQuoteStatus` | Mark sent (recorded as `sendQuote` records a send, with nobody named), won (it waits to be converted, and can go back until it is), lost (with a reason) or back to draft. |
| `sendQuote` | Record a send (how it went, recipients, note, the prices as sent) and mark a draft sent. By email the recipients are addresses; in person, by phone or another way they may be names, or nobody. A part of a multi-part quote sends every open part, or none. It also goes in the customer's contact log and moves a lead or prospect to Quoted. |
| `emailQuote` | Email the quote text from orders@rlpackaging.ca, with the customer's copy PDF the browser made attached when it sends one (`pdf`, at most 1.5 MB) (the only sender; staging emails only @rlpackaging.ca addresses, and a site without the mail keys sends nothing), with the sender copied and given the replies, and, once it has gone out, record the send as `sendQuote` does. Every attempt is kept with its outcome (sent, logged only, failed) ([email](email.md)). |
| `requoteQuote` | A new draft version of a sent, won or lost quote, at the prices sent or today's, with its files. Tooling an order already paid for is not charged again. The original stays open until the new version is sent. Refused when a price on it is past the limit. |
| `rateQuote` | Set or clear the win chance of a draft or sent quote (copied to its follow-up task). |
| `summarizeQuotes` | For a quote filter: the weighted pipeline of open quotes, lost quotes by reason, and how many wait for the caller's approval or for a check of an AI conversion. |
| `listMyQuoteFollowUps` | The signed-in user's open quote follow-ups (first and second) that have fallen due, most recently sent first. |
| `submitQuote`, `withdrawQuote`, `decideQuote` | Approval: submit with a note, which puts the quote on Needs my approval and holds it until it is approved (one with `needsApproval` false, as an approver's own, can be submitted too); whoever wrote, priced or submitted it, or an approver, withdraws a submitted quote; approve, send back or reject. An approval can answer price by price (`prices`: approved or not, and the lowest price it may be sold at; quantities left out are approved). A quote whose margin can't be worked out (`costMissingWhy`) is approved only with `acceptNoCost`. Each step tells the approvers or the author. |
| `takeBackQuoteApproval` | An approver takes an approval back: the quote waits for approval again and its author is told. |
| `markQuoteAiReviewed` | Mark a quote converted by AI as checked against its file; until then it is not submitted, approved, sent, won or converted. |
| `getKitPartCosts` | What items, bought-in parts and parts priced on a quote of their own cost each, by quantity, to price a kitted quote with; one RL One has no cost for comes back with none. Costs only to staff who see a quote's workings. |
| `previewQuoteConversion` | What converting a quote will carry to the spec (board or roll grade, style, packing, route steps without a machine), what the convert dialog must ask for, what stops the quote converting (a missing size, a material with no price) and its freight. `pricedBy` says whose board each quantity was priced on and which board on file is theirs. `otherPrice` previews it sold at the quote's second price. |
| `getMissingRouteSteps` | The quoted steps an item was converted without because no machine was set for them: each with its machine now, and the item's jobs with whether they can take them. |
| `addMissingRouteSteps` | Puts those steps on the item's route and on its jobs nobody has started, takes them out of the job notes, voids the printed job sheet, and keeps a machine picked for a step on its rate when the rate names none; picked for a step whose rate names one, it is used on this item only. Or only removes the note. |
| `convertQuote` | A won quote becomes a spec with its board, style, packing, route and price breaks, raised by the customer's price increases since when asked, and optionally a sales order. `otherPrice` sells it at the quote's second price (a partition assembled or not); left out, at the one the customer's copy gave. |
| `getItemRebuild` | What rebuilding an item from a quote starts from: the version orders use (or the one named), the quote type it reads as, later versions nobody approved, a rebuild already begun, and why it can't be rebuilt. |
| `startItemRebuild` | A draft quote filled in from an item version, with notes of what the item does not say. One at a time for an item. `discardNewer` marks the later versions nobody approved dead. |
| `previewItemRebuild` | What applying the rebuild quote would do, without saving: the item now against the version it would get, line by line, the free stock, the unstarted jobs, or why it is refused. Each line says what to ask for to leave it as the item has it (`keep`, `keepSteps`). `breaks` is each quantity's price beside what the rebuilt item costs. Prices and costs only for those who see them. |
| `applyItemRebuild` | Applies the quote to the same item as its next version, keeping the item's prices or taking the quote's, keeping its sheet, blank or named steps when asked (`keep`, `keepSteps`), approving it and moving the old version's free stock when asked. |
| `listStockSheets` | Full stock sheets with free stock whose grade matches a quote's board, for the editor's Stock sheets card, with what a sheet cost (it prices hex) for staff who see costs or a quote's workings. |
| `listPriceIncreases`, `savePriceIncrease`, `deletePriceIncrease` | Supplier and customer price increases, drafted. `savePriceIncrease` takes the draft as the form opened with it (`seen`) and refuses with `InvalidState` when somebody else has changed it since. `excludeItems` and `excludeGrades` are what a customer increase leaves alone. A supplier increase applied ahead of its date changes the book on that date (`bookPending`). |
| `priceIncreaseImpact`, `applyPriceIncrease`, `undoPriceIncrease` | Check, approve (apply) and undo an increase; a customer increase takes effect on its effective date, by the day goods ship. |
| `listIncreaseOrderLines`, `raiseOrderLinePrices`, `keepOrderLinePrices` | Open order lines entered before a customer increase that it has still to raise (of one increase, or all in effect); put them at the new price from its date on, or keep them at the old price with a reason. |
| `priceIncreaseLetters` | The letter to each customer an increase covers: the %, the date and their prices before and after. |

### Bulk price changes and recosts: `PriceChangeRpcs`, `SpecDeletionRpcs`

Old programs: `PCKs010`, `PCKs008`, the Recost actions of `PCKm007` and `WIPm002`, the price
history `PCKm001` lacks, and `PCKs004`. Each records who ran it, when, why and the values it
replaced ([departures.md](departures.md), "Bulk price changes and recosts").

| RPC | Notes |
| --- | --- |
| `previewSupplierPriceChange`, `applySupplierPriceChange` | Move a supplier's purchase prices (its supplier materials' area price bands) by a % or an amount per MSF, optionally only grades matching a text or a flute, rounded as a supplier increase rounds: preview, then apply with a reason (`PCKs010`), now or on a later day (`effectiveDate`). |
| `cancelSupplierPriceChange` | Drops a supplier price change still waiting for its day. |
| `listSupplierPriceChanges`, `listSupplierPriceHistory` | Supplier price changes applied, and every replacement of a supplier material's bands (by hand or by a change) with its old and new bands (`PCKm001`). |
| `previewSpecRecost`, `applySpecRecost` | Cost the latest version of every costed spec in scope (a machine on its route, a stock board, a customer) again on the quote engine from today's books, rates and FX: preview each break's cost and price before and after, then apply with a reason. Approved, live, dead and ordered versions are skipped (`PCKs008`, `PCKm007` Recost, `WIPm002` recostspecs). |
| `listSpecRecosts`, `getSpecRecost` | Recosts applied, with every break's old and new cost and price. |
| `previewSpecDeletion`, `deleteSpecs`, `listSpecDeletions` | Delete specs for good (`PCKs004`): refused while an order, job, purchase, stock, price list, converted quote, kit or price increase uses one; each deleted spec is kept in the deletion log with its rows and the reason. |

### Tooling register: `ToolingRpcs`

Every cutting die (the old system's forme, `PCKe021`) and printing plate (stereo, `PCKe022`):
number, location and condition, as the owner asked (go-live questionnaire Q8). Who owns
a tool is not kept; what it cost shows beside what customers were charged for it. A tool lists
the specs whose current version names it in `dieRef` or `printRef`. Dies and plates are bought
on tooling purchase orders (Trello card 69):
a quote's "New die needed" / "New print plate needed" becomes a tooling need when it converts,
listed on Tooling to order until a tooling PO is raised for it.

| RPC | Purpose |
| --- | --- |
| `listTooling`, `getTooling` | Dies and plates by kind, search, condition, size (their own or that of an item that uses them) and how long no job has run with them; retired ones on request. Each has when it was last used and how many jobs ran with it. |
| `getToolingSettings`, `setToolingSettings` | How many months a die or plate is kept after a job last ran with it (24 to start with): the disposal list on Dies and Printing plates. Changing it takes `setup.edit`. |
| `createTooling`, `updateTooling` | Add a die or plate; change its details, location or condition (puts a retired tool back in use). |
| `retireTooling` | Retire a tool, with the reason. Its number can then be used again. |
| `linkToolingSpec` | Name a tool on an item (sets the current version's die or print reference) or take it off. |
| `listDieTypes`, `saveDieType`, `setDieTypeRetired`, `reorderDieTypes` | Setup > Die types: add, rename, retire and order the types a die can be. |
| `listToolingNeeds` | Tooling to order: dies and plates a converted quote said it needs, with the quote's charge, the item and order; open, dismissed or ordered. |
| `dismissToolingNeed`, `restoreToolingNeed` | Take a need off Tooling to order (with a note), or put it back. |
| `flagToolingRepair`, `markToolingRepaired` | Mark a die or plate set as needing repair (with what is wrong), or clear the flag once it is fixed (Trello card 105). |
| `listToolingGaps` | Die or plate numbers that items name and the register doesn't have, with the items: the notice on Dies and Printing plates. |
| `listToolingRepairs` | Tooling to order > Repairs: flagged tools that open orders and jobs need, with the lines and jobs, and the repair history. |

### Preferred board suppliers: `BoardSupplierRuleRpcs`

Setup > Board grades > Preferred suppliers: who board of a grade is bought from first. Board to
order, board decisions, stock sheets and quotes propose that supplier (`BoardSupplierOption.byRule`)
before the item's own or the last one ordered from.

| RPC | Notes |
| --- | --- |
| `listBoardSupplierRules` | Each grade's rules: the supplier, the sheet size and MSF ranges (null for no limit), the customer it is for, notes, whether the supplier still sells the grade, who changed it and when. `setup.view`. |
| `saveBoardSupplierRule` | Add a rule, or change the one with `id`. Refused when the supplier has no active price for the grade, or the grade has a rule for some of the same sheets (a rule can be for a sheet size range, an order's MSF, one customer, or every order; a customer's goes first, then a size's, then an MSF's). Quotes start at the same supplier. `setup.edit`. |
| `removeBoardSupplierRule` | Take a rule off. `setup.edit`. |

### Supplier sheet limits: `SheetSizeRpcs`

Trello card 101 ([sheet-sizes.md](sheet-sizes.md)). Edit item checks an item's order sheet against
these and suggests how many press sheets to put on one.

| RPC | Notes |
| --- | --- |
| `getSheetSizeSetup` | Each board supplier's smallest and largest sheet (width, length), the order sheet to aim for (40 x 48) and the trim a full die cut starts with (1"). Anyone signed in. |
| `saveSupplierSheetLimit`, `removeSupplierSheetLimit` | Add or change a supplier's limits (recording who and when), or take the supplier off. `setup.edit`. |
| `saveSheetSizeSettings` | Change the target order sheet or the starting die trim. `setup.edit`. |

### Kits: `KitRpcs`

A product sold as one item and made of several components: a box with its partitions and
pads, or several boxes packed together (go-live questionnaire S6). A kit spec lists component
specs and bought-in parts with a quantity per kit. Ordering it (`createOrderFromSpec`,
`addOrderLine`) raises the line's kit job and a job per component still to make, after holding
free component stock for it (`useComponentStock`, default true; false makes every component
new). What a bought-in component is short of is proposed to the buyer instead
(`listKitPartProposals`). Amending the line (`amendOrderLine`) carries the new quantity and due
date to the component jobs and the stock held. docs/departures.md, "Kits".

| RPC | Purpose |
| --- | --- |
| `getSpecKit`, `setSpecComponents` | A spec's components, its kit cost (components plus assembly labour) and the kits it goes into; replace the components of an editable version. |
| `getKitProgress`, `listOrderKits` | A kit job's components: needed, used, on hand, to make, on order, short, and their jobs and purchase orders; for one job or every kit on an order. |
| `assembleKits` | Kits done by the assembly crew: issues the components, books the assembly steps as a crew under a named lead, puts the kits into stock for the line on the pallets staff enter (by default full pallets of the kit's pallet quantity and a part pallet). |

### Overview figures: `SummaryRpcs`

Counts and totals the dashboard, the order book and the invoice register show, worked out by
the database so those screens don't list every order or invoice to add them up in the browser. For
staff without `prices.view` the money figures are zero and the register's amounts blank;
the counts stay.

| RPC | What |
| --- | --- |
| `dashboardSummary` | The dashboard's daily figures in one call (go-live questionnaire R3, "late job, total orders"): open jobs and order lines past their due date (count, value, the oldest named), orders taken today, this week and this month, the open book, jobs in production and the next 14 days' load. |
| `morningNumbers` | The owner's morning numbers (after rl-erp): on-time shipping this week and month, downtime this week with its top reason and worst machine, quotes won, plant efficiency over the last seven days, and revenue per labour hour month to date against the target on Setup > Company. On-time needs `despatch.view`; quotes won and revenue `prices.view`. Also redo jobs and their material this week and month, which needs `costs.view`. On-time counts deliveries late now with some still to ship (`overdue`). Efficiency is the `productionEfficiency` report's total for the same days. |
| `onTimeDeliveries` | The deliveries `morningNumbers`' on-time shipping counts between two days, a row each: an order line, or an instalment of one, last shipped then, and every one late now with some still to ship. By customer. Needs `despatch.view`. |
| `supplierOnTime` | Purchase order lines received on or before their due date, this month and last, for every supplier (worst first) or one: lines received, share on time, overdue, average days late and average days from ordering to the last delivery. What counts is on `SupplierDeliveries` in `packages/domain/src/Summary.ts`. |
| `ordersByStage` | Open sales orders waiting for materials, waiting for production, in production, ready to ship and part shipped, each order once, for everyone or one customer. The rules are on `OrdersByStage`. |
| `listFollowedLines` | The order lines the user starred (through the order, its job or its item), or those of the customers of the rep they are linked to, each with how far it has got from PO to delivery. No prices ([sales.md](sales.md#following-orders)). |
| `orderBookSummary` | Orders and intake value by month, last month's orders up to the same day, the open book (orders, value to despatch, customers), late orders (the oldest named), orders due within a week, overdue lines. Cancelled orders are left out of the months. |
| `invoiceSummary` | Invoiced and credited goods by month, last month to the same day, the issue and posting queues, this month by document type, top customers. Nothing dated after `asOf` counts. |
| `invoiceRegister` | The register in one unpaged call: documents dated from a day on, plus older ones still to issue or post. |

### Global search: `SearchRpcs`

One box that finds any record, where the old system has a lookup popup per screen. It reads
`search_documents`, one row per record, which database triggers write in the same transaction
as the record, whatever changed it (a screen, the importers, the seed). The view
`search_<kind>_docs` in `20261228170000_search_documents.sql` says what each kind is found by:
its numbers, names, references, customer POs and descriptions, never prices or notes.

| RPC | What |
| --- | --- |
| `globalSearch` | Customers, orders, jobs, quotes, specs, purchase orders, despatch notes, invoices, suppliers, stock parts, contacts, goods received, supplier invoices, dies and plates, trips, returns, samples, pallets by their number, customer, quote and supplier requests and complaints that match every word typed, up to five of each, exact numbers first, a sales order with the day it is next due. Leaves out kinds the caller may not open (`SEARCH_KIND_PERMISSIONS`). When nothing matches, customers and suppliers with a similar name. |

### Record of changes: `ChangeHistoryRpcs`

Who changed a record, when, and each field before and after ([change-history.md](change-history.md)).
Triggers on the business tables write `change_history` in the same transaction as the change;
the server names the signed-in user for every call that can write.

| RPC | What |
| --- | --- |
| `listRecordHistory` | A customer's, supplier's, spec's, quote's, sales order's, job's, PO's, despatch's, invoice's, goods receipt's, supplier invoice's, return's, trip's, CRM task's, stock part's, die's, plate's, supplier quote request's or price increase's history with its child rows' (lines, contacts, versions, bookings, stops), newest first, a page at a time. Needs the permission that opens the record; withholds price, cost and contact values from staff without `prices.view`, `costs.view` or `contacts.view`. |
| `listAreaHistory` | Every change to what a Setup screen or a shared board sets (code tables, machines, board grades, trucks and drivers, price books, the delivery board, week crews, daily tasks, price increases, accounting periods), newest first, a page at a time, removed rows included. Needs the permission that opens the screen (`HISTORY_AREA_TABLES`); withholds values as `listRecordHistory` does. |

### Comments: `CommentRpcs`

A conversation kept with a record, with `@mentions` ([notifications.md](notifications.md)).
Each call needs the permission that opens the kind of record (`COMMENT_KIND_PERMISSIONS`);
commenting changes no record, so an area's `view` is enough.

| RPC | What |
| --- | --- |
| `listComments` | A customer's, supplier's, item's, quote's, sales order's, job's, PO's, BOL's, invoice's or trip's comments, oldest first, each with who it mentions. |
| `countComments` | How many comments each of up to 1,000 records of one kind has, for the comment buttons on lists. |
| `addComment` | Comments on a record, mentioning the staff whose emails it gives. Notifies the mentioned staff, everyone who commented or was mentioned there before, and everyone watching the record, never the author; returns the mentioned staff who can't open the record and so weren't told. `again` marks one sent again after a lost answer: if it is already the author's last comment there, it isn't posted twice. |
| `editComment` | Changes one's own comment; only staff it newly mentions are notified. |
| `deleteComment` | Deletes one's own comment and the notifications it sent. |

### Documents emailed by staff: `DocumentEmailRpcs`

Invoices, acknowledgements, purchase orders and pickup notices emailed from orders@rlpackaging.ca
with the sender copied and given the replies ([email.md](email.md), "Documents staff email"). A
person sends each one; none goes by itself. Each send answers with the email's record: its
`outcome` says whether it went (`sent`, `logged` or `failed`), and `detail` why not.

| RPC | What |
| --- | --- |
| `getDocumentEmailing` | Who a document is offered to (the contact marked for it, else the order's contact or the account's address), the address the caller is copied at, which invoices must go with their signed BOL, and every email of it so far. Several `numbers` are for one email to one account; `customerCode` says whose letter, for a price increase. Needs the permission that opens the document; addresses are empty without `contacts.view`. |
| `emailInvoices` | Email one customer's issued invoices and credit notes (`invoiceNos`, at most 50) with the PDF the browser made of them (`pdf`, at most 12 MB; over 2.2 MB it goes as a link). `withSignedBol` lists those whose signed BOL is in the PDF; a customer who requires one is refused an invoice without it. |
| `emailOrderAcknowledgements` | Email the acknowledgements of one customer's orders, cancelled ones too, in one PDF and, once it has gone, mark each sent as `markOrderAcknowledgementSent` does. |
| `emailPurchaseOrders` | Email one supplier's POs (`poNos`, at most 50) as one PDF, with the POs' files picked (`attachmentIds`, never an old revision) and, once it has gone, record the send of each with its own files as `recordPurchaseOrderSent` does, which locks it. |
| `emailPickupReady` | Email a customer that their pickup is ready: only a pickup BOL marked ready and not yet collected. |
| `emailSupplierRequest` | Email a supplier quote request as text, with the request's files (`attachmentIds`), and, once it has gone, mark it sent as `recordSupplierRequestSent` does. |
| `emailPriceIncreaseLetter` | Email one customer (`customerCode`) their letter of an approved price increase as a PDF. |

### Record tabs: `RecordTabsRpcs`

| RPC | What |
| --- | --- |
| `countRecordTabs` | How many documents (files, and an item's linked documents) and comments one record has, for the tabs on its page. Each is null for staff who may not see it, and documents for a kind that keeps no files. For an item, `item` has how many order lines, jobs and samples it has over its versions, each null for staff who may not see them. |

### Who else is editing: `PageEditingRpcs`

The "… is editing…" label ([live-updates.md](live-updates.md#who-else-is-editing)). Any active
staff; it holds names only and locks nobody out.

| RPC | What |
| --- | --- |
| `listPageEditors` | Everyone but the user with unsaved changes on a page, the first to start first. |
| `setPageEditing` | Says that a browser tab has unsaved changes on a page, still has, or no longer has. |

### Notifications: `NotificationRpcs`

The bell, and push notifications to the browsers where each user turned them on
([notifications.md](notifications.md)). Each user reads and changes only their own; admins also
send staff alerts.

| RPC | What |
| --- | --- |
| `listNotifications` | The user's notifications, newest first, a page at a time, and how many are unread. |
| `markNotificationsRead` | Marks the given notifications read, or all of them. |
| `getNotificationSettings` | What the user is told about: each kind of notification on the bell and as a push, and what they watch automatically. |
| `setNotificationSettings` | Changes any of those; what is left out stays. Mentions and staff alerts stay on the bell. |
| `getPushSetup` | RL One's public VAPID key, for a browser to subscribe with. Made the first time it is asked for. |
| `subscribePush` | Sends the user's notifications to this browser too. Only the browsers' own push services (Google, Mozilla, Apple, Microsoft) are accepted. |
| `unsubscribePush` | Stops sending to this browser. |
| `sendTestPush` | Sends a test notification to this browser. |
| `listStaffAlerts` | The latest 100 staff alerts, newest first: who each showed as from, who sent it, who it was for (everyone, or the roles and people picked), exactly who got it and which of them have read it, and its pictures. Admins only (`users.manage`). |
| `sendStaffAlert` | Sends an alert, from SYSTEM or from the admin by name, to everyone with a role who isn't disabled, or only to the roles and people in `to`; with up to 4 pictures (JPEG, PNG or WebP, 5 MB together). Refused when nobody would get it. Admins only. It can't be taken back. |

### Asking a colleague: `StaffAskRpcs`

Asking for a step only another role may do
([notifications.md](notifications.md#asking-for-something-only-another-role-can-do)). Asking needs the
permission that opens the record.

| RPC | What |
| --- | --- |
| `askStaff` | Asks everyone who can approve an item, receive a PO's goods, issue a job's board, credit a return or change a customer's terms (which needs a note). While one waits it answers with that one and tells nobody twice. Refused when there is nothing to do. |
| `getStaffAsk` | The request waiting on a record: who asked, when and who was told. |
| `listStaffAsks` | What waits on the signed-in user, oldest first. |
| `closeStaffAsk` | Takes a request off the list without the work: by who it is asked of, or who asked it. |

### Watching: `WatchRpcs`

Watching a record tells the user of its comments and key changes
([notifications.md](notifications.md#watching)). Each call needs the permission that opens the
kind of record.

| RPC | What |
| --- | --- |
| `getRecordWatch` | Whether the user watches a record, and who else does; for a job, its sales order if they watch that. |
| `setRecordWatch` | Watches a record, or stops; stopping is remembered, so watching automatically never starts it again. |
| `listStars` | The sales orders and jobs the user watches: the stars on every list, in one call. |
| `listWatchedRecords` | What the user watches and may open, the latest 200, and how many there are. |

### Queues: `QueueRpcs`

Whose turn it is (docs/quote-to-invoice-gaps.md, "Across every step"): how many things wait at
each hand-off from quote to invoice, where a job's board is, the jobs Planning cannot see and
the bought-in order lines still to order.

| RPC | What |
| --- | --- |
| `workQueues` | The dashboard's queues as counts: quotes to approve, specs to approve, orders to acknowledge, jobs needing board, bought-in lines to order, overdue PO lines, board in but not issued, finished jobs not booked to stock, lines ready to ship, despatches without their proof of delivery, deliveries with a problem not dealt with, returns to credit, collected empty pallets to credit, orders waiting for payment, pickups not collected, samples to make, to send and out. Each is null for staff without the permission of the action that clears it (`QUEUE_PERMISSIONS`). |
| `toOrderCounts` | The "To order" page's tab counts, worked out as the dashboard's queues are: jobs needing board, stock sheet sizes to re-order, roll widths to order, inks short for jobs or below minimum (each once), dies and plates to order or repair, pallet sizes to order (as Pallets to order suggests them), POs not sent. Each is null for a tab the user cannot open (`TO_ORDER_TAB_PERMISSIONS`). |
| `listPurchaseOrdersNotSent` | Open POs of every type not yet printed or marked as sent, oldest first: number, what they buy (board, stock sheets, rolls, ink, tooling, sundry, bought-in), supplier, date raised, who raised it, lines and earliest due date. Leaves out POs brought over from the old system. No prices. |
| `jobBoardStatus` | Where the board is for one job, or every outstanding job: not needed, to order, from stock, ordered (and when due), late, in but not issued, issued; from the job's POs, pallets and issues. With how many sheets it needs, when the last of them is due and the day the job is planned to run, which say it comes too late. |
| `listJobsWithoutRoute` | Outstanding jobs with no operations, so on no machine's plan (`hasRoute` false), and those with quoted steps nobody chose a machine for (`machineToChoose`). |
| `stockOnOrder` | Purchase order lines for stock that hasn't all come in, the job each is for, whether that job waits for it or is planned before it is due, and the jobs the planning board can hide. First 500 lines. |
| `listBoughtInLinesToOrder` | Open bought-in order lines less what is on order or shipped, each with the suppliers that have a price on file for the item, cheapest first. |
| `raiseBoughtInPurchaseOrders` | Back-to-back POs for the bought-in lines a buyer confirmed, one per supplier and order, priced from the supplier's price on file unless given. |

### Operations brief: `BriefRpcs`

What needs attention on a day, worked out with the screens' own rules, so everyone who asks gets
the same answer. No money and no contact details. Claude's connector offers it
([mcp.md](mcp.md)).

| RPC | What |
| --- | --- |
| `operationsBrief` | The plant's next working day; the caller's CRM tasks (overdue, due today, completed in the last 7 days); overdue jobs; plan flags (jobs planned to finish after they are due, machines past their hours or closed on a day with work in the next 14 days); jobs planned by the next working day whose board isn't here; deliveries due in the next 7 days short of stock or on no trip; overdue PO lines; job sheets to print by the next working day. Each list counts everything and holds the first 50 rows (`limit` for fewer). A section is null for staff without its `view` permission (`BRIEF_PERMISSIONS`). |
| `jobsAtRisk` | The brief's late jobs on their own, for the At risk panel (Dashboard and Planning): outstanding jobs not late yet with a step planned after their due date, most days late first, those already overdue, and every open order line or call-off due later than promised (`moved`), a job or not: whether the customer was told, whom to tell (phone and email need `contacts.view`), the next step and its owner. Each list counts everything and holds the first 50 rows. `willBeLateLines` and `overdueLines` are the same two lists for open order lines no job is making (bought in, from stock, or made and not shipped). `arrivesLate` is the jobs planned to run before their board, or their work back from a supplier, is due in. |

### Production reports: `ProductionReportRpcs`

The production reports people still use (go-live questionnaire R1), read from production
bookings over a date range of up to 366 days. A correction counts on the day of the booking
it corrects. The screens print and export CSV.

| RPC | Report |
| --- | --- |
| `productionReport` | Production Report (`PCKp073`): quantities and setup, run and down hours per day, operator, machine and job operation, with board area. |
| `productionEfficiency` | Production Efficiency (`WIPp028`): the same lines with the route's standard setup and run time, and each machine's working hours from the calendar; by machine or cost centre. |
| `productionValuation` | Production Valuation (`PCKp063`): standard machine and crew hours per machine and job, valued at the machine's labour and fixed overhead rates; setup with one person or the full crew. `noLabourRate` marks a line whose machine has no labour rate. |
| `jobProfit` | Gross profit by job (`PCKp035`): the jobs completed in the range that were sold on an order, with their sale, quoted cost and actual cost (material, labour, outwork) in Canadian dollars; by customer or rep. Needs `costs.view`; the sale is null without `prices.view`. `noRateMachines` names the machines whose time costs $0.00 for want of a labour rate. |
| `redoCosts` | Jobs that make goods again (raised from a return, or linked by a complaint) and the material issued to each, by week; one raised with nothing issued shows at 0. By customer. Needs `costs.view`. |
| `productionDowntime` | Down hours booked by day, machine, downtime reason and job, with their cost at standard rates (null without `costs.view`). `noLabourRate` marks a line whose cost leaves the crew out. |
| `productionWaste` | Scrap booked by day, machine, waste reason and job, and each machine's good and scrap. |
| `productionOee` | Each machine's OEE (availability x performance x quality) over the working calendar, and the plant's. |

### Order book reports: `OrderReportRpcs`

Every row a report covers, unpaged (up to 5,000). The screens print and export CSV.

| RPC | Report |
| --- | --- |
| `outstandingOrdersReport` | Outstanding Orders (`PCKp050`) and Outstanding Orders by Customer (`SOPp022`): open lines with quantity left to despatch, by due and order date range, customer code range and part despatched only, sorted by due or order date, with the customer's name, the part's free finished stock and optionally each job's routing. Values need `prices.view`. |
| `ordersDueAnalysis` | Orders Due Analysis (`SOPe016`): every delivery still owed on open lines (call-off instalments included) as of a date, with its week column (late, this week, the next four weeks, later), customer, part, value to ship and the machine its job is next on, optionally for one customer. The screen totals them by customer, part or machine. Values need `prices.view`. |
| `purchaseOrderReport` | Outstanding P/Orders (`PCKp025`) and P/Orders by Supplier (`PCKp040`): PO lines over an order or due date range (up to 366 days unless outstanding only), by supplier, type and category, sorted by that date. Values need `costs.view`. Cancelled lines are left out. |

### Special Routines exports: `SpecialExportRpcs`

The CSV exports of the old system's Special Routines menu, every matching row, as a file Excel
opens (accents and leading zeros intact). Each needs its list's permission; the customer
contact exports also need `contacts.view`. The staff lists (customers, suppliers, orders,
quotes, PO lines, stock) download the rows they show as CSV in the browser.

| RPC | Export |
| --- | --- |
| `exportSpecifications` | Export Specifications (`PCKs011`): each current item's latest version, one row per quantity break, for one customer and status or all. Prices need `prices.view`; costs are never exported. |
| `exportCustomerContacts` | Export Customer Contacts (`SOPs016`): customer and prospect contacts with their account, or email addresses only, or the accounts with no contacts. |
| `exportSupplierContacts` | Export Supplier Contacts (`PCKs023`). |
| `exportMarketingContacts` | Export Marketing Campaign Data (`PCKs027`): contacts to mail by account type, sector and lapsed accounts, leaving out contacts excluded from mailshots and accounts marked no further contact. |

### Files on records: `AttachmentRpcs`

Files attached to customers, quotes, specs, sales orders, jobs, purchase orders, suppliers and
despatches ([attachments.md](attachments.md)). A record is named by its kind and the key its
page address has. Every call is open to signed-in staff; the handlers refuse anyone without the
kind's permissions (`ATTACHMENT_KIND_ACCESS`) with `Forbidden`. A file's content is not sent
over RPC: it is streamed over plain HTTP under `/files/attachments`, with the same checks.

| RPC | Purpose |
| --- | --- |
| `listAttachments` | A record's files, newest first, without their content. An item's original quote files only for staff who may see them (docs/attachments.md, "Original quote files"). |
| `updateAttachment` | Rename a file (keeping its type) or change its note; mark it as a CAD or artwork with its revision, approve it (who and when are kept), and on a tooling PO name the line it goes with ([attachments.md](attachments.md#drawings)). |
| `copyAttachments` | Put files from other records on this one without uploading them again: an item's or quote's CAD on the tooling PO for it. Copies keep their drawing, revision and approval and share the stored content; a file already copied there is skipped. |
| `deleteAttachment` | Delete a file for good. |

### Users and roles: `AccessRpcs`

Who may use RL One and what they may do. Every RPC needs `users.manage`, except
`listStaffDirectory`, which any active user may call. Roles are fixed in
`packages/domain/src/Permissions.ts`; see [auth.md](auth.md).

| RPC | Purpose |
| --- | --- |
| `listStaffMembers` | Everyone who has signed in, with roles, status (active, pending, disabled), last seen and open sessions. |
| `listStaffDirectory` | Name and work email of everyone who has signed in and is not disabled, suggested in fields that ask for a colleague, whether they may approve quotes, and the rep they are, if any. |
| `setStaffRoles` | Replace a user's roles, or with `seen` (the roles the form opened with) add and remove only those ticked or unticked since. Refuses removing your own admin role or the last active admin. |
| `listExpectedStaff`, `setExpectedStaffRoles` | Roles for people who have not signed in yet, by work email, given to them at their first sign-in. Refused for someone who has signed in, and with `seen` when their roles are no longer those. |
| `setStaffDisabled` | Disable a user (ending their sessions) or re-enable them. Refuses disabling yourself or the last active admin. |
| `listAccessAudit` | Every grant, revoke, disable and enable, newest first, optionally for one user. |
| `getStaffPreferences`, `setStaffPreferences` | A user's preferences (default stock location, print immediately, the rep they are, whether they are on the order desk) and restricted access hours. Refuses restricting your own hours. |
| `getMyPreferences` | The signed-in user's own preferences, for the screens that use them. |
| `setMyDashboard` | The signed-in user chooses the panels, in order, on one of their own dashboards; null resets it to the role's default. |
| `setCompactView` | The signed-in user turns compact view on or off for themselves. |

### QuickBooks Online: `QuickBooksRpcs`

The connection to the company's QuickBooks Online books ([quickbooks.md](quickbooks.md)),
on Setup > QuickBooks. Anyone with `setup.view` sees and checks it; only admins
(`users.manage`) connect and disconnect. Intuit's answer comes back over plain HTTP at
`/quickbooks/callback`, not RPC. Nothing is sent to QuickBooks over it yet.

| RPC | Purpose |
| --- | --- |
| `getQuickBooksStatus` | Whether the Intuit app's keys are set, and the connected company, when and by whom, when it was last reached, when it must be renewed by and the last error. |
| `startQuickBooksConnection` | Intuit's approval address for the signed-in admin, for the browser to go to. |
| `checkQuickBooksConnection` | Read the company, its customer count and its sales tax codes from QuickBooks now. |
| `disconnectQuickBooks` | Revoke the connection at Intuit and forget it. |

## Left for later

What Phase 1 does not build, and why. Each needs the owner's answers in the open questions of
the functional specs, or depends on something Phase 1 lays down.

**Cross-cutting**

- **A general audit log** has since been built: every change to the business records is kept with
  who, when and each field before and after (`ChangeHistoryRpcs` above,
  [change-history.md](change-history.md)). Changes to someone's access have their own log
  (`AccessRpcs`, [auth.md](auth.md)).
- **Email** (`PCKz002`). Phase 1 stores the data each document prints; sending email comes
  later. Purchase orders, board orders in a batch (`PCKp005`, `PCKp045`) and supplier quote
  requests (`PCKp023`) print from the browser, as do quotations, job sheets and pallet labels
  (`PCKp007`, both from `getJobSheet`), order acknowledgements (`getOrderAcknowledgement`),
  despatch notes (the bill of lading, from `getDespatch`) and invoices and credit notes
  (`getInvoice`) print from the browser.
- **Reports** (49 report screens). The list RPCs cover the enquiry screens; the spec and
  contact exports (`SpecialExportRpcs`) and the invoice export (`PCKs013`,
  `exportInvoiceLines`) are built, and so are the reports people use
  (`ProductionReportRpcs`, `StockReportRpcs`, `OrderReportRpcs`). The others won't be built:
  nobody uses them (go-live questionnaire R1; [parity.md](parity.md)).
- **Data migration from the old system** (customers, specs with their latest version and prices, open
  orders, stock) is built: `pnpm import:orderline` ([old-system-import.md](old-system-import.md),
  which also lists what it leaves behind). `setNumberSequence` is there so numbering can continue.

**Estimating**

- **The style formula editor.** Not built on purpose: a style picks a FEFCO layout instead
  ([departures.md](departures.md), "Styles follow FEFCO"). The costing engine is built: specs are
  costed on the quote engine (`SpecCostingRpcs`; [quoting.md](quoting.md), "Costing a spec").
  Several of the old engine's inputs stay unknown (minimum job value, uplift matrix, ink).
- **System parameters** (`PCKs001`) have no screen of their own. The quoting and costing settings
  are on Setup > Quoting rates (`updateQuotingSettings`, `setQuotingRates`), the document numbers
  and lead times (`PCKs014`, `getLeadTimes`) on Setup > Document numbers.
- **Import costs** (`PCKm009`, `PCKm010`) and `PCKs021`'s costing prices are not built: RL
  One's costing has no separate costing price or import-cost adder to keep
  ([departures.md](departures.md), "Bulk price changes and recosts"). The
  global price changes are built (price increases, `PriceChangeRpcs`).
- **Board special prices** (`PCKt001z`, switched off in the old system) and the outstanding
  supplier quotes report (`PCKp026`, which nobody uses; the requests themselves are built,
  `SupplierRequestRpcs`). The rest of this list has since been built another way: origination
  (`PCKt001o`) is the tooling register and tooling purchase orders (`ToolingRpcs` above), a spec's
  cost and price changes (`PCKt001c`) are in its record of changes, the partition calculator is a
  quote type ([quoting.md](quoting.md)), and bought-in components (`PCKt001db`) are kit
  components (`KitRpcs` above).
- **Spec drafts** (suspend/resume of an unsaved working copy). `PCKs004` bulk delete,
  `PCKs020` archive by date and `PCKs022` move a spec to another customer are built.
- **Automatic CRM task on quote** has since been built: sending a quote raises a follow-up task
  after 5 working days and a second after 10, both quoting settings.

**Sales**

- **Customer portal logons** (`PCKm029`): customers signing in to see past orders, quotes and
  invoices. Quote and order requests (`PCKt022`, `PCKt023`) are built on status links above.
- **Pro-forma orders and approval** (`PCKt021`). Multi-component orders are kits (`KitRpcs`
  above).
- **Raising the job's board PO from Create Order** in the same call has since been built: "Order the
  board now" on a line in order entry (`orderBoard`).

**Production**

- **Automatic scheduler** (finite capacity, backward scheduling). The planning board
  (`moveOperation`, `machineSchedule`) covers manual planning by drag and drop, with what-if
  (`planWhatIf`, `applyPlanMoves`) and arrears rescheduling (`planArrears`, `rescheduleArrears`).
- **Quality / NCR reports** (`PCKt035`) and quality checkpoints: not wanted (go-live questionnaire
  P6). Pallet labels and production tags print from the job.
- **Board requirements and shortages** (`PCKe009`) has since been built: Board to order nets each
  job's need against its own board on order, held and issued, and free sheets of its size (`listJobBoardProposals`), and stock
  sheets are re-ordered against their minimums (`listStockBoard`).

**Purchasing and stock**

- **Posting supplier invoices to accounting** (`SAGEpops001`). Matching them to receipts
  (`PCKt017`, `PCKp066`) and supplier returns (`PCKt001err`, `PCKp062`) are built
  (`PurchaseInvoiceRpcs`, `SupplierReturnRpcs`); GRN reversal is `cancelGoodsReceipt`.
- **PO approval.** Printing locks a PO and `unlockPurchaseOrder` (`PCKs016`) clears it; the
  chase list of overdue PO lines (`PCKe011`) is built on `listPurchaseOrderLines`, without
  the old system's chase tasks.
- Barcode label ids. Customer location stock (`PCKt019`, `PCKp048`, `PCKp078`) is built on
  the stock locations (`StockRpcs`); invoicing stock held at a customer location waits on the
  owner (see departures.md, "Customer locations are RL's stock at the customer").

**Despatch, transport and finance**

- **Transport** (drivers, trucks, delivery and collection trips, driver mode for both)
  moved into phase 1 on 2026-12-15, following the reference app rl-erp
  ([transport.md](transport.md)); collection trips with the collection status of PO lines
  (`PCKm031`, `PCKe019`) followed on the same day, and post codes (`PCKm020`) and freight by
  delivery code, zone or default delivery cost are built, off until the owner picks a method.
  Draft despatch notes (`PCKt027`/`PCKt028`) and the balance list (`PCKt031`) moved into
  phase 1 on 2026-12-15 ([despatch-drafts.md](despatch-drafts.md)).
- **Accounting integration** (`SAGESOPs001`, `SAGESOPs008`, `PCKm008`): accounting
  runs on QuickBooks Online and invoices are keyed into it by hand today (go-live questionnaire
  A1, A2); what RL One sends to QuickBooks and reads back is still open (A3, A4).
  `markInvoicesPosted` records the hand-off, and `exportInvoiceLines` (PCKs013) gives a plain
  CSV of the invoice lines. The connection to QuickBooks Online itself is built
  (`QuickBooksRpcs`, Setup > QuickBooks, [quickbooks.md](quickbooks.md)); nothing is sent over
  it yet.
  Customer balances from accounting, automatic credit control.
  The accounting calendar and period end (`UTLm009`, `UTLm009a`, `SOPs010`), the credit-check
  override (`PCKs017`) and amending issued invoices (`PCKs025`) are built (`FinanceRpcs`
  above, [finance.md](finance.md)); period end's renumbering of retained items and clearing
  periods are not.
