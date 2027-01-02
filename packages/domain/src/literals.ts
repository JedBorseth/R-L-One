/**
 * The values of the contract's small literal unions, as plain arrays with no imports. The web app's
 * route search parsers read them through `@rl-one/domain/literals`: those ship in the entry chunk
 * every page loads, so they must not pull in Effect Schema or the rest of the contract.
 */

/** OrderlineBOX `boardtype`. */
export const boardTypes = ["single", "double", "triple", "other"] as const;

export const crmTaskStatuses = ["open", "completed", "all"] as const;

/**
 * First to last, then the two ways it ends without an order (docs/departures.md, "Pipeline stage").
 * Converting a prospect clears its stage.
 */
export const pipelineStages = [
  "lead",
  "qualified",
  "quoted",
  "follow_up",
  "not_a_fit",
  "lost",
] as const;

export const orderStages = [
  "waiting_materials",
  "waiting_production",
  "in_production",
  "ready_to_ship",
  "part_shipped",
] as const;

export const despatchStatuses = ["confirmed", "cancelled"] as const;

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

/** An operation on such a work centre is booked by crew. */
export const handWorkCapabilities = ["assembler", "stripper", "hand_work"] as const;

/** Nothing but hand work (go-live questionnaire P10). */
export const isHandWork = (capabilities: ReadonlyArray<string>) =>
  capabilities.length > 0 &&
  capabilities.every((c) => (handWorkCapabilities as ReadonlyArray<string>).includes(c));

/** As the customer status page says it. */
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

/** What merging a duplicate customer moves, as its preview counts it. */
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

/** On the server. */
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
 * From its type and its lines: a board PO is `rolls` when it buys rolls, `board` when it is for a
 * job or a sales order, else `stock_sheets`; a sundry PO is `ink` when it buys ink; stocked-product
 * and back-to-back POs are `bought_in`.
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

/** Trello card 117. */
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
 * As the screen each tab shows needed before the page brought them together. Each is a
 * `Permission`: the server and the page pass them where one is required.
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
 * Keep in step with the migration's CHECK list, which also has `sales_coordinator`: still imported,
 * but without a screen (docs/departures.md, "No sales coordinators").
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

/** Trello card 101. `features`: a box with die-cut features. */
export const dieCutTypes = ["full", "partial", "features"] as const;

export const specSampleStatuses = ["pending", "approved", "rejected"] as const;

export const specSampleMakings = ["to_make", "being_made", "made", "sent"] as const;

export const portalRequestKinds = ["quote", "order"] as const;

export const portalRequestStatuses = ["new", "accepted", "declined"] as const;

export const statusLinkStates = ["active", "revoked", "expired"] as const;

/** `OneTimeCharge.kind`. */
export const quoteChargeKinds = ["plates", "die", "tooling", "setup", "freight", "other"] as const;

/** No receipt, job, BOL or return accounts for these. */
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
  /** For RL's own warehouse team (`recordWarehouseUse`): never shipped. */
  "warehouse_use",
  /**
   * `moveToTrim`: sheets into trim stock at $0, or stock board taken out to be trimmed, its cost
   * written off.
   */
  "trim",
  /**
   * Empty pallets (docs/empty-pallets.md) used under finished goods booked to stock, or put back
   * when the booking is reversed.
   */
  "pallet_use",
  /** Kept from deliveries and added to stock at no cost. */
  "pallet_reuse",
] as const;

/**
 * `finished` = a spec version's part; `board` = a sheet size; `roll` = chipboard, stocked in pounds
 * (unit LB) and bought by the ton.
 */
export const stockPartKinds = ["finished", "board", "other", "roll"] as const;

/**
 * What the stock team calls each kind of stock (the Stock tabs), in their order. A part's comes
 * from its kind and flags (the server's `PART_CATEGORY`); `overrun` is not a part's but its
 * pallets': finished goods a completed job left over and released to stock.
 * - `stockSheets`: `board`, `is_stock_board`.
 * - `finishedStock`: RL's own generic boxes, the finished parts of the house account's items
 *   (`customers.house_account`).
 * - `trim`: reusable board offcuts (`board`, `is_trim`).
 * - `customSheets`: board bought for one job (`board`, neither stock nor trim).
 * - `finished`: a customer's own product.
 * - `ink`: stock and customer ink (`other` parts with an `ink_parts` row).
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

/** `material`: board, rolls and other bought-in parts. */
export const stockClasses = ["finished", "material"] as const;

export const toolingConditions = ["good", "worn", "damaged", "retired"] as const;

/** `PCKp042`. */
export const minimumStockModes = ["all", "physical", "available", "availableLessOrders"] as const;

/** The second list is what they count. */
export const stocktakeStatuses = ["counting", "posted", "cancelled"] as const;
export const stocktakeScopes = ["all", "finished", "material"] as const;

export const materialKinds = ["board", "roll", "other"] as const;
export const materialStockShows = ["held", "required", "all"] as const;
export const materialValuationIncludes = ["all", "stock", "bespoke"] as const;

/** What the review lists, and where an item stands. */
export const finishedCoverShows = ["review", "all"] as const;
export const finishedCoverStates = ["below_min", "reorder", "over_max", "ok"] as const;

/** Without its version: CPP1001, or an older one like CPP252B or MSL5.3A. See ItemNumber.ts. */
export const itemNoPattern = /^[A-Z0-9][A-Z0-9.-]{0,23}$/;
export const isItemNo = (text: string): boolean => itemNoPattern.test(text);

/** As staff and customers see it: CPP1001, CPP1001.1 for version 2. */
export const itemNumber = (itemNo: string, versionNo: number | null = 1): string =>
  versionNo !== null && versionNo > 1 ? `${itemNo}.${versionNo - 1}` : itemNo;

/** 1 inch, when none is given: wide enough that 8 × 6 × 3 finds 8 × 6.75 × 3, and little more. */
export const SPEC_SIZE_TOLERANCE_16THS = 16;

export const LINE_INSTRUCTION_LABELS = {
  exactQty: "Exact quantity",
  disposablePallets: "Disposable pallets",
  vOnFlats: "V on flats",
} as const;

export const lineInstructions = (
  line: Partial<Readonly<Record<keyof typeof LINE_INSTRUCTION_LABELS, boolean>>>,
): ReadonlyArray<string> =>
  (["exactQty", "disposablePallets", "vOnFlats"] as const)
    .filter((flag) => line[flag])
    .map((flag) => LINE_INSTRUCTION_LABELS[flag]);
