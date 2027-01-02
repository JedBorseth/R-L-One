import type * as RpcGroup from "effect/rpc/RpcGroup";
import { isOutsideOnly, type Permission } from "./Permissions.ts";
import type { PortalRequestRpcs } from "./PortalRequest.ts";
import type { RlOneRpcs } from "./Rpcs.ts";
import type { OrderStatusRpcs } from "./StatusLink.ts";

/**
 * The name of every staff RPC in the contract. The customers' order-status and request groups
 * have no `Authentication` middleware (a token opens them), so they need no permission.
 */
export type RpcName = Exclude<
  RpcGroup.Rpcs<typeof RlOneRpcs>["_tag"],
  RpcGroup.Rpcs<typeof OrderStatusRpcs>["_tag"] | RpcGroup.Rpcs<typeof PortalRequestRpcs>["_tag"]
>;

/**
 * What a call needs: a permission, or `signedIn` for lookups any active member of staff may
 * read (code tables, flutes, styles, board grades, machines, the calendar), because screens across
 * every area fill their pickers from them. Nobody from outside the company may (`OUTSIDE_RPCS`).
 */
export type RpcPermission = Permission | "signedIn" | AnyOf;

/**
 * Any one of these permissions: for a write two areas share, whose handler narrows what each
 * may change (the codes accounting keeps on Setup > Codes, `invoicingCodeKinds`).
 */
type AnyOf = readonly [Permission, Permission, ...Array<Permission>];

/**
 * The permission each RPC needs. The backend's `Authentication` middleware refuses a call
 * whose user lacks it with `Forbidden`, and the web app hides what a user can't call.
 * The type lists every RPC, so a new RPC doesn't compile until it has an entry here.
 *
 * Reading prices or costs needs only the area's `view`; handlers blank selling prices for
 * users without `prices.view`, costs for users without `costs.view` and margins for users
 * without `margins.view`.
 */
