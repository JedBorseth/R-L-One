import type * as RpcGroup from "effect/rpc/RpcGroup";
import { isOutsideOnly, type Permission } from "./Permissions.ts";
import type { PortalRequestRpcs } from "./PortalRequest.ts";
import type { RlOneRpcs } from "./Rpcs.ts";
import type { OrderStatusRpcs } from "./StatusLink.ts";

/**
 * Every staff RPC. The customers' order-status and request groups are opened by a token, so they
 * need no permission.
 */
export type RpcName = Exclude<
  RpcGroup.Rpcs<typeof RlOneRpcs>["_tag"],
  RpcGroup.Rpcs<typeof OrderStatusRpcs>["_tag"] | RpcGroup.Rpcs<typeof PortalRequestRpcs>["_tag"]
>;

/**
 * A permission, or `signedIn` for lookups any active member of staff may read, because screens
 * across every area fill their pickers from them. Nobody from outside the company may
 * (`OUTSIDE_RPCS`).
 */
export type RpcPermission = Permission | "signedIn" | AnyOf;

/** Any one of these: for a write two areas share, whose handler narrows what each may change. */
type AnyOf = readonly [Permission, Permission, ...Array<Permission>];

/**
 * The `Authentication` middleware refuses a call whose user lacks its permission with `Forbidden`,
 * and the web app hides what a user can't call. A new RPC doesn't compile until it has an entry
 * here. Reading prices or costs needs only the area's `view`; handlers blank selling prices without
 * `prices.view`, costs without `costs.view` and margins without `margins.view`.
 */
