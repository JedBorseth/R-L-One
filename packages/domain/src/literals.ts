/**
 * The values of the contract's small literal unions, as plain arrays with no imports.
 *
 * The schemas in this package are built from these lists, and the web app's route search
 * parsers read them through `@rl-one/domain/literals`: those parsers ship in the entry chunk
 * every page loads, so they must not pull in Effect Schema or the rest of the contract.
 */

/** A board grade's wall: single, double or triple wall, or other (OrderlineBOX `boardtype`). */
export const boardTypes = ["single", "double", "triple", "other"] as const;

export const crmTaskStatuses = ["open", "completed", "all"] as const;

/**
 * Where a prospect stands in the sales pipeline, first to last, then the two ways it ends
 * without an order (docs/departures.md, "Pipeline stage"). An order ends it the other way:
 * converting a prospect clears its stage.
 */
export const pipelineStages = [
  "lead",
  "qualified",
  "quoted",
  "follow_up",
  "not_a_fit",
  "lost",
] as const;

/** How far an open sales order has got in production, first to last (`OrdersByStage`). */
export const orderStages = [
  "waiting_materials",
  "waiting_production",
  "in_production",
  "ready_to_ship",
  "part_shipped",
] as const;

export const despatchStatuses = ["confirmed", "cancelled"] as const;

/** Why a customer sent goods back (`recordCustomerReturn`). */
export const customerReturnReasons = [
  "damaged",
  "wrong_item",
  "quality",
  "over_delivered",
  "not_ordered",
  "other",
] as const;

/** What happens to goods a customer sent back: back into stock, or thrown away. */
export const customerReturnDispositions = ["restock", "scrap"] as const;

export const docketTypes = ["box", "laminated", "labour", "pad_die_cut", "partition"] as const;

export const machineCapabilities = [
  "die_cutter",
  "slotter",
  "slitter",
  "gluer",
  "stitcher",
  "printer",
  "case_maker",
  "assembler",
  "stripper",
  "hand_work",
  "slit_scorer",
  /** Feeds a sheet with the flutes either way (turned), not only one way. */
  "flute_feed_either",
] as const;

/** Work done by hand, by a crew: an operation on such a work centre is booked by crew. */
export const handWorkCapabilities = ["assembler", "stripper", "hand_work"] as const;

/** Whether a work centre does nothing but hand work (go-live questionnaire P10). */
export const isHandWork = (capabilities: ReadonlyArray<string>) =>
  capabilities.length > 0 &&
  capabilities.every((c) => (handWorkCapabilities as ReadonlyArray<string>).includes(c));

/** How far an order line has got, as the customer status page says it. */
export const orderProgresses = [
  "received",
  "on_order",
  "waiting_materials",
  "scheduled",
  "in_production",
  "ready",
  "part_shipped",
  "shipped",
] as const;

/** The kinds of record merging a duplicate customer moves, as its preview counts them. */
export const customerMergeRecords = [
  "orders",
  "quotes",
  "quoteRequests",
  "designRequests",
  "items",
  "bols",
  "invoices",
  "complaints",
  "contacts",
  "addresses",
  "tasks",
  "contactLog",
  "files",
  "statusLinks",
] as const;

/** The columns the customer list can be sorted by on the server. */
export const customerSorts = [
  "code",
  "name",
  "accountType",
  "stage",
  "rep",
  "city",
  "lastContact",
  "nextFollowUp",
  "status",
  "createdAt",
] as const;

export const purchaseOrderTypes = [
  "sundry",
  "board",
  "stocked_product",
  "back_to_back",
  "tooling",
] as const;

/**
 * What a PO buys, as the "POs not sent" list names it, from its type and its lines: a board PO
 * is `rolls` when it buys rolls, `board` when it is for a job or a sales order, else
 * `stock_sheets`; a sundry PO is `ink` when it buys ink; stocked-product and back-to-back POs
 * are `bought_in`.
 */
export const purchaseOrderKinds = [
  "board",
  "stock_sheets",
  "rolls",
  "ink",
  "tooling",
  "sundry",
  "bought_in",
] as const;