export const RPC_PERMISSIONS = {
  // Reference: code tables and document numbers
  listReferenceCodes: "signedIn",
  upsertReferenceCode: ["setup.edit", "invoicing.edit"],
  setReferenceCodeActive: ["setup.edit", "invoicing.edit"],
  referenceCodeUses: ["setup.edit", "invoicing.edit"],
  // Outside process contracts: costs are blanked without `costs.view`.
  listOutsideProcessContracts: "signedIn",
  upsertOutsideProcessContract: "rates.edit",
  deleteOutsideProcessContract: "rates.edit",
  listNumberSequences: "setup.view",
  // Lead times propose due dates on order entry and purchase orders: anyone may read them.
  getLeadTimes: "signedIn",
  setLeadTimes: "setup.edit",
  // Order entry, converting a quote and a stock job fill the due date in with it.
  proposedDueDate: "signedIn",
  // What order entry and Convert start with: anyone may read them.
  getOrderEntrySettings: "signedIn",
  setOrderEntrySettings: "setup.edit",
  // Tax by province. Delivery addresses show the code their goods will take.
  listProvinceTaxCodes: "signedIn",
  saveProvinceTaxCodes: "setup.edit",
  taxForShipTo: "sales.view",
  // The company's own details print on every document (invoices, despatch notes, quotes).
  getCompanySettings: "signedIn",
  // Only admins change the company's legal details and tax numbers; `users.manage` is the
  // admin-only permission. Accounts (`company.tax`) keeps the tax registration numbers alone:
  // the handler refuses any other field.
  updateCompanySettings: ["users.manage", "company.tax"],
  // QuickBooks Online (docs/quickbooks.md). Anyone who sees setup sees whether it is
  // connected and can check it; only admins connect or disconnect the company's books.
  getQuickBooksStatus: "setup.view",
  checkQuickBooksConnection: "setup.view",
  startQuickBooksConnection: "users.manage",
  disconnectQuickBooks: "users.manage",
  setNumberSequence: "setup.edit",

  // A record's History: the handler refuses kinds the user can't open
  // (HISTORY_KIND_PERMISSIONS) and withholds prices, costs and contact details.
  listRecordHistory: "signedIn",
  // The same, for a Setup screen or a shared board (HISTORY_AREA_TABLES).
  listAreaHistory: "signedIn",

  // The counts on a record's tabs: the handler leaves out (null) what the user may not see.
  countRecordTabs: "signedIn",

  // Who else is editing a page: names of staff only, and only of a page the caller names.
  listPageEditors: "signedIn",
  setPageEditing: "signedIn",

  // Comments on records: the handlers refuse kinds the user can't open
  // (COMMENT_KIND_PERMISSIONS). Commenting changes no record, so the area's view is enough.
  listComments: "signedIn",
  countComments: "signedIn",
  addComment: "signedIn",
  editComment: "signedIn",
  deleteComment: "signedIn",
  // Asking for a step only another role may do: the handlers need the record's own view
  // (`STAFF_ASKS`), and only those asked, or who asked, take a request off the list.
  askStaff: "signedIn",
  getStaffAsk: "signedIn",
  listStaffAsks: "signedIn",
  closeStaffAsk: "signedIn",
  // Notifications: each user reads and clears only their own.
  listNotifications: "signedIn",
  markNotificationsRead: "signedIn",
  getPushSetup: "signedIn",
  subscribePush: "signedIn",
  unsubscribePush: "signedIn",
  sendTestPush: "signedIn",
  getNotificationSettings: "signedIn",
  setNotificationSettings: "signedIn",
  // Staff alerts: only admins send them (`users.manage` is the admin-only permission).
  listStaffAlerts: "users.manage",
  sendStaffAlert: "users.manage",
  // Watching a record: the handlers refuse kinds the user can't open.
  getRecordWatch: "signedIn",
  setRecordWatch: "signedIn",
  listWatchedRecords: "signedIn",
  // Leaves out the kinds the user can't open.
  listStars: "signedIn",

  // The ⌘K menu: the handler leaves out kinds of record the user can't open
  // (SEARCH_KIND_PERMISSIONS).
  globalSearch: "signedIn",

  // Files on records: the handlers refuse anyone without the record kind's permissions
  // (ATTACHMENT_KIND_ACCESS), so one set of calls serves every kind of record.
  listAttachments: "signedIn",
  updateAttachment: "signedIn",
  copyAttachments: "signedIn",
  deleteAttachment: "signedIn",

  // Special Routines exports, as the list each comes from. The customer contact exports
  // also need `contacts.view` (the handler refuses with `Forbidden`); spec prices are blank
  // without `prices.view`.
  exportSpecifications: "estimating.view",
  exportCustomerContacts: "sales.view",
  exportSupplierContacts: "purchasing.view",
  exportMarketingContacts: "sales.view",

  // Customers and CRM
  listCustomers: "sales.view",
  pageCustomers: "sales.view",
  customerListSummary: "sales.view",
  getCustomer: "sales.view",
  // Credit is accounting's: the handlers also ask for `credit.edit` to set or change the
  // credit status, prepaid orders, credit limit or payment terms.
  createCustomer: "sales.edit",
  updateCustomer: "sales.edit",
  recordOnboardingCheck: "sales.edit",
  suggestItemPrefix: "estimating.edit",
  renameCustomer: "setup.edit",
  previewCustomerMerge: "setup.edit",
  mergeCustomers: "setup.edit",
  convertProspect: "sales.edit",
  listContacts: "sales.view",
  createContact: "sales.edit",
  updateContact: "sales.edit",
  deleteContact: "sales.edit",
  listDeliveryAddresses: "sales.view",
  createDeliveryAddress: "sales.edit",
  updateDeliveryAddress: "sales.edit",
  listCustomerActivities: "sales.view",
  logCustomerActivity: "sales.edit",
  listCrmTasks: "sales.view",
  pageCrmTasks: "sales.view",
  createCrmTask: "sales.edit",
  updateCrmTask: "sales.edit",
  completeCrmTask: "sales.edit",
  deleteCrmTask: "sales.edit",

  // Suppliers
  listSuppliers: "purchasing.view",
  pageSuppliers: "purchasing.view",
  getSupplier: "purchasing.view",
  // Supplier deliveries against their due dates: counts and days, no prices.
  supplierOnTime: "purchasing.view",
  createSupplier: "purchasing.edit",
  updateSupplier: "purchasing.edit",
  renameSupplier: "purchasing.edit",
  listSupplierContacts: "purchasing.view",
  createSupplierContact: "purchasing.edit",
  updateSupplierContact: "purchasing.edit",
  deleteSupplierContact: "purchasing.edit",
  listSupplierAddresses: "purchasing.view",
  createSupplierAddress: "purchasing.edit",
  updateSupplierAddress: "purchasing.edit",
  deleteSupplierAddress: "purchasing.edit",

  // Estimating setup: flutes, styles, board grades, machines, calendar
  listFlutes: "signedIn",
  upsertFlute: "setup.edit",
  listStyles: "signedIn",
  getStyle: "signedIn",
  createStyle: "setup.edit",
  updateStyle: "setup.edit",
  setStyleRoute: "setup.edit",
  cloneStyle: "setup.edit",
  listMaterials: "signedIn",
  createMaterial: "rates.edit",
  updateMaterial: "rates.edit",
  addStandardMaterials: "rates.edit",
  listSupplierMaterials: "setup.view",
  upsertSupplierMaterial: "rates.edit",
  deleteSupplierMaterial: "rates.edit",
  // Who a grade is bought from first (Setup > Board grades > Preferred suppliers).
  listBoardSupplierRules: "setup.view",
  saveBoardSupplierRule: "setup.edit",
  removeBoardSupplierRule: "setup.edit",
  listMachines: "signedIn",
  getMachine: "signedIn",
  // Machines, operators' sign-ins and the floor's switches are the production office's.
  createMachine: "machines.edit",
  updateMachine: "machines.edit",
  applyMachineStandards: "machines.edit",
  listCalendarDays: "signedIn",
  setCalendarDay: "production.edit",
  setCalendarDays: "production.edit",
  clearCalendarDays: "production.edit",
  copyMachineCalendar: "production.edit",
  deleteCalendarDay: "production.edit",

  // Specifications, samples, customer prices
  listSpecs: "estimating.view",
  pageSpecs: "estimating.view",
  searchSpecsBySize: "estimating.view",
  pageSpecsBySize: "estimating.view",
  getSpec: "estimating.view",
  createSpec: "estimating.edit",
  // Costing a spec on the quote engine: the inputs are a quote's workings (blanked by the
  // handler for staff who may not see them, as `getQuote`).
  getSpecCosting: "estimating.view",
  costSpec: "estimating.edit",
  // Changing an approved or ordered version in place also needs `prices.edit` (the handler).
  updateSpecVersion: "estimating.edit",
  markSpecChecked: "estimating.edit",
  raiseSpecVersion: "estimating.edit",
  cloneSpec: "estimating.edit",
  setSpecQtyBreaks: "estimating.edit",
  setSpecMinOrderValues: "prices.edit",
  setSpecPalletPrice: "prices.edit",
  // How an item is made is Planning's to say as much as Quoting's: at any status with
  // `production.edit` (the handler).
  setSpecRoute: ["estimating.edit", "production.edit"],
  // A spec's kit components; the kit's costing needs `costs.view` (blanked in the handler).
  getSpecKit: "estimating.view",
  setSpecComponents: "estimating.edit",
  setSpecCharges: "estimating.edit",
  setSpecStatus: "estimating.edit",
  // Checking an AI conversion is correcting the item against its file: whoever edits items.
  markSpecAiReviewed: "estimating.edit",
  // A spec's potential value is what the rep thinks the item could be worth a year, not a
  // price: Sales sets it (seeing it needs `prices.view`; the handlers blank it).
  setSpecPotentialValue: ["sales.edit", "prices.edit"],
  setSpecCustoms: "estimating.edit",
  setSpecOrdering: "estimating.edit",
  moveSpec: "estimating.edit",
  // A new item number reaches every record that names the item, and paperwork already out
  // carries the old one: managers and admins only, like changing an account code.
  renumberSpec: "setup.edit",
  // Whoever keeps the item moves its stock to a new version, as does whoever keeps stock.
  moveSpecVersionStock: ["estimating.edit", "stock.edit"],
  archiveSpec: "estimating.edit",
  setToolLocation: "tooling.edit",
  // Archiving every old item at once is housekeeping for managers and admins, not for whoever
  // keeps one item (`archiveSpec`). The preview only counts, but it is the first step.
  previewSpecArchive: "setup.edit",
  archiveOldSpecs: "setup.edit",
  listSpecEvents: "estimating.view",
  listSpecSamples: "estimating.view",
  pageSpecSamples: "estimating.view",
  getSamplePackingSlip: "estimating.view",
  // Documents attached to a spec: kept with it, like its samples.
  listSpecDocuments: "estimating.view",
  addSpecDocument: "estimating.edit",
  updateSpecDocument: "estimating.edit",
  removeSpecDocument: "estimating.edit",
  createSpecSample: "estimating.edit",
  updateSpecSample: "estimating.edit",
  replySpecSample: "estimating.edit",
  sendSpecSample: "estimating.edit",
  // Whoever asks for a sample raises its job, as whoever enters an order raises the order's:
  // `production.edit` is for jobs raised with no request behind them.
  makeSpecSample: "estimating.edit",
  listCustomerPrices: "prices.view",
  pageCustomerPrices: "prices.view",
  setCustomerPriceBands: "prices.edit",
  getDeliverToPricing: "prices.view",
  approveDeliverToPrices: "prices.edit",
  listCustomerPriceHistory: "prices.view",
  pageCustomerPriceHistory: "prices.view",

  // Sales orders
  listSalesOrders: "orders.view",
  pageSalesOrders: "orders.view",
  // Money in the order book summary is zero for staff without `prices.view`.
  orderBookSummary: "orders.view",
  // Its job and order figures are left out for staff without production.view / orders.view.
  dashboardSummary: "orders.view",
  // On-time shipping is null without `despatch.view`, quotes won and revenue without
  // `prices.view`.
  morningNumbers: "production.view",
  // Counts of orders by stage, no prices.
  ordersByStage: "orders.view",
  // The orders someone follows, line by line: no prices.
  listFollowedLines: "orders.view",
  listOrderLines: "orders.view",
  pageOrderLines: "orders.view",
  getSalesOrder: "orders.view",
  // Amending a line, its price too: re-pricing from file or typing one is order entry, as when
  // the line was entered. While a new item's price awaits approval the price needs `prices.edit`,
  // checked in the handler.
  previewOrderLineAmendment: "orders.edit",
  amendOrderLine: "orders.edit",
  recordCustomerTold: ["orders.edit", "despatch.edit", "production.edit"],
  setLateOrderStep: ["orders.edit", "despatch.edit", "production.edit"],
  // Call-off schedules: delivery instalments of an order line.
  listCallOffs: "orders.view",
  setCallOffs: "orders.edit",
  // Order-status links for customers: no prices, but they open an order to someone outside.
  listStatusLinks: "orders.view",
  createStatusLink: "orders.edit",
  revokeStatusLink: "orders.edit",
  replaceStatusLink: "orders.edit",
  // Customer quote and order requests sent through status links. Accepting one raises a
  // quote or an order, so it needs what that does; declining needs the same, by kind,
  // checked in the handler.
  listCustomerRequests: "sales.view",
  pageCustomerRequests: "sales.view",
  getCustomerRequest: "sales.view",
  acceptQuoteRequest: "estimating.edit",
  acceptOrderRequest: "orders.edit",
  declineCustomerRequest: "sales.view",
  createOrderFromSpec: "orders.edit",
  listOrderItems: "orders.edit",
  previewOrderLine: "orders.edit",
  /** Rolling a price increase back on a line (`rollBackReason`) also needs `prices.edit`. */
  enterSalesOrder: "orders.edit",
  addSalesOrderLines: "orders.edit",
  addOrderLine: "orders.edit",
  updateSalesOrder: "orders.edit",
  updateOrderLine: "orders.edit",
  cancelOrderLine: "orders.edit",
  closeOrderLineShort: "orders.edit",
  cancelSalesOrder: "orders.edit",
  changeOrderCustomer: "orders.edit",
  listOrdersWithPo: "orders.view",
  setOrderPriceHold: "orders.edit",
  // Payment before shipping: accounts take the money, so they release the order.
  recordOrderPayment: "credit.override",
  removeOrderPayment: "credit.override",
  // Using the new item's price without `prices.edit` asks for it instead (checked in the handler).
  changeOrderLineItem: "orders.edit",
  previewOrderLineItemChange: "orders.edit",
  listOutdatedOrderLines: "orders.view",
  decideOrderLinePriceChange: "prices.edit",
  rollBackOrderLinePrices: "prices.edit",
  setOrderCharges: "orders.edit",
  getOrderAcknowledgement: "orders.view",
  markOrderAcknowledgementSent: "orders.edit",
  listOrderAcknowledgements: "orders.view",
  markOrderAcknowledgementsSent: "orders.edit",
  // Outstanding orders reports (PCKp050, SOPp022): values are blanked without `prices.view`.
  outstandingOrdersReport: "orders.view",
  ordersDueAnalysis: "orders.view",

  // Production: works orders, planning, crew, shop-floor bookings
  listWorksOrders: "production.view",
  pageWorksOrders: "production.view",
  worksOrderCounts: "production.view",
  // Production reports; the valuation prices hours at machine labour and overhead rates.
  productionReport: "production.view",
  productionEfficiency: "production.view",
  productionValuation: "costs.view",
  // Gross profit by job: what each job sold for is null without `prices.view`.
  jobProfit: "costs.view",
  redoCosts: "costs.view",
  // The downtime cost is null for staff without `costs.view`.
  productionDowntime: "production.view",
  productionWaste: "production.view",
  productionOee: "production.view",
  // Dies and plates: their own permissions, so whoever keeps the register need not see jobs or
  // planning.
  listTooling: "tooling.view",
  getTooling: "tooling.view",
  createTooling: "tooling.edit",
  updateTooling: "tooling.edit",
  retireTooling: "tooling.edit",
  // Naming a die or plate on an item changes the item's current version, as receiving a
  // tooling PO line does; the tooling register's editors may do it.
  linkToolingSpec: "tooling.edit",
  // Die types (Setup > Die types): the die form and tooling PO lines pick from them.
  listDieTypes: "signedIn",
  saveDieType: "setup.edit",
  setDieTypeRetired: "setup.edit",
  reorderDieTypes: "setup.edit",
  // How long an unused die or plate is kept: the disposal list on Dies and Printing plates.
  getToolingSettings: "signedIn",
  setToolingSettings: "setup.edit",
  // Supplier sheet limits (Setup > Supplier sheet limits; Trello card 101): Edit item checks
  // the order sheet against them, so anyone signed in reads them.
  getSheetSizeSetup: "signedIn",
  saveSupplierSheetLimit: "setup.edit",
  removeSupplierSheetLimit: "setup.edit",
  saveSheetSizeSettings: "setup.edit",
  // Tooling to order: the buyer's list. Its charges are null without `costs.view`.
  listToolingNeeds: "purchasing.view",
  dismissToolingNeed: "purchasing.edit",
  restoreToolingNeed: "purchasing.edit",
  // Dies and plates needing repair (Trello card 105): the register's editors flag them and
  // mark them repaired. Order, job and purchasing screens each warn about the ones they need;
  // every role that sees those screens holds the register's `production.view`.
  flagToolingRepair: "tooling.edit",
  markToolingRepaired: "tooling.edit",
  listToolingGaps: "tooling.view",
  listToolingRepairs: "tooling.view",
  getWorksOrder: "production.view",
  createStockWorksOrder: "production.edit",
  updateWorksOrder: "production.edit",
  getJobSheet: "production.view",
  markJobSheetPrinted: "production.edit",
  markJobSheetsPrinted: "production.edit",
  listOrderLineJobs: "orders.view",
  getOrderJobSheet: "orders.view",
  addJobOperation: "production.edit",
  setJobSteps: "production.edit",
  updateJobOperation: "production.edit",
  deleteJobOperation: "production.edit",
  reorderJobOperations: "production.edit",
  planOperation: "production.edit",
  replanWorksOrder: "production.edit",
  machineSchedule: "production.view",
  machineJobs: "production.view",
  productionPlan: "production.view",
  pageProductionPlan: "production.view",
  moveOperation: "production.edit",
  unplanOperation: "production.edit",
  unplannedOperations: "production.view",
  // What-if moves are thrown away; saving them is planning.
  planWhatIf: "production.view",
  previewPlanMoves: "production.view",
  previewReplan: "production.view",
  applyPlanMoves: "production.edit",
  undoPlanMoves: "production.edit",
  planHours: "production.view",
  planArrears: "production.view",
  rescheduleArrears: "production.edit",
  // Suggested days and the working week: planning is production work.
  planSuggestions: "production.view",
  acceptPlanSuggestions: "production.edit",
  workingWeek: "production.view",
  setWorkingWeekDay: "production.edit",
  clearWorkingWeekDay: "production.edit",
  planningSettings: "production.view",
  updatePlanningSettings: "production.edit",
  weekCrew: "production.view",
  usualMachines: "production.view",
  dailyTasks: "production.view",
  saveDailyTasks: "production.edit",
  clearDailyTasks: "production.edit",
  upcomingJobs: "production.view",
  setMachineCrew: "production.edit",
  copyWeekCrew: "production.edit",
  bookProduction: "production.book",
  bookProductionBatch: "production.book",
  correctBooking: "production.book",
  listBookings: "production.view",
  pageBookings: "production.view",
  bookToStock: "production.book",
  bookProductionToStock: "production.book",
  // Taking a receipt back out is booking to stock undone.
  reverseJobReceipt: "production.book",
  amendJobReceipt: "production.book",
  // Kits: assembling books components out and kits into stock, like booking to stock.
  getKitProgress: "production.view",
  listOrderKits: "orders.view",
  assembleKits: "production.book",
  // Board goes to a job from the machine (`production.book`) or from the stores (`stock.edit`).
  issueMaterial: ["production.book", "stock.edit"],
  reverseMaterialIssue: ["production.book", "stock.edit"],
  completeOperation: "production.book",
  completeWorksOrder: "production.edit",
  reopenWorksOrder: "production.edit",
  cancelWorksOrder: "production.edit",
  // Holding a job stops the floor starting it: the planner's call.
  splitWorksOrder: "production.edit",
  mergeWorksOrders: "production.edit",
  mergeableJobs: "production.view",
  holdWorksOrder: "production.edit",
  releaseWorksOrder: "production.edit",
  // CAD is done by whoever quoted the item or plans the job.
  setJobCadReady: ["estimating.edit", "production.edit"],
  // Close-out checks: what booking to stock is checked against, and reconciling a job in the
  // office (it issues, returns and books, so it is office production work).
  jobCheckFacts: "production.view",
  listJobCloseOuts: "production.view",
  closeOutJob: "production.edit",
  // Shop-floor timers: a stopped timer is a booking. Putting one right is the office's.
  floorOperator: "production.view",
  linkMyOperator: "production.book",
  listOperatorAccounts: "setup.view",
  setOperatorAccount: "machines.edit",
  floorMachine: "production.view",
  floorJob: "production.view",
  // Planning tells the floor; any tablet closes a notice it has shown.
  floorNotices: "production.view",
  sendFloorNotice: "production.edit",
  withdrawFloorNotice: "production.edit",
  closeFloorNotice: "production.view",
  runningTimers: "production.view",
  startTimer: "production.book",
  stopTimer: "production.book",
  setTimerHelpers: "production.book",
  pauseTimer: "production.book",
  resumeTimer: "production.book",
  holdTimer: "production.book",
  updateTimer: "production.edit",
  discardTimer: "production.book",
  // The floor's own run order for the day, and notes for next time on an item. Changing or
  // removing someone else's note is the office's (the handler checks `production.edit`).
  reorderFloorJobs: "production.book",
  itemRunNotes: "production.view",
  addItemRunNote: "production.book",
  updateItemRunNote: "production.book",
  deleteItemRunNote: "production.book",
  // Sheet requests and the Forklift screen (docs/sheet-requests.md): operators ask from the
  // tablet; the forklift drivers (Shop floor, or Stores) take and deliver; managers turn a
  // line on.
  machineSheetRequests: "production.view",
  requestSheets: "production.book",
  cancelSheetRequest: "production.book",
  forkliftBoard: "production.view",
  takeSheetRequest: ["production.book", "stock.edit"],
  deliverSheetRequest: ["production.book", "stock.edit"],
  sheetRequestMachines: "production.view",
  setSheetRequestsOn: "machines.edit",
  // Problems reported from the shop floor tablets (docs/floor-problems.md): operators report
  // from the tablet; anyone who sees jobs may answer (a supervisor may hold only Shop floor);
  // managers turn a line on and choose who each kind alerts on Setup › Machines.
  machineFloorProblems: "production.view",
  reportFloorProblem: "production.book",
  listFloorProblems: "production.view",
  answerFloorProblem: "production.view",
  floorProblemSettings: "setup.view",
  setFloorProblemsOn: "machines.edit",
  setFloorProblemRecipients: "machines.edit",

  // Purchasing and goods in
  // Outwork: jobs, orders and the plan show it; its purchase orders are purchasing's.
  listOutwork: "production.view",
  raiseOutworkOrder: "purchasing.edit",
  raiseLineOrder: "purchasing.edit",
  recordOutworkSend: "purchasing.edit",
  listPurchaseOrders: "purchasing.view",
  // A PO number and its supplier, for whoever moves an order or edits an address.
  listPurchaseOrdersSentToOldAddress: ["purchasing.view", "orders.view"],
  pagePurchaseOrders: "purchasing.view",
  listPurchaseOrderLines: "purchasing.view",
  pagePurchaseOrderLines: "purchasing.view",
  // PO order book entries; an expected value is a cost, so the handler also needs `costs.view`.
  setPurchaseOrderLineAcknowledged: "purchasing.edit",
  setPurchaseOrderLineExpectedValue: "purchasing.edit",
  // Purchase order reports (PCKp025, PCKp040): values are blanked without `costs.view`.
  purchaseOrderReport: "purchasing.view",
  getPurchaseOrder: "purchasing.view",
  createPurchaseOrder: "purchasing.edit",
  updatePurchaseOrder: "purchasing.edit",
  setPurchaseOrderCharges: "purchasing.edit",
  addPurchaseOrderLine: "purchasing.edit",
  updatePurchaseOrderLine: "purchasing.edit",
  completePurchaseOrderLine: "purchasing.edit",
  cancelPurchaseOrderLine: "purchasing.edit",
  // With goods in, cancelling their receipts too also needs `goods.receive` (the handler).
  cancelPurchaseOrder: "purchasing.edit",
  setPurchaseOrderSupplierNo: "purchasing.edit",
  recordPurchaseOrderSent: "purchasing.edit",
  listPurchaseOrdersToPrint: "purchasing.view",
  listBoardOrdersToPrint: "purchasing.view",
  markPurchaseOrdersPrinted: "purchasing.edit",
  unlockPurchaseOrder: "purchasing.edit",
  listStaleBoardOrderLines: "purchasing.view",
  pageStaleBoardOrderLines: "purchasing.view",
  cancelPurchaseOrderLines: "purchasing.edit",
  listSupplierRequests: "purchasing.view",
  pageSupplierRequests: "purchasing.view",
  getSupplierRequest: "purchasing.view",
  createSupplierRequest: ["purchasing.edit", "estimating.edit"],
  updateSupplierRequest: ["purchasing.edit", "estimating.edit"],
  recordSupplierRequestSent: ["purchasing.edit", "estimating.edit"],
  recordSupplierRequestReply: ["purchasing.edit", "estimating.edit"],
  askOtherSuppliers: ["purchasing.edit", "estimating.edit"],
  // The three that show or use a supplier's prices need `costs.view` too, in the handler.
  supplierRequestChoices: "purchasing.view",
  // The price others buy and quote at: whoever decides on suppliers, or keeps the price lists.
  keepSupplierRequestPrices: ["purchasing.decide", "rates.edit"],
  raiseSupplierRequestOrder: "purchasing.edit",
  cancelSupplierRequest: ["purchasing.edit", "estimating.edit"],
  // Supplier prices for bought-in products are costs: handlers blank them without `costs.view`.
  listPurchasableParts: "purchasing.view",
  listSupplierPartPrices: "purchasing.view",
  upsertSupplierPartPrice: "purchasing.edit",
  deleteSupplierPartPrice: "purchasing.edit",
  // Expected deliveries: the stores and forklift drivers (Shop floor) see what is coming;
  // only the office (`purchasing.edit`) changes an ETA, its unload spot or pallets.
  listExpectedDeliveries: "stock.view",
  listExpectedDeliveryChanges: "stock.view",
  setExpectedDeliveryEta: "purchasing.edit",
  setExpectedDeliveryDetails: "purchasing.edit",
  // Receiving is the dock's work as well as the buyer's, so it has its own permission.
  // Goods the supplier took straight to the customer add no stock: whoever keeps the PO may record
  // them too. The handler refuses `purchasing.edit` alone any other receipt.
  receiveGoods: ["goods.receive", "purchasing.edit"],
  receiveSupplierDelivery: "goods.receive",
  // Makes a sales order too: the handler also needs `orders.edit`.
  enterBackToBackOrder: "purchasing.edit",
  // Supplier follow-ups raised at goods-in: quantities, no costs.
  listPurchaseFollowUps: "purchasing.view",
  pagePurchaseFollowUps: "purchasing.view",
  clearPurchaseFollowUp: "purchasing.edit",
  // Taking a wrong size or grade for a job is the board decider's call as well as the buyer's.
  acceptReceivedBoard: ["purchasing.edit", "purchasing.decide"],
  listGoodsReceipts: "purchasing.view",
  pageGoodsReceipts: "purchasing.view",
  getGoodsReceipt: "purchasing.view",
  goodsReceiptTags: "purchasing.view",
  // Whoever may record goods the customer has may undo it. The handler refuses `purchasing.edit`
  // alone any other receipt, as for `receiveGoods`.
  cancelGoodsReceipt: ["goods.receive", "purchasing.edit"],
  // Supplier returns (PCKt001err, report PCKp062): values are blanked without `costs.view`.
  returnToSupplier: "goods.receive",
  cancelSupplierReturn: "goods.receive",
  listSupplierReturns: "purchasing.view",
  // Supplier invoice matching (PCKt017, report PCKp066): every value is a cost, so the
  // handlers also need `costs.view`. Purchasing and accounts both match them, record their tax
  // and credit notes and correct them; accounting marks one posted once it is keyed, as for
  // sales invoices.
  listUnallocatedReceipts: "purchasing.view",
  receivedNotInvoiced: "purchasing.view",
  billedNotReceived: "purchasing.view",
  listPurchaseVariances: "purchasing.view",
  listUnbilledPurchaseCharges: "purchasing.view",
  listLandedCosts: "purchasing.view",
  allocatePurchaseInvoice: ["purchasing.edit", "invoicing.edit"],
  recordSupplierCredit: ["purchasing.edit", "invoicing.edit"],
  updatePurchaseInvoice: ["purchasing.edit", "invoicing.edit"],
  removePurchaseInvoiceLine: ["purchasing.edit", "invoicing.edit"],
  listPurchaseInvoices: "purchasing.view",
  pagePurchaseInvoices: "purchasing.view",
  purchaseInvoiceTotals: "purchasing.view",
  exportPurchaseInvoiceLines: "purchasing.view",
  getSupplierPostingTotals: "purchasing.view",
  getPurchaseInvoice: "purchasing.view",
  markPurchaseInvoicesPosted: "invoices.issue",
  markPurchaseInvoicesExported: "invoices.issue",
  undoPurchaseInvoicesPosted: "invoices.issue",
  // Roll needs carry the quoted $ per ton, a cost.
  rollNeeds: "costs.view",
  raiseRollPurchaseOrder: "purchasing.edit",
  // Job board proposals price each line from the supplier's board price bands, a cost.
  listJobBoardProposals: "costs.view",
  // Names jobs and specs only, no prices: anyone who sees Board to order's page may read it.
  listJobsWithoutBoard: "purchasing.view",
  raiseJobBoardPurchaseOrders: "purchasing.edit",
  holdFreeBoardForJob: "purchasing.edit",
  // Kit part proposals carry what each part costs.
  listKitPartProposals: "costs.view",
  raiseKitPartPurchaseOrders: "purchasing.edit",
  // Board sourcing decisions (BoardDecision.ts): the office sends a job, the decider decides
  // or sends it back, and whoever raises board POs processes it. Sending (or sending again)
  // and cancelling are the office's: the handlers also need `orders.edit` or
  // `purchasing.edit` (BOARD_DECISION_OFFICE). Prices are blanked without `costs.view`.
  listBoardDecisions: "purchasing.view",
  sendForBoardDecision: "purchasing.view",
  getBoardDecisionOptions: "purchasing.decide",
  decideBoardSourcing: "purchasing.decide",
  returnBoardDecision: "purchasing.decide",
  // Every stock board sheet with free stock, for the stock board picker. Costs are blanked
  // without `costs.view`.
  listStockBoardSheets: "stock.view",
  // Board to order's "Use stock board" is a stock decision taken there: the decider's.
  useStockBoardForJob: "purchasing.decide",
  processBoardDecision: "purchasing.edit",
  cancelBoardDecision: "purchasing.view",

  // Stock
  listParts: "stock.view",
  pageParts: "stock.view",
  getPart: "stock.view",
  createPart: "stock.edit",
  updatePart: "stock.edit",
  listPallets: "stock.view",
  pagePallets: "stock.view",
  openPalletCounts: "stock.view",
  adjustStock: "stock.adjust",
  adjustPalletStock: "stock.adjust",
  // Taking stock out for the warehouse's own use moves the book like an adjustment.
  recordWarehouseUse: "stock.adjust",
  transferStock: "stock.edit",
  allocatePallet: "stock.edit",
  // Splitting a finished pallet moves no stock off the book: it is stock work, like a transfer.
  splitPallet: "stock.edit",
  // The forklift driver holds only Shop floor: moving a pallet changes no quantity or value.
  movePallet: ["production.book", "stock.edit"],
  movePallets: ["production.book", "stock.edit"],
  listLoadTags: "stock.view",
  // Board by the sheet, traced by PO, and trim (docs/departures.md).
  listBoardLots: "stock.view",
  traceBoardPo: "stock.view",
  getTrimSettings: "signedIn",
  setTrimSettings: "setup.edit",
  // A job's leftovers go to trim when it is reconciled (production); stock board moved to trim
  // is a write-off, which the handler holds to `stock.adjust`.
  moveToTrim: ["stock.adjust", "production.book"],
  // Adds to the count, as an adjustment does.
  addTrimLot: "stock.adjust",
  moveTrimToRack: "stock.adjust",
  listTrimMoves: "stock.view",
  getJobTrim: "production.view",
  markRackTrim: "production.book",
  unmarkRackTrim: "production.book",
  // A customer's own sheets for a labour-only job, taken in at goods in.
  jobCustomerSheets: "production.view",
  receiveCustomerSheets: "goods.receive",
  removeCustomerSheets: "goods.receive",
  listStockMovements: "stock.view",
  pageStockMovements: "stock.view",
  stockValuation: "costs.view",
  stockAdjustmentTotals: "costs.view",
  // Stocktakes: counting is stock work; posting moves the book like an adjustment.
  listStocktakes: "stock.view",
  getStocktake: "stock.view",
  listStocktakeCounts: "stock.view",
  listStocktakePallets: "stock.view",
  listPartStocktakes: "stock.view",
  createStocktake: "stock.edit",
  recordStocktakeCount: "stock.edit",
  importStocktakeCounts: "stock.edit",
  changeStocktakeCount: "stock.edit",
  deleteStocktakeCount: "stock.edit",
  cancelStocktake: "stock.edit",
  postStocktake: "stock.adjust",
  // Stock reports: the valuations are costs; the lists are quantities.
  materialStockList: "stock.view",
  finishedStockCover: "stock.view",
  materialStockValuation: "costs.view",
  finishedStockValuation: "costs.view",
  customerStockStatus: "stock.view",
  customerStockRetention: "stock.view",
  minimumStockList: "stock.view",
  listStockBoard: "stock.view",
  raiseStockBoardPurchaseOrders: "purchasing.edit",
  // Reviewing an order orders nothing; its money is blanked without `costs.view`.
  reviewStockBoardOrder: "stock.view",
  // A size's minimum, re-order level and cover settings, as editing the part sets the first two.
  setStockBoardSettings: "stock.edit",
  // Roll stock (Trello card 72): grades and truck rules are setup; the stock, demand and the
  // truck proposed are quantities; raising the roll PO is purchasing.
  listRollGrades: "signedIn",
  upsertRollGrade: "rates.edit",
  deleteRollGrade: "rates.edit",
  listRollSupplierRules: "signedIn",
  setRollSupplierRule: "setup.edit",
  rollStock: "stock.view",
  rollJobDemand: "stock.view",
  rollStockToOrder: "stock.view",
  raiseRollStockOrder: "purchasing.edit",
  // A job's roll (card 99) is planned with the job: seen with production, changed by planners.
  jobRolls: "production.view",
  planJobRoll: "production.edit",
  removeJobRoll: "production.edit",
  setJobRollWaste: "production.edit",
  // Ink (docs/ink.md): the inks and what jobs need are stock; adding or changing an ink is
  // editing a part; linking a plate's colours is editing the plate; raising the ink PO is
  // purchasing. Booking ink used is an ordinary material issue (`issueMaterial`). Counting ink
  // on the shelf changes on hand, like any stock adjustment.
  listInks: "stock.view",
  upsertInk: "stock.edit",
  // Which ink each colour of a plate prints with is part of the plate register.
  listPlateInks: "tooling.view",
  setPlateInks: "tooling.edit",
  jobInks: "production.view",
  inkToOrder: "stock.view",
  raiseInkOrder: "purchasing.edit",
  countInk: "stock.adjust",
  // Empty pallets (docs/empty-pallets.md): the sizes and their stock are stock; adding or
  // changing a size is editing a part; counts, reused pallets and take-offs are stock
  // adjustments; raising the pallet PO is purchasing.
  listPalletSizes: "stock.view",
  upsertPalletSize: "stock.edit",
  countEmptyPallets: "stock.adjust",
  addReusedPallets: "stock.adjust",
  takeOffEmptyPallets: "stock.adjust",
  emptyPalletHistory: "stock.view",
  emptyPalletsToOrder: "stock.view",
  raiseEmptyPalletOrder: "purchasing.edit",
  locationStock: "stock.view",
  pageLocationStock: "stock.view",
  customerLocationStock: "stock.view",
  pageCustomerLocationStock: "stock.view",
  locatedStock: "stock.view",
  pageLocatedStock: "stock.view",
  transferCustomerLocationStock: "stock.edit",

  // Despatch
  listDespatchableLines: "despatch.view",
  pageDespatchableLines: "despatch.view",
  listLinePallets: "despatch.view",
  createDespatch: "despatch.edit",
  // The delivery terms, instructions and addresses a shipper needs, who may not open the
  // customer; the preview blanks its amounts without `prices.view`.
  getShippingCustomer: "despatch.edit",
  previewDespatchInvoice: "despatch.edit",
  cancelDespatch: "despatch.edit",
  listDespatches: "despatch.view",
  pageDespatches: "despatch.view",
  getDespatch: "despatch.view",
  setDespatchBlind: "despatch.edit",
  correctDespatch: "despatch.edit",
  setDespatchDelivery: "despatch.edit",
  // Customer returns: despatch records what came back; crediting it is a credit note.
  recordCustomerReturn: "despatch.edit",
  /** It raises jobs for an order, as entering one does. */
  makeReturnReplacements: "orders.edit",
  cancelCustomerReturn: "despatch.edit",
  listCustomerReturns: "despatch.view",
  pageCustomerReturns: "despatch.view",
  getCustomerReturn: "despatch.view",
  creditCustomerReturn: "invoices.credit",
  linkCustomerReturnCredit: "invoices.credit",
  setCustomerReturnNoCredit: "invoices.credit",
  // Empty pallets drivers collect: whether they earn a credit is accounts' to say.
  pagePalletCollections: "invoicing.view",
  listPalletBalances: "invoicing.view",
  settlePalletCollection: "invoices.credit",
  // Complaints: the office answers them with the orders. Linking changes nothing on the return,
  // job or credit note itself.
  createComplaint: "orders.edit",
  updateComplaint: "orders.edit",
  pageComplaints: "orders.view",
  getComplaint: "orders.view",
  linkComplaint: "orders.edit",
  unlinkComplaint: "orders.edit",
  // Freight (docs/transport.md): the shipper sees and changes the freight line before the
  // invoice is issued; amounts are blanked without `prices.view`.
  setDespatchFreight: "despatch.edit",
  proposeDespatchFreight: "despatch.edit",
  // The freight method, default delivery costs and post codes are setup tables.
  getFreightSettings: "setup.view",
  updateFreightSettings: "setup.edit",
  listDeliveryPostCodes: "setup.view",
  saveDeliveryPostCode: "setup.edit",
  deleteDeliveryPostCode: "setup.edit",
  // The zone rate card: quotes pick a zone from it and orders are priced from it, so both are
  // open to whoever sees customers, with no amounts without `prices.view`. Changing it also
  // needs `prices.view`.
  getFreightRateCard: "signedIn",
  saveFreightZone: "setup.edit",
  deleteFreightZone: "setup.edit",
  proposeFreight: "sales.view",
  // Item flags (Setup > Item flags): every list shows them, so anyone signed in reads them;
  // the flags and what each type gets are setup tables. An item's own flags are part of it.
  listItemFlags: "signedIn",
  saveItemFlag: "setup.edit",
  deleteItemFlag: "setup.edit",
  setItemTypeFlags: "setup.edit",
  getSpecFlags: "estimating.view",
  setSpecFlags: "estimating.edit",
  // Draft despatch notes: prepared and confirmed by whoever despatches.
  createDraftDespatch: "despatch.edit",
  listDraftDespatches: "despatch.view",
  pageDraftDespatches: "despatch.view",
  getDraftDespatch: "despatch.view",
  confirmDraftDespatch: "despatch.edit",
  cancelDraftDespatch: "despatch.edit",
  markDraftDespatchPrinted: "despatch.edit",
  // Transport setup: drivers, trucks and trip timings are setup tables. Trip screens read
  // the lists, so despatch staff can too.
  listDrivers: "signedIn",
  saveDriver: "setup.edit",
  setDriverActive: "setup.edit",
  listTrucks: "signedIn",
  saveTruck: "setup.edit",
  setTruckActive: "setup.edit",
  getTransportSettings: "signedIn",
  updateTransportSettings: "setup.edit",
  // Trips are despatch work: whoever sees despatches sees the trips, whoever edits them plans.
  getTripBoard: "despatch.view",
  getTrip: "despatch.view",
  createTrip: "despatch.edit",
  updateTrip: "despatch.edit",
  setTripStops: "despatch.edit",
  addTripStops: "despatch.edit",
  moveTripStop: "despatch.edit",
  setTripStatus: "despatch.edit",
  setStopCalled: "despatch.edit",
  deleteTrip: "despatch.edit",
  planTrips: "despatch.edit",
  listTrips: "despatch.view",
  listUnmappedPlaces: "despatch.view",
  pageTrips: "despatch.view",
  planOrderLines: "despatch.edit",
  saveTripPickup: "despatch.edit",
  removeTripPickup: "despatch.edit",
  getTripSheet: "despatch.view",
  // Collection trips share the trip engine: the same staff plan them. The collection status
  // of a PO line is purchasing's (the collection schedule's UpdateStatus).
  listCollectionTrips: "despatch.view",
  pageCollectionTrips: "despatch.view",
  getCollectionTrip: "despatch.view",
  createCollectionTrip: "despatch.edit",
  updateCollectionTrip: "despatch.edit",
  setTripCollections: "despatch.edit",
  setCollectionTripStatus: "despatch.edit",
  deleteCollectionTrip: "despatch.edit",
  planCollections: "despatch.edit",
  setCollectionStatuses: "purchasing.edit",
  // The delivery schedule: open order lines due, for whoever plans despatches.
  deliverySchedule: "despatch.view",
  pageDeliverySchedule: "despatch.view",
  deliveryScheduleByDay: "despatch.view",
  // The delivery board: the schedule as lanes; moving cards and notes plans deliveries.
  deliveryBoard: "despatch.view",
  moveDeliveryCard: "despatch.edit",
  orderDeliveryLane: "despatch.edit",
  setDeliveryCardTags: "despatch.edit",
  setDeliveryCardAppointment: "despatch.edit",
  listDeliveryTags: "despatch.view",
  saveDeliveryTag: "despatch.edit",
  deleteDeliveryTag: "despatch.edit",
  saveDeliveryNote: "despatch.edit",
  moveDeliveryNote: "despatch.edit",
  deleteDeliveryNote: "despatch.edit",
  saveQuickStop: "despatch.edit",
  addPoPickup: "despatch.edit",
  moveBoardStop: "despatch.edit",
  deleteBoardStop: "despatch.edit",
  setBoardStopDone: "despatch.edit",
  saveCourierTrip: "despatch.edit",
  deleteCourierTrip: "despatch.edit",
  // Driver mode: a driver (`deliveries.drive`) reaches their own trips, despatch staff
  // (`despatch.edit`) any driver's. The handlers check which, so the gate here is signed in.
  getDriverDay: "signedIn",
  recordDelivery: "signedIn",
  recordNotDelivered: "signedIn",
  moveRestOfTrip: "despatch.edit",
  changeDelivery: "signedIn",
  // What a carrier delivered or a customer picked up, entered by the office.
  recordDeliveryWithoutTrip: "despatch.edit",
  setReadyForPickup: "despatch.edit",
  // Whoever deals with a delivery that went wrong: despatch, the order desk or accounts.
  resolveDeliveryProblem: ["despatch.edit", "orders.edit", "invoices.issue"],
  markStopCalled: "signedIn",
  confirmCollection: "signedIn",
  markQuickStopDone: "signedIn",
  // A signed proof of delivery: the drivers' paperwork, filed by despatch staff.
  uploadProofOfDelivery: "despatch.edit",
  setProofOnFile: "despatch.edit",
  setProofForCustomer: "despatch.edit",
  emailProofOfDelivery: "despatch.edit",
  // Documents staff email (docs/email.md). The handlers also need the sender to see what the
  // document prints (EMAILED_DOCUMENT_SIGHT) and the reader to open the record
  // (EMAILED_DOCUMENT_PERMISSIONS). The order desk tells customers a pickup is ready too.
  getDocumentEmailing: "signedIn",
  emailInvoices: "invoicing.edit",
  emailOrderAcknowledgements: "orders.edit",
  emailPurchaseOrders: "purchasing.edit",
  emailPickupReady: ["despatch.edit", "orders.edit"],
  emailSupplierRequest: ["purchasing.edit", "estimating.edit"],
  // Whoever quotes the customer tells them, as with a quote.
  emailPriceIncreaseLetter: ["prices.edit", "estimating.edit"],
  getProofOfDelivery: "despatch.view",
  getPastReceipt: "despatch.view",
  listDespatchHistory: "despatch.view",
  onTimeDeliveries: "despatch.view",
  pageDespatchHistory: "despatch.view",
  despatchTimingCounts: "despatch.view",
  // Delivery requirements (SOPe017): despatch staff and Production move due dates and note
  // orders. The handler asks whoever doesn't keep orders (`orders.edit`) to say why.
  rescheduleDeliveries: "despatch.edit",
  listOrderNotes: "despatch.view",
  addOrderNote: "despatch.edit",

  // Invoicing
  listInvoices: "invoicing.view",
  pageInvoices: "invoicing.view",
  // Money in both is zero or blank for staff without `prices.view`.
  invoiceSummary: "invoicing.view",
  invoiceRegister: "invoicing.view",
  getInvoice: "invoicing.view",
  manualInvoiceLineDefaults: "invoicing.edit",
  invoiceableOrders: "invoicing.edit",
  createManualInvoice: "invoicing.edit",
  updatePendingInvoice: "invoicing.edit",
  setInvoicePriceHold: "invoicing.edit",
  createDeposit: "invoicing.edit",
  moveDeposit: "invoicing.edit",
  orderDeposits: "invoicing.view",
  listBilledNotShipped: "invoicing.view",
  markInvoicesSent: "invoices.issue",
  setCreditReplacement: "invoices.credit",
  createCreditNote: "invoices.credit",
  createCreditOnAccount: "invoices.credit",
  issueInvoices: "invoices.issue",
  markInvoicesPosted: "invoices.issue",
  undoInvoicesPosted: "invoices.issue",
  markInvoicesExported: "invoices.issue",
  voidInvoice: "invoices.credit",

  // Finance routines (docs/finance.md)
  getAccountingCalendar: "invoicing.view",
  createAccountingYear: "periods.close",
  updateAccountingYear: "periods.close",
  createNextAccountingYear: "periods.close",
  closeAccountingPeriod: "periods.close",
  reopenAccountingPeriod: "periods.reopen",
  // The accounting feed: prices and costs are blanked as everywhere else.
  exportInvoiceLines: "invoicing.view",
  // Selling values through and through (the tax paid to suppliers also needs `costs.view`).
  getPostingTotals: "prices.view",
  listAccountingExports: "invoices.issue",
  getSalesTaxSummary: "prices.view",
  listIncomeAccountRules: "invoicing.view",
  setIncomeAccountRule: ["setup.edit", "invoicing.edit"],
  listItemAccounts: "invoicing.view",
  setItemAccounts: ["setup.edit", "invoicing.edit"],
  // What reps are paid: Accounts, Manager and Admin only. Not Sales, who see other margins, nor
  // the order desk, who issue invoices.
  salesByRep: "periods.close",
  getCommissionSettings: "setup.view",
  setCommissionSettings: "setup.edit",
  listVoidInvoices: "invoicing.view",
  amendIssuedInvoice: "invoices.amend",
  listInvoiceAmendments: "invoicing.view",
  // Who let which account on stop through is a credit-control matter.
  listCreditOverrides: "sales.view",
  pageCreditOverrides: "sales.view",
  createCreditOverride: "credit.override",
  cancelCreditOverride: "credit.override",

  // Quoting: setup, supplier price books, quotes, price increases.
  // The quote editor prices live in the browser from `getQuotingSetup` (rate tables and price
  // books, which are costs), so it stays at `estimating.view` for the settings every quote
  // screen reads (terms, approvers, validity), and its handler sends the rate tables and
  // books only to staff with `costs.view` or the workings (`seesQuoteWorkings` in Quote.ts:
  // `estimating.edit`, or costs and prices). Sales can therefore build and price quotes; the
  // editor hides costs without `costs.view` and margins without `margins.view`. Read-only and
  // shop-floor staff get neither rates nor a quote's inputs and results: they see a saved
  // quote's overview.
  // On quotes, selling prices need `prices.view`, costs `costs.view`, margins `margins.view` too.
  getQuotingSetup: "quotes.view",
  updateQuotingSettings: "setup.edit",
  // A public bank rate: purchasing fills a new US$ PO's exchange rate from it.
  latestFxRate: "signedIn",
  // The handler leaves out the buying rate without `costs.view`, the selling without `prices.view`.
  getExchangeRates: "signedIn",
  refreshFxRate: "rates.edit",
  // Applying the default pallet price to existing items is a setup change across every item
  // (managers and admins); the handler also asks for `prices.edit`, as `setSpecPalletPrice`
  // does for one item. The counts before it are prices.
  countItemPalletCharges: "prices.view",
  applyItemPalletCharge: "setup.edit",
  setQuotingRates: "rates.edit",
  listScheduledQuotingRates: "costs.view",
  cancelScheduledQuotingRates: "rates.edit",
  // And `prices.view`, which the handler checks: it shows selling prices beside costs.
  quotingRatesImpact: "costs.view",
  listPriceBooks: "costs.view",
  upsertPriceBook: "rates.edit",
  // Makes a grade, a supplier price and a price-book row: what each of those needs.
  addBoard: "rates.edit",
  listPriceBookHistory: "costs.view",
  listScheduledPriceBooks: "costs.view",
  cancelScheduledPriceBook: "rates.edit",
  // Margins: the handler asks for `prices.view` too.
  priceBookImpact: "costs.view",
  restorePriceBook: "rates.edit",
  listQuotes: "quotes.view",
  // Sorting by a price or the margin needs the permission to see it (its handler).
  pageQuotes: "quotes.view",
  listQuoteFilterOptions: "quotes.view",
  searchQuotesBySize: "quotes.view",
  pageQuotesBySize: "quotes.view",
  summarizeQuotes: "quotes.view",
  listMyQuoteFollowUps: "quotes.view",
  getQuote: "quotes.view",
  // Quote requests: whoever takes the call writes it down, sales or quoting.
  createQuoteRequest: ["estimating.edit", "sales.edit"],
  updateQuoteRequest: ["estimating.edit", "sales.edit"],
  pageQuoteRequests: "sales.view",
  getQuoteRequest: "sales.view",
  // Design requests: all the outside designer sees of RL One. The handler narrows their moves.
  createDesignRequest: "designs.edit",
  updateDesignRequest: "designs.edit",
  moveDesignRequest: ["designs.edit", "designs.draw"],
  pageDesignRequests: "designs.view",
  getDesignRequest: "designs.view",
  createQuote: "estimating.edit",
  saveQuote: "estimating.edit",
  previewQuoteTypeChange: "estimating.edit",
  changeQuoteType: "estimating.edit",
  rateQuote: "estimating.edit",
  duplicateQuote: "estimating.edit",
  deleteQuote: "estimating.edit",
  setQuoteStatus: "estimating.edit",
  sendQuote: "estimating.edit",
  emailQuote: "estimating.edit",
  requoteQuote: "estimating.edit",
  submitQuote: "estimating.edit",
  markQuoteAiReviewed: "estimating.edit",
  withdrawQuote: "estimating.edit",
  decideQuote: "quotes.approve",
  takeBackQuoteApproval: "quotes.approve",
  previewQuoteConversion: "estimating.edit",
  // Costs only to staff with `costs.view` or the workings.
  getKitPartCosts: "estimating.view",
  saveQuoteSet: "estimating.edit",
  deleteQuoteSet: "estimating.edit",
  convertQuote: "estimating.edit",
  getMissingRouteSteps: "estimating.view",
  addMissingRouteSteps: ["estimating.edit", "production.edit"],
  getItemRebuild: "estimating.view",
  startItemRebuild: "estimating.edit",
  previewItemRebuild: "estimating.edit",
  applyItemRebuild: "estimating.edit",
  listStockSheets: "estimating.view",
  listPriceIncreases: "prices.view",
  savePriceIncrease: "prices.edit",
  deletePriceIncrease: "prices.edit",
  priceIncreaseImpact: "prices.view",
  applyPriceIncrease: "prices.edit",
  undoPriceIncrease: "prices.edit",
  priceIncreaseLetters: "prices.view",
  listIncreaseOrderLines: "prices.view",
  raiseOrderLinePrices: "prices.edit",
  keepOrderLinePrices: "prices.edit",

  // Queues: whose turn it is. Each count is null for staff without the permission of the
  // action that clears it (`QUEUE_PERMISSIONS`), so anyone signed in may ask.
  workQueues: "signedIn",
  // The "To order" page's tab counts: each is null for a tab the user cannot open
  // (`TO_ORDER_TAB_PERMISSIONS`), so anyone signed in may ask.
  toOrderCounts: "signedIn",
  // PO numbers, suppliers and dates: no prices.
  listPurchaseOrdersNotSent: "purchasing.view",
  // The operations brief: each section is null for staff without its `view` permission
  // (`BRIEF_PERMISSIONS`). No money or contact details.
  operationsBrief: "signedIn",
  jobsAtRisk: "production.view",
  jobBoardStatus: "production.view",
  listJobsWithoutRoute: "production.view",
  // Quantities, dates and who supplies: no prices or supplier contacts.
  stockOnOrder: "production.view",
  listBoughtInLinesToOrder: "purchasing.view",
  // As `createPurchaseOrder`.
  raiseBoughtInPurchaseOrders: "purchasing.edit",

  // Bulk price changes and recosts (PriceChange.ts). Previews and history show costs;
  // recosting changes selling prices; supplier prices are purchasing master data.
  previewSpecRecost: "costs.view",
  applySpecRecost: "prices.edit",
  listSpecRecosts: "costs.view",
  getSpecRecost: "costs.view",
  previewSupplierPriceChange: "costs.view",
  applySupplierPriceChange: "rates.edit",
  cancelSupplierPriceChange: "rates.edit",
  listSupplierPriceChanges: "costs.view",
  listSupplierPriceHistory: "costs.view",
  // Deleting specs for good (PCKs004) is for managers and admins: nothing brings one back.
  // The check is the first step of deleting.
  previewSpecDeletion: "setup.edit",
  deleteSpecs: "setup.edit",
  listSpecDeletions: "estimating.view",

  // Users and roles
  listStaffMembers: "users.manage",
  // Names and work emails only, suggested in every field that asks for a colleague.
  listStaffDirectory: "signedIn",
  setStaffRoles: "users.manage",
  listExpectedStaff: "users.manage",
  setExpectedStaffRoles: "users.manage",
  setStaffDisabled: "users.manage",
  getStaffPreferences: "users.manage",
  setStaffPreferences: "users.manage",
  getMyPreferences: "signedIn",
  // Each person arranges their own dashboards; the panels still check their own permissions.
  setMyDashboard: "signedIn",
  // Compact view is each person's own choice.
  setCompactView: "signedIn",
  listAccessAudit: "users.manage",
} as const satisfies { readonly [Name in RpcName]: RpcPermission };