export const RPC_PERMISSIONS = {
  // Reference
  listReferenceCodes: "signedIn",
  upsertReferenceCode: ["setup.edit", "invoicing.edit"],
  setReferenceCodeActive: ["setup.edit", "invoicing.edit"],
  referenceCodeUses: ["setup.edit", "invoicing.edit"],
  // Costs are blanked without `costs.view`.
  listOutsideProcessContracts: "signedIn",
  upsertOutsideProcessContract: "rates.edit",
  deleteOutsideProcessContract: "rates.edit",
  listNumberSequences: "setup.view",
  // Order entry and purchase orders propose due dates from them.
  getLeadTimes: "signedIn",
  setLeadTimes: "setup.edit",
  proposedDueDate: "signedIn",
  // What order entry and Convert start with.
  getOrderEntrySettings: "signedIn",
  setOrderEntrySettings: "setup.edit",
  // Delivery addresses show the code their goods will take.
  listProvinceTaxCodes: "signedIn",
  saveProvinceTaxCodes: "setup.edit",
  taxForShipTo: "sales.view",
  // They print on every document.
  getCompanySettings: "signedIn",
  // `users.manage` is the admin-only permission. Accounts (`company.tax`) keeps the tax
  // registration numbers alone: the handler refuses any other field.
  updateCompanySettings: ["users.manage", "company.tax"],
  // Only admins connect or disconnect the company's books (docs/quickbooks.md).
  getQuickBooksStatus: "setup.view",
  checkQuickBooksConnection: "setup.view",
  startQuickBooksConnection: "users.manage",
  disconnectQuickBooks: "users.manage",
  setNumberSequence: "setup.edit",

  // The handler refuses kinds the user can't open (HISTORY_KIND_PERMISSIONS) and withholds prices,
  // costs and contact details.
  listRecordHistory: "signedIn",
  // The same, for a Setup screen or a shared board (HISTORY_AREA_TABLES).
  listAreaHistory: "signedIn",

  // The handler leaves out (null) what the user may not see.
  countRecordTabs: "signedIn",

  // Names of staff only, and only of a page the caller names.
  listPageEditors: "signedIn",
  setPageEditing: "signedIn",

  // The handlers refuse kinds the user can't open (COMMENT_KIND_PERMISSIONS). Commenting changes no
  // record, so the area's view is enough.
  listComments: "signedIn",
  countComments: "signedIn",
  addComment: "signedIn",
  editComment: "signedIn",
  deleteComment: "signedIn",
  // The handlers need the record's own view (`STAFF_ASKS`), and only those asked, or who asked,
  // take a request off the list.
  askStaff: "signedIn",
  getStaffAsk: "signedIn",
  listStaffAsks: "signedIn",
  closeStaffAsk: "signedIn",
  // Each user reads and clears only their own.
  listNotifications: "signedIn",
  markNotificationsRead: "signedIn",
  getPushSetup: "signedIn",
  subscribePush: "signedIn",
  unsubscribePush: "signedIn",
  sendTestPush: "signedIn",
  getNotificationSettings: "signedIn",
  setNotificationSettings: "signedIn",
  // Only admins send them.
  listStaffAlerts: "users.manage",
  sendStaffAlert: "users.manage",
  // The handlers refuse kinds the user can't open.
  getRecordWatch: "signedIn",
  setRecordWatch: "signedIn",
  listWatchedRecords: "signedIn",
  // Leaves out the kinds the user can't open.
  listStars: "signedIn",

  // The ⌘K menu: the handler leaves out kinds the user can't open (SEARCH_KIND_PERMISSIONS).
  globalSearch: "signedIn",

  // The handlers refuse anyone without the record kind's permissions (ATTACHMENT_KIND_ACCESS).
  listAttachments: "signedIn",
  updateAttachment: "signedIn",
  copyAttachments: "signedIn",
  deleteAttachment: "signedIn",

  // The customer contact exports also need `contacts.view` (the handler refuses with `Forbidden`);
  // spec prices are blank without `prices.view`.
  exportSpecifications: "estimating.view",
  exportCustomerContacts: "sales.view",
  exportSupplierContacts: "purchasing.view",
  exportMarketingContacts: "sales.view",

  // Customers and CRM
  listCustomers: "sales.view",
  pageCustomers: "sales.view",
  customerListSummary: "sales.view",
  getCustomer: "sales.view",
  // The handlers also ask for `credit.edit` to set or change the credit status, prepaid orders,
  // credit limit or payment terms.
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
  // Counts and days, no prices.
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

  // Estimating setup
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
  // The inputs are a quote's workings (blanked by the handler for staff who may not see them, as
  // `getQuote`).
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
  // The kit's costing needs `costs.view` (blanked in the handler).
  getSpecKit: "estimating.view",
  setSpecComponents: "estimating.edit",
  setSpecCharges: "estimating.edit",
  setSpecStatus: "estimating.edit",
  // Checking an AI conversion is correcting the item against its file.
  markSpecAiReviewed: "estimating.edit",
  // What the rep thinks the item could be worth a year, not a price: Sales sets it (seeing it needs
  // `prices.view`; the handlers blank it).
  setSpecPotentialValue: ["sales.edit", "prices.edit"],
  setSpecCustoms: "estimating.edit",
  setSpecOrdering: "estimating.edit",
  moveSpec: "estimating.edit",
  // A new item number reaches every record that names the item, and paperwork already out carries
  // the old one: managers and admins only.
  renumberSpec: "setup.edit",
  // Whoever keeps the item moves its stock to a new version, as does whoever keeps stock.
  moveSpecVersionStock: ["estimating.edit", "stock.edit"],
  archiveSpec: "estimating.edit",
  setToolLocation: "tooling.edit",
  // Archiving every old item at once is for managers and admins. The preview only counts, but it is
  // the first step.
  previewSpecArchive: "setup.edit",
  archiveOldSpecs: "setup.edit",
  listSpecEvents: "estimating.view",
  listSpecSamples: "estimating.view",
  pageSpecSamples: "estimating.view",
  getSamplePackingSlip: "estimating.view",
  listSpecDocuments: "estimating.view",
  addSpecDocument: "estimating.edit",
  updateSpecDocument: "estimating.edit",
  removeSpecDocument: "estimating.edit",
  createSpecSample: "estimating.edit",
  updateSpecSample: "estimating.edit",
  replySpecSample: "estimating.edit",
  sendSpecSample: "estimating.edit",
  // Whoever asks for a sample raises its job: `production.edit` is for jobs with no request behind
  // them.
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
  // Money is zero without `prices.view`.
  orderBookSummary: "orders.view",
  // Job and order figures are left out without production.view / orders.view.
  dashboardSummary: "orders.view",
  // On-time shipping is null without `despatch.view`, quotes won and revenue without `prices.view`.
  morningNumbers: "production.view",
  // Counts, no prices.
  ordersByStage: "orders.view",
  // No prices.
  listFollowedLines: "orders.view",
  listOrderLines: "orders.view",
  pageOrderLines: "orders.view",
  getSalesOrder: "orders.view",
  // Re-pricing from file or typing a price is order entry, as when the line was entered. While a
  // new item's price awaits approval it needs `prices.edit`, checked in the handler.
  previewOrderLineAmendment: "orders.edit",
  amendOrderLine: "orders.edit",
  recordCustomerTold: ["orders.edit", "despatch.edit", "production.edit"],
  setLateOrderStep: ["orders.edit", "despatch.edit", "production.edit"],
  listCallOffs: "orders.view",
  setCallOffs: "orders.edit",
  // No prices, but they open an order to someone outside.
  listStatusLinks: "orders.view",
  createStatusLink: "orders.edit",
  revokeStatusLink: "orders.edit",
  replaceStatusLink: "orders.edit",
  // Accepting a request raises a quote or an order, so it needs what that does; declining needs the
  // same, by kind, checked in the handler.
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
  // Accounts take the money, so they release the order.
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
  // Values are blanked without `prices.view`.
  outstandingOrdersReport: "orders.view",
  ordersDueAnalysis: "orders.view",

  // Production
  listWorksOrders: "production.view",
  pageWorksOrders: "production.view",
  worksOrderCounts: "production.view",
  // The valuation prices hours at machine labour and overhead rates.
  productionReport: "production.view",
  productionEfficiency: "production.view",
  productionValuation: "costs.view",
  // What each job sold for is null without `prices.view`.
  jobProfit: "costs.view",
  redoCosts: "costs.view",
  // The downtime cost is null without `costs.view`.
  productionDowntime: "production.view",
  productionWaste: "production.view",
  productionOee: "production.view",
  // Their own permissions, so whoever keeps the register need not see jobs or planning.
  listTooling: "tooling.view",
  getTooling: "tooling.view",
  createTooling: "tooling.edit",
  updateTooling: "tooling.edit",
  retireTooling: "tooling.edit",
  // This changes the item's current version, as receiving a tooling PO line does.
  linkToolingSpec: "tooling.edit",
  // The die form and tooling PO lines pick from them.
  listDieTypes: "signedIn",
  saveDieType: "setup.edit",
  setDieTypeRetired: "setup.edit",
  reorderDieTypes: "setup.edit",
  getToolingSettings: "signedIn",
  setToolingSettings: "setup.edit",
  // Edit item checks the order sheet against them.
  getSheetSizeSetup: "signedIn",
  saveSupplierSheetLimit: "setup.edit",
  removeSupplierSheetLimit: "setup.edit",
  saveSheetSizeSettings: "setup.edit",
  // Charges are null without `costs.view`.
  listToolingNeeds: "purchasing.view",
  dismissToolingNeed: "purchasing.edit",
  restoreToolingNeed: "purchasing.edit",
  // Order, job and purchasing screens each warn about the tools they need; every role that sees
  // those screens holds the register's `production.view`.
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
  // Assembling books components out and kits into stock, like booking to stock.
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
  // Reconciling a job in the office issues, returns and books, so it is office production work.
  jobCheckFacts: "production.view",
  listJobCloseOuts: "production.view",
  closeOutJob: "production.edit",
  // A stopped timer is a booking. Putting one right is the office's.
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
  // Changing or removing someone else's note is the office's (the handler checks
  // `production.edit`).
  reorderFloorJobs: "production.book",
  itemRunNotes: "production.view",
  addItemRunNote: "production.book",
  updateItemRunNote: "production.book",
  deleteItemRunNote: "production.book",
  // Operators ask from the tablet; the forklift drivers (Shop floor, or Stores) take and deliver
  // (docs/sheet-requests.md).
  machineSheetRequests: "production.view",
  requestSheets: "production.book",
  cancelSheetRequest: "production.book",
  forkliftBoard: "production.view",
  takeSheetRequest: ["production.book", "stock.edit"],
  deliverSheetRequest: ["production.book", "stock.edit"],
  sheetRequestMachines: "production.view",
  setSheetRequestsOn: "machines.edit",
  // Anyone who sees jobs may answer a problem: a supervisor may hold only Shop floor
  // (docs/floor-problems.md).
  machineFloorProblems: "production.view",
  reportFloorProblem: "production.book",
  listFloorProblems: "production.view",
  answerFloorProblem: "production.view",
  floorProblemSettings: "setup.view",
  setFloorProblemsOn: "machines.edit",
  setFloorProblemRecipients: "machines.edit",

  // Purchasing and goods in. Jobs, orders and the plan show outwork; its purchase orders are
  // purchasing's.
  listOutwork: "production.view",
  raiseOutworkOrder: "purchasing.edit",
  raiseLineOrder: "purchasing.edit",
  recordOutworkSend: "purchasing.edit",
  listPurchaseOrders: "purchasing.view",
  pagePurchaseOrders: "purchasing.view",
  listPurchaseOrderLines: "purchasing.view",
  pagePurchaseOrderLines: "purchasing.view",
  // An expected value is a cost, so the handler also needs `costs.view`.
  setPurchaseOrderLineAcknowledged: "purchasing.edit",
  setPurchaseOrderLineExpectedValue: "purchasing.edit",
  // Values are blanked without `costs.view`.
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
  // Costs: handlers blank them without `costs.view`.
  listPurchasableParts: "purchasing.view",
  listSupplierPartPrices: "purchasing.view",
  upsertSupplierPartPrice: "purchasing.edit",
  deleteSupplierPartPrice: "purchasing.edit",
  // The stores and forklift drivers (Shop floor) see what is coming; only the office changes it.
  listExpectedDeliveries: "stock.view",
  listExpectedDeliveryChanges: "stock.view",
  setExpectedDeliveryEta: "purchasing.edit",
  setExpectedDeliveryDetails: "purchasing.edit",
  // Receiving is the dock's work as well as the buyer's, so it has its own permission. Goods the
  // supplier took straight to the customer add no stock: whoever keeps the PO may record them too.
  // The handler refuses `purchasing.edit` alone any other receipt.
  receiveGoods: ["goods.receive", "purchasing.edit"],
  receiveSupplierDelivery: "goods.receive",
  // Makes a sales order too: the handler also needs `orders.edit`.
  enterBackToBackOrder: "purchasing.edit",
  // Quantities, no costs.
  listPurchaseFollowUps: "purchasing.view",
  pagePurchaseFollowUps: "purchasing.view",
  clearPurchaseFollowUp: "purchasing.edit",
  // Taking a wrong size or grade for a job is the board decider's call as well as the buyer's.
  acceptReceivedBoard: ["purchasing.edit", "purchasing.decide"],
  listGoodsReceipts: "purchasing.view",
  pageGoodsReceipts: "purchasing.view",
  getGoodsReceipt: "purchasing.view",
  goodsReceiptTags: "purchasing.view",
  // The handler refuses `purchasing.edit` alone any other receipt, as for `receiveGoods`.
  cancelGoodsReceipt: ["goods.receive", "purchasing.edit"],
  // Values are blanked without `costs.view`.
  returnToSupplier: "goods.receive",
  cancelSupplierReturn: "goods.receive",
  listSupplierReturns: "purchasing.view",
  // Supplier invoice matching: every value is a cost, so the handlers also need `costs.view`.
  // Accounting marks an invoice posted once it is keyed, as for sales invoices.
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
  // Priced from the supplier's board price bands, a cost.
  listJobBoardProposals: "costs.view",
  // Names jobs and specs only, no prices.
  listJobsWithoutBoard: "purchasing.view",
  raiseJobBoardPurchaseOrders: "purchasing.edit",
  holdFreeBoardForJob: "purchasing.edit",
  // They carry what each part costs.
  listKitPartProposals: "costs.view",
  raiseKitPartPurchaseOrders: "purchasing.edit",
  // Board sourcing decisions (BoardDecision.ts). Sending and cancelling are the office's: the
  // handlers also need `orders.edit` or `purchasing.edit` (BOARD_DECISION_OFFICE). Prices are
  // blanked without `costs.view`.
  listBoardDecisions: "purchasing.view",
  sendForBoardDecision: "purchasing.view",
  getBoardDecisionOptions: "purchasing.decide",
  decideBoardSourcing: "purchasing.decide",
  returnBoardDecision: "purchasing.decide",
  // Costs are blanked without `costs.view`.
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
  // This moves the book like an adjustment.
  recordWarehouseUse: "stock.adjust",
  transferStock: "stock.edit",
  allocatePallet: "stock.edit",
  // Splitting a finished pallet moves no stock off the book, like a transfer.
  splitPallet: "stock.edit",
  // The forklift driver holds only Shop floor: moving a pallet changes no quantity or value.
  movePallet: ["production.book", "stock.edit"],
  movePallets: ["production.book", "stock.edit"],
  listLoadTags: "stock.view",
  listBoardLots: "stock.view",
  traceBoardPo: "stock.view",
  getTrimSettings: "signedIn",
  setTrimSettings: "setup.edit",
  // A job's leftovers go to trim when it is reconciled (production); stock board moved to trim is a
  // write-off, which the handler holds to `stock.adjust`.
  moveToTrim: ["stock.adjust", "production.book"],
  // Adds to the count, as an adjustment does.
  addTrimLot: "stock.adjust",
  moveTrimToRack: "stock.adjust",
  listTrimMoves: "stock.view",
  getJobTrim: "production.view",
  markRackTrim: "production.book",
  unmarkRackTrim: "production.book",
  // Taken in at goods in.
  jobCustomerSheets: "production.view",
  receiveCustomerSheets: "goods.receive",
  removeCustomerSheets: "goods.receive",
  listStockMovements: "stock.view",
  pageStockMovements: "stock.view",
  stockValuation: "costs.view",
  stockAdjustmentTotals: "costs.view",
  // Counting is stock work; posting moves the book like an adjustment.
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
  // The valuations are costs; the lists are quantities.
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
  // Editing the part sets the first two of these too.
  setStockBoardSettings: "stock.edit",
  // Grades and truck rules are setup; the stock, demand and the truck proposed are quantities;
  // raising the roll PO is purchasing.
  listRollGrades: "signedIn",
  upsertRollGrade: "rates.edit",
  deleteRollGrade: "rates.edit",
  listRollSupplierRules: "signedIn",
  setRollSupplierRule: "setup.edit",
  rollStock: "stock.view",
  rollJobDemand: "stock.view",
  rollStockToOrder: "stock.view",
  raiseRollStockOrder: "purchasing.edit",
  // Planned with the job: seen with production, changed by planners.
  jobRolls: "production.view",
  planJobRoll: "production.edit",
  removeJobRoll: "production.edit",
  setJobRollWaste: "production.edit",
  // Ink (docs/ink.md): changing an ink is editing a part; raising the ink PO is purchasing. Booking
  // ink used is an ordinary material issue (`issueMaterial`). Counting ink changes on hand, like
  // any stock adjustment.
  listInks: "stock.view",
  upsertInk: "stock.edit",
  // Which ink each colour of a plate prints with is part of the plate register.
  listPlateInks: "tooling.view",
  setPlateInks: "tooling.edit",
  jobInks: "production.view",
  inkToOrder: "stock.view",
  raiseInkOrder: "purchasing.edit",
  countInk: "stock.adjust",
  // Empty pallets (docs/empty-pallets.md): changing a size is editing a part; counts, reused
  // pallets and take-offs are stock adjustments; raising the pallet PO is purchasing.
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
  // The delivery terms, instructions and addresses a shipper needs, who may not open the customer;
  // the preview blanks its amounts without `prices.view`.
  getShippingCustomer: "despatch.edit",
  previewDespatchInvoice: "despatch.edit",
  cancelDespatch: "despatch.edit",
  listDespatches: "despatch.view",
  pageDespatches: "despatch.view",
  getDespatch: "despatch.view",
  setDespatchBlind: "despatch.edit",
  correctDespatch: "despatch.edit",
  setDespatchDelivery: "despatch.edit",
  // Despatch records what came back; crediting it is a credit note.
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
  // Whether collected pallets earn a credit is accounts' to say.
  pagePalletCollections: "invoicing.view",
  listPalletBalances: "invoicing.view",
  settlePalletCollection: "invoices.credit",
  // The office answers complaints with the orders. Linking changes nothing on the return, job or
  // credit note itself.
  createComplaint: "orders.edit",
  updateComplaint: "orders.edit",
  pageComplaints: "orders.view",
  getComplaint: "orders.view",
  linkComplaint: "orders.edit",
  unlinkComplaint: "orders.edit",
  // The shipper sees and changes the freight line before the invoice is issued; amounts are blanked
  // without `prices.view`.
  setDespatchFreight: "despatch.edit",
  proposeDespatchFreight: "despatch.edit",
  getFreightSettings: "setup.view",
  updateFreightSettings: "setup.edit",
  listDeliveryPostCodes: "setup.view",
  saveDeliveryPostCode: "setup.edit",
  deleteDeliveryPostCode: "setup.edit",
  // Quotes pick a zone from the card and orders are priced from it, so both are open to whoever
  // sees customers, with no amounts without `prices.view`. Changing it also needs `prices.view`.
  getFreightRateCard: "signedIn",
  saveFreightZone: "setup.edit",
  deleteFreightZone: "setup.edit",
  proposeFreight: "sales.view",
  // Every list shows item flags. An item's own flags are part of it.
  listItemFlags: "signedIn",
  saveItemFlag: "setup.edit",
  deleteItemFlag: "setup.edit",
  setItemTypeFlags: "setup.edit",
  getSpecFlags: "estimating.view",
  setSpecFlags: "estimating.edit",
  createDraftDespatch: "despatch.edit",
  listDraftDespatches: "despatch.view",
  pageDraftDespatches: "despatch.view",
  getDraftDespatch: "despatch.view",
  confirmDraftDespatch: "despatch.edit",
  cancelDraftDespatch: "despatch.edit",
  markDraftDespatchPrinted: "despatch.edit",
  // Trip screens read the lists, so despatch staff can too.
  listDrivers: "signedIn",
  saveDriver: "setup.edit",
  setDriverActive: "setup.edit",
  listTrucks: "signedIn",
  saveTruck: "setup.edit",
  setTruckActive: "setup.edit",
  getTransportSettings: "signedIn",
  updateTransportSettings: "setup.edit",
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
  // The same staff plan collection trips. The collection status of a PO line is purchasing's.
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
  deliverySchedule: "despatch.view",
  pageDeliverySchedule: "despatch.view",
  deliveryScheduleByDay: "despatch.view",
  // Moving cards and notes plans deliveries.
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
  // A driver (`deliveries.drive`) reaches their own trips, despatch staff (`despatch.edit`) any
  // driver's. The handlers check which, so the gate here is signed in.
  getDriverDay: "signedIn",
  recordDelivery: "signedIn",
  recordNotDelivered: "signedIn",
  moveRestOfTrip: "despatch.edit",
  changeDelivery: "signedIn",
  // Entered by the office.
  recordDeliveryWithoutTrip: "despatch.edit",
  setReadyForPickup: "despatch.edit",
  // Whoever deals with a delivery that went wrong: despatch, the order desk or accounts.
  resolveDeliveryProblem: ["despatch.edit", "orders.edit", "invoices.issue"],
  markStopCalled: "signedIn",
  confirmCollection: "signedIn",
  markQuickStopDone: "signedIn",
  // The drivers' paperwork, filed by despatch staff.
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
  // The handler asks whoever doesn't keep orders (`orders.edit`) to say why.
  rescheduleDeliveries: "despatch.edit",
  listOrderNotes: "despatch.view",
  addOrderNote: "despatch.edit",

  // Invoicing
  listInvoices: "invoicing.view",
  pageInvoices: "invoicing.view",
  // Money in both is zero or blank without `prices.view`.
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
  // What reps are paid: Accounts, Manager and Admin only. Not Sales, who see other margins, nor the
  // order desk, who issue invoices.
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

  // Quoting. The quote editor prices live in the browser from `getQuotingSetup`, so it is open for
  // the settings every quote screen reads, and its handler sends the rate tables and price books
  // (costs) only to staff with `costs.view` or the workings (`seesQuoteWorkings` in Quote.ts).
  // Sales can therefore build and price quotes. Read-only and shop-floor staff get neither rates
  // nor a quote's inputs and results: they see a saved quote's overview. On quotes, selling prices
  // need `prices.view`, costs `costs.view`, margins `margins.view` too.
  getQuotingSetup: "quotes.view",
  updateQuotingSettings: "setup.edit",
  // A public bank rate: purchasing fills a new US$ PO's exchange rate from it.
  latestFxRate: "signedIn",
  // The handler leaves out the buying rate without `costs.view`, the selling without `prices.view`.
  getExchangeRates: "signedIn",
  refreshFxRate: "rates.edit",
  // Applying the default pallet price to existing items changes every item (managers and admins);
  // the handler also asks for `prices.edit`. The counts before it are prices.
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
  // Whoever takes the call writes it down, sales or quoting.
  createQuoteRequest: ["estimating.edit", "sales.edit"],
  updateQuoteRequest: ["estimating.edit", "sales.edit"],
  pageQuoteRequests: "sales.view",
  getQuoteRequest: "sales.view",
  // All the outside designer sees of RL One. The handler narrows their moves.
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

  // Each count is null for staff without the permission of the action that clears it
  // (`QUEUE_PERMISSIONS`).
  workQueues: "signedIn",
  // Each count is null for a tab the user cannot open (`TO_ORDER_TAB_PERMISSIONS`).
  toOrderCounts: "signedIn",
  // No prices.
  listPurchaseOrdersNotSent: "purchasing.view",
  // Each section is null for staff without its `view` permission (`BRIEF_PERMISSIONS`). No money or
  // contact details.
  operationsBrief: "signedIn",
  jobsAtRisk: "production.view",
  jobBoardStatus: "production.view",
  listJobsWithoutRoute: "production.view",
  // No prices or supplier contacts.
  stockOnOrder: "production.view",
  listBoughtInLinesToOrder: "purchasing.view",
  // As `createPurchaseOrder`.
  raiseBoughtInPurchaseOrders: "purchasing.edit",

  // Bulk price changes and recosts (PriceChange.ts). Previews and history show costs; recosting
  // changes selling prices; supplier prices are purchasing master data.
  previewSpecRecost: "costs.view",
  applySpecRecost: "prices.edit",
  listSpecRecosts: "costs.view",
  getSpecRecost: "costs.view",
  previewSupplierPriceChange: "costs.view",
  applySupplierPriceChange: "rates.edit",
  cancelSupplierPriceChange: "rates.edit",
  listSupplierPriceChanges: "costs.view",
  listSupplierPriceHistory: "costs.view",
  // Deleting specs for good is for managers and admins: nothing brings one back. The check is the
  // first step of deleting.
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
  // The panels still check their own permissions.
  setMyDashboard: "signedIn",
  setCompactView: "signedIn",
  listAccessAudit: "users.manage",
} as const satisfies { readonly [Name in RpcName]: RpcPermission };