/**
 * The tabs of the "To order" page (Trello card 117), each the screen that already did the job:
 * Board (Board to order), Stock sheets (Board inventory's re-order view), Rolls (Roll stock to
 * order), Ink (Ink to order), Tooling (Tooling to order), Empty pallets (Pallets to order),
 * and POs not sent.
 */
export const toOrderTabs = [
  "board",
  "stockSheets",
  "rolls",
  "ink",
  "tooling",
  "emptyPallets",
  "notSent",
] as const;

/**
 * Who may open each "To order" tab, as the screen it shows needed before the page brought them
 * together: Board to order shows supplier prices (`costs.view`), the stock screens
 * `stock.view`, tooling and the PO list `purchasing.view`. Each is a `Permission`: the server
 * and the page pass them where one is required.
 */
export const TO_ORDER_TAB_PERMISSIONS = {
  board: "costs.view",
  stockSheets: "stock.view",
  rolls: "stock.view",
  ink: "stock.view",
  tooling: "purchasing.view",
  emptyPallets: "stock.view",
  notSent: "purchasing.view",
} as const;

export const purchaseOrderCategories = [
  "raw_material",
  "out_work",
  "bought_in",
  "sundries",
] as const;

/**
 * The `reference_codes.kind` values. Keep in step with the migration's CHECK list, which also
 * has `sales_coordinator`: OrderlineBOX's codes are still imported, but RL One has no screen for
 * them (docs/departures.md, "No sales coordinators").
 */
export const referenceCodeKinds = [
  "rep",
  "area",
  "classification",
  "market",
  "sector",
  "enquiry_source",
  "lapsed_reason",
  "lost_reason",
  "outcome",
  "delivery_code",
  "zone",
  "crm_task_type",
  "unit",
  "pallet_type",
  "currency",
  "tax_code",
  "operation_code",
  "cost_centre",
  "outside_process",
  "reason",
  "operator",
  "warehouse",
  "location",
  "standard_po_note",
  "charge_type",
  "downtime_reason",
  "waste_reason",
  "buyer",
  "ink",
  "income_account",
  "complaint_reason",
  "supplier_charge",
] as const;

export const salesOrderStatuses = ["open", "complete", "cancelled"] as const;

/** How an item is die cut (Trello card 101): full, partial, or a box with die-cut features. */
export const dieCutTypes = ["full", "partial", "features"] as const;

export const specSampleStatuses = ["pending", "approved", "rejected"] as const;

export const specSampleMakings = ["to_make", "being_made", "made", "sent"] as const;

export const portalRequestKinds = ["quote", "order"] as const;

export const portalRequestStatuses = ["new", "accepted", "declined"] as const;

export const statusLinkStates = ["active", "revoked", "expired"] as const;

/** What a quote's one-time charge is for (`OneTimeCharge.kind`). */
export const quoteChargeKinds = ["plates", "die", "tooling", "setup", "freight", "other"] as const;

/** The movement types that adjust stock: no receipt, job, BOL or return accounts for them. */
export const stockAdjustmentTypes = ["adjustment", "stocktake", "warehouse_use", "trim"] as const;

export const stockMovementTypes = [
  "goods_receipt",
  "production_receipt",
  "despatch_issue",
  "material_issue",
  "material_return",
  "adjustment",
  "transfer_out",
  "transfer_in",
  "supplier_return",
  "allocation",
  "stocktake",
  "customer_return",
  /** Stock taken for RL's own warehouse team to use (`recordWarehouseUse`): never shipped. */
  "warehouse_use",
  /**
   * Trim (`moveToTrim`): sheets into trim stock at $0, or stock board taken out to be trimmed,
   * its cost written off. Never a material return.
   */
  "trim",
  /**
   * Empty pallets (docs/empty-pallets.md) used under finished goods booked to stock, or put back
   * when the booking is reversed.
   */
  "pallet_use",
  /** Empty pallets kept from deliveries and added to stock at no cost. */
  "pallet_reuse",
] as const;