/**
 * The `signedIn` calls somebody from outside the company may make (`isOutsideOnly`): comments,
 * files and watching, whose handlers check the kind of record, and their own notifications and
 * settings. Every other one is for staff: our suppliers, staff list, rates and the like. A new
 * `signedIn` RPC is closed to them until it is listed here.
 */
export const OUTSIDE_RPCS = [
  "listAttachments",
  "listComments",
  "countComments",
  "addComment",
  "editComment",
  "deleteComment",
  "getRecordWatch",
  "setRecordWatch",
  "listWatchedRecords",
  "listNotifications",
  "markNotificationsRead",
  "getPushSetup",
  "subscribePush",
  "unsubscribePush",
  "sendTestPush",
  "getNotificationSettings",
  "setNotificationSettings",
  "getMyPreferences",
  "setCompactView",
] as const satisfies ReadonlyArray<RpcName>;

/** True when `permissions` allow calling `rpc`. */
export const canCall = (permissions: ReadonlyArray<Permission>, rpc: RpcName): boolean => {
  const needed: RpcPermission = RPC_PERMISSIONS[rpc];
  if (needed === "signedIn") {
    return (
      permissions.length > 0 &&
      (!isOutsideOnly(permissions) || (OUTSIDE_RPCS as ReadonlyArray<RpcName>).includes(rpc))
    );
  }
  return typeof needed === "string"
    ? permissions.includes(needed)
    : needed.some((p) => permissions.includes(p));
};