/**
 * The `signedIn` calls somebody from outside the company may make (`isOutsideOnly`): those whose
 * handlers check the kind of record, and their own notifications and settings. A new `signedIn` RPC
 * is closed to them until it is listed here.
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

/** To name when a call is refused: the first of several. */
export const permissionNeeded = (rpc: RpcName): string => {
  const needed: RpcPermission = RPC_PERMISSIONS[rpc];
  return typeof needed === "string" ? needed : needed[0];
};

/**
 * Writes that anyone who may read their area may call; the handlers check more where it matters. A
 * save left out of this list runs without the transaction, the user's name in the record of changes
 * and the notices to watchers that a save gets (`isSave`), and no error says so. A domain test
 * (`permissions.test.ts`) fails for one named like a save.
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
 * The RPCs that only read. A type, so code that must never write (the MCP tools, docs/mcp.md) can't
 * name anything else.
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
 * Whether a call may change records. It goes by permission, so it also counts the lookups in
 * `READS_ON_WRITE_PERMISSION`: the MCP tools offer none of them as a read. Whether a call saves
 * anything is `isSave`.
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
 * Lookups that need more than their area's `view`, because only the forms of those who may change
 * it use them, but save nothing. The backend runs these without the transaction, the user's name in
 * the record of changes and the notices to watchers, so a save listed here would lose all three and
 * no error would say so. `apps/server/test/lookups-save-nothing.test.ts` calls every one, and fails
 * until a new one is added there.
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
  "referenceCodeUses",
  "salesByRep",
  "suggestItemPrefix",
] as const satisfies ReadonlyArray<RpcName>;

/**
 * Writes that change no record: a browser saying, over and over, that someone is still typing. They
 * would swamp usage analytics.
 */
const SAVES_NOTHING_KEPT = ["setPageEditing"] as const satisfies ReadonlyArray<RpcName>;

/**
 * Whether a call saves something: the backend runs these in a transaction as the user, for the
 * record of changes (docs/change-history.md) and the notices to watchers, and counts them for usage
 * analytics (docs/analytics.md).
 */
export const isSave = (name: RpcName): boolean =>
  isWrite(name) &&
  !(READS_ON_WRITE_PERMISSION as ReadonlyArray<string>).includes(name) &&
  !(SAVES_NOTHING_KEPT as ReadonlyArray<string>).includes(name);