/**
 * `finished` = a spec version's part (created by sales orders); `board` = a sheet size;
 * `roll` = a roll of chipboard, stocked in pounds (unit LB) and bought by the ton.
 */
export const stockPartKinds = ["finished", "board", "other", "roll"] as const;

/**
 * What the stock team calls each kind of stock (the Stock tabs), in their order. A part has
 * one category from its kind and flags (the server's `PART_CATEGORY`); `overrun` is not a
 * part's but its pallets': finished goods a completed job left over and released to stock.
 * - `stockSheets`: stock-size board (`board`, `is_stock_board`).
 * - `finishedStock`: RL's own generic boxes, sold to any customer: the finished parts of the
 *   house account's items (`customers.house_account`).
 * - `rolls`: chipboard rolls.
 * - `trim`: reusable board offcuts (`board`, `is_trim`).
 * - `customSheets`: board bought for one job (`board`, neither stock nor trim).
 * - `finished`: a customer's own product, made to their spec.
 * - `ink`: ink colours, stock and customer ink (`other` parts with an `ink_parts` row).
 * - `other`: tape, pallets, sundries and kit parts.
 */
export const stockCategories = [
  "stockSheets",
  "finishedStock",
  "rolls",
  "trim",
  "overrun",
  "customSheets",
  "finished",
  "ink",
  "other",
] as const;

/** Finished spec parts, or material (board, rolls and other bought-in parts). */
export const stockClasses = ["finished", "material"] as const;

/** A tool still in use is good, worn or damaged; a retired one is kept for the record only. */
export const toolingConditions = ["good", "worn", "damaged", "retired"] as const;

/** Minimum stock list modes (`PCKp042`). */
export const minimumStockModes = ["all", "physical", "available", "availableLessOrders"] as const;

/** Stocktakes: their status and what they count. */
export const stocktakeStatuses = ["counting", "posted", "cancelled"] as const;
export const stocktakeScopes = ["all", "finished", "material"] as const;

/** Stock reports: material part kinds, and the material list and valuation options. */
export const materialKinds = ["board", "roll", "other"] as const;
export const materialStockShows = ["held", "required", "all"] as const;
export const materialValuationIncludes = ["all", "stock", "bespoke"] as const;

/** Finished stock cover: what the review lists, and where an item stands. */
export const finishedCoverShows = ["review", "all"] as const;
export const finishedCoverStates = ["below_min", "reorder", "over_max", "ok"] as const;

/**
 * An item's number without its version: capitals, digits, dots and hyphens (CPP1001, or an
 * older one like CPP252B or MSL5.3A). See ItemNumber.ts.
 */
export const itemNoPattern = /^[A-Z0-9][A-Z0-9.-]{0,23}$/;
export const isItemNo = (text: string): boolean => itemNoPattern.test(text);

/** One version of an item as staff and customers see it: CPP1001, CPP1001.1 for version 2. */
export const itemNumber = (itemNo: string, versionNo: number | null = 1): string =>
  versionNo !== null && versionNo > 1 ? `${itemNo}.${versionNo - 1}` : itemNo;

/**
 * How far off each dimension a search by size allows when none is given: 1 inch, in
 * sixteenths. Wide enough that 8 × 6 × 3 finds 8 × 6.75 × 3, and little more.
 */
export const SPEC_SIZE_TOLERANCE_16THS = 16;

/** What each line instruction is called on every screen and document. */
export const LINE_INSTRUCTION_LABELS = {
  exactQty: "Exact quantity",
  disposablePallets: "Disposable pallets",
  vOnFlats: "V on flats",
} as const;

/** The instructions set on a line, in words: "Exact quantity", "V on flats". */
export const lineInstructions = (
  line: Partial<Readonly<Record<keyof typeof LINE_INSTRUCTION_LABELS, boolean>>>,
): ReadonlyArray<string> =>
  (["exactQty", "disposablePallets", "vOnFlats"] as const)
    .filter((flag) => line[flag])
    .map((flag) => LINE_INSTRUCTION_LABELS[flag]);