/** The permission to name when a call is refused: the first of several. */
export const permissionNeeded = (rpc: RpcName): string => {
  const needed: RpcPermission = RPC_PERMISSIONS[rpc];
  return typeof needed === "string" ? needed : needed[0];
};

/**
 * RPCs that write although anyone who may read their area may call them: a driver's
 * deliveries, a salesperson turning down a customer's request, a job sent for a board
 * decision (or taken back), a floor notice closed, comments on records, and
 * each user's own notifications, push subscriptions, settings for them and watched records,
 * their own dashboard and compact view, and files, whose handlers check the record's own edit
 * permission.
 *
 * A save left out of this list runs without the transaction, the user's name in the record of
 * changes and the notices to watchers that a save gets (`isSave`), and no error says so. A
 * domain test (`permissions.test.ts`) fails for one named like a save.
 */
const WRITES_ON_READ_PERMISSION = [
  "sendForBoardDecision",
  "cancelBoardDecision",
  "closeFloorNotice",
  "answerFloorProblem",
  "declineCustomerRequest",
  "recordDelivery",
  "recordNotDelivered",
  "changeDelivery",
  "markStopCalled",
  "confirmCollection",
  "markQuickStopDone",
  "updateAttachment",
  "copyAttachments",
  "deleteAttachment",
  "setMyDashboard",
  "setCompactView",
  "addComment",
  "editComment",
  "deleteComment",
  "askStaff",
  "closeStaffAsk",
  "markNotificationsRead",
  "subscribePush",
  "unsubscribePush",
  "sendTestPush",
  "setNotificationSettings",
  "setRecordWatch",
  "setPageEditing",
] as const;

/**
 * The RPCs that only read: those needing an area's `view` (or just being signed in), less the
 * few writes in `WRITES_ON_READ_PERMISSION`. A type, so code that must never write (the MCP
 * tools, docs/mcp.md) can't name anything else.
 */
export type ReadRpcName = Exclude<
  {
    [Name in RpcName]: (typeof RPC_PERMISSIONS)[Name] extends `${string}.view` | "signedIn"
      ? Name
      : never;
  }[RpcName],
  (typeof WRITES_ON_READ_PERMISSION)[number]
>;

/**
 * Whether a call may change records: anything needing more than an area's `view` (or just
 * being signed in), and the few writes in `WRITES_ON_READ_PERMISSION`. It goes by permission, so
 * it also counts the lookups in `READS_ON_WRITE_PERMISSION`: the MCP tools (docs/mcp.md) offer
 * none of them as a read. Whether a call saves anything is `isSave`.
 */
export const isWrite = (name: RpcName): boolean => {
  const permission: RpcPermission = RPC_PERMISSIONS[name];
  return (
    (WRITES_ON_READ_PERMISSION as ReadonlyArray<string>).includes(name) ||
    typeof permission !== "string" ||
    !(permission === "signedIn" || permission.endsWith(".view"))
  );
};

/**
 * Lookups that need more than their area's `view`, because only the forms of those who may
 * change it use them, but that save nothing themselves.
 *
 * Only list a call that saves nothing. The backend runs these without the transaction, the
 * user's name in the record of changes and the notices to watchers that a save gets
 * (`isSave`), so a save listed here would lose all three and no error would say so.
 * `apps/server/test/lookups-save-nothing.test.ts` calls every one, and fails until a new one is
 * added there.
 */
export const READS_ON_WRITE_PERMISSION = [
  "getBoardDecisionOptions",
  "getShippingCustomer",
  "getStaffPreferences",
  "invoiceableOrders",
  "listAccessAudit",
  "listAccountingExports",
  "listExpectedStaff",
  "listOrderItems",
  "listStaffAlerts",
  "listStaffMembers",
  "manualInvoiceLineDefaults",
  "previewCustomerMerge",
  "previewDespatchInvoice",
  "previewItemRebuild",
  "previewOrderLine",
  "previewOrderLineAmendment",
  "previewOrderLineItemChange",
  "previewQuoteConversion",
  "previewQuoteTypeChange",
  "previewSpecArchive",
  "previewSpecDeletion",
  "proposeDespatchFreight",
  "suggestItemPrefix",
] as const satisfies ReadonlyArray<RpcName>;

/**
 * Writes that change no record: a browser saying, over and over, that someone is still typing.
 * They need no transaction or name in the record of changes, and would swamp usage analytics.
 */
const SAVES_NOTHING_KEPT = ["setPageEditing"] as const satisfies ReadonlyArray<RpcName>;

/**
 * Whether a call saves something. The backend runs these in a transaction as the user, for the
 * record of changes (docs/change-history.md) and the notices to watchers, and counts them for
 * usage analytics (docs/analytics.md). `isWrite` is about what a call may do, so it counts the
 * lookups in `READS_ON_WRITE_PERMISSION` as well, and `SAVES_NOTHING_KEPT`.
 */
export const isSave = (name: RpcName): boolean =>
  isWrite(name) &&
  !(READS_ON_WRITE_PERMISSION as ReadonlyArray<string>).includes(name) &&
  !(SAVES_NOTHING_KEPT as ReadonlyArray<string>).includes(name);
