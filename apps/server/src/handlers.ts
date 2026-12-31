import * as Layer from "effect/Layer";
import { AuthenticationLive } from "./Authentication.ts";
import { AccessHandlers } from "./access/handlers.ts";
import { StaffAskHandlers } from "./asks/handlers.ts";
import { AttachmentHandlers } from "./attachments/handlers.ts";
import { BriefHandlers } from "./brief/handlers.ts";
import { CommentHandlers } from "./comments/handlers.ts";
import { CompanyHandlers } from "./company/handlers.ts";
import { ComplaintHandlers } from "./complaints/handlers.ts";
import { CustomerHandlers } from "./customers/handlers.ts";
import { DesignRequestHandlers } from "./design-requests/handlers.ts";
import { DespatchHandlers } from "./despatch/handlers.ts";
import { CustomerReturnHandlers } from "./despatch/returnHandlers.ts";
import { EstimatingHandlers } from "./estimating/handlers.ts";
import { FinanceHandlers } from "./finance/handlers.ts";
import { PalletBalanceHandlers } from "./finance/palletHandlers.ts";
import { FloorProblemHandlers } from "./floor/floorProblemHandlers.ts";
import { FloorHandlers } from "./floor/handlers.ts";
import { SheetRequestHandlers } from "./floor/sheetRequestHandlers.ts";
import { FreightHandlers } from "./freight/handlers.ts";
import { ChangeHistoryHandlers } from "./history/handlers.ts";
import { InvoiceHandlers } from "./invoicing/handlers.ts";
import { ItemFlagHandlers } from "./item-flags/handlers.ts";
import { KitHandlers } from "./kits/handlers.ts";
import { DocumentEmailHandlers } from "./mail/documentEmailHandlers.ts";
import { NotificationHandlers } from "./notifications/handlers.ts";
import { OutworkHandlers } from "./outwork/handlers.ts";
import { PageEditingHandlers } from "./page-editing/handlers.ts";
import { CustomerRequestHandlers, PortalRequestHandlers } from "./portal-requests/handlers.ts";
import { PriceChangeHandlers, SpecDeletionHandlers } from "./price-changes/handlers.ts";
import { CloseOutHandlers } from "./production/closeOutHandlers.ts";
import { ProductionHandlers } from "./production/handlers.ts";
import { ProductionPlanHandlers } from "./production/ProductionPlanRepo.ts";
import { ProductionReportHandlers } from "./production/reportHandlers.ts";
import { BoardSupplierRuleHandlers } from "./purchasing/BoardSupplierRules.ts";
import { BoardDecisionHandlers } from "./purchasing/boardDecisionHandlers.ts";
import { ExpectedDeliveryHandlers } from "./purchasing/expectedDeliveryHandlers.ts";
import { PurchasingHandlers } from "./purchasing/handlers.ts";
import { PurchaseInvoiceHandlers, SupplierReturnHandlers } from "./purchasing/invoiceHandlers.ts";
import { StockBoardHandlers } from "./purchasing/stockBoardHandlers.ts";
import { SupplierRequestHandlers } from "./purchasing/supplierRequestHandlers.ts";
import { QueueHandlers } from "./queues/handlers.ts";
import { QuickBooksHandlers } from "./quickbooks/handlers.ts";
import { QuoteRequestHandlers } from "./quote-requests/handlers.ts";
import { QuoteHandlers } from "./quoting/handlers.ts";
import { ItemRebuildHandlers } from "./quoting/item-rebuild-handlers.ts";
import { RecordTabsHandlers } from "./record-tabs/handlers.ts";
import { ReferenceHandlers } from "./reference/handlers.ts";
import { OrderReportHandlers } from "./reports/handlers.ts";
import { CallOffHandlers } from "./sales/call-off-handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "./sales/handlers.ts";
import { SearchHandlers } from "./search/handlers.ts";
import { SharedLive } from "./shared/index.ts";
import { SheetSizeHandlers } from "./sheet-sizes/handlers.ts";
import { SpecialExportHandlers } from "./special-exports/handlers.ts";
import { SpecCostingHandlers } from "./specs/costing-handlers.ts";
import { SpecHandlers } from "./specs/handlers.ts";
import { OrderStatusHandlers, StatusLinkHandlers } from "./status-links/handlers.ts";
import { BoardLotHandlers } from "./stock/boardLotHandlers.ts";
import { CustomerSheetHandlers } from "./stock/customerSheetHandlers.ts";
import { EmptyPalletHandlers } from "./stock/emptyPalletHandlers.ts";
import { StockHandlers, StockReportHandlers, StocktakeHandlers } from "./stock/handlers.ts";
import { InkHandlers } from "./stock/inkHandlers.ts";
import { RollStockHandlers } from "./stock/rollStockHandlers.ts";
import { SummaryHandlers } from "./summaries/handlers.ts";
import { SupplierHandlers } from "./suppliers/handlers.ts";
import { ToolingHandlers } from "./tooling/handlers.ts";
import { CollectionTripHandlers } from "./transport/collectionTripHandlers.ts";
import { DeliveryBoardHandlers } from "./transport/deliveryBoardHandlers.ts";
import { DriverHandlers } from "./transport/driverHandlers.ts";
import { ScheduleHandlers } from "./transport/scheduleHandlers.ts";
import { TransportSetupHandlers } from "./transport/setupHandlers.ts";
import { TripHandlers } from "./transport/tripHandlers.ts";
import { WatchHandlers } from "./watching/handlers.ts";

/**
 * Every RPC handler the backend serves, one layer per group of `RlOneRpcs`, plus the
 * middleware the contract declares. Requires a `SqlClient`.
 */
export const RpcHandlers = Layer.mergeAll(
  ChangeHistoryHandlers,
  CommentHandlers,
  StaffAskHandlers,
  RecordTabsHandlers,
  PageEditingHandlers,
  NotificationHandlers,
  WatchHandlers,
  ReferenceHandlers,
  CustomerHandlers,
  SupplierHandlers,
  EstimatingHandlers,
  SpecHandlers,
  SalesOrderHandlers,
  OrderEntryHandlers,
  CallOffHandlers,
  ProductionHandlers,
  CloseOutHandlers,
  ProductionPlanHandlers,
  ProductionReportHandlers,
  PurchasingHandlers,
  SupplierReturnHandlers,
  PurchaseInvoiceHandlers,
  ExpectedDeliveryHandlers,
  StockHandlers,
  StockBoardHandlers,
  BoardLotHandlers,
  CustomerSheetHandlers,
  RollStockHandlers,
  InkHandlers,
  EmptyPalletHandlers,
  PalletBalanceHandlers,
  StocktakeHandlers,
  StockReportHandlers,
  DespatchHandlers,
  CustomerReturnHandlers,
  ComplaintHandlers,
  InvoiceHandlers,
  CompanyHandlers,
  QuoteHandlers,
  ItemRebuildHandlers,
  QuoteRequestHandlers,
  DesignRequestHandlers,
  ToolingHandlers,
  SummaryHandlers,
  StatusLinkHandlers,
  OrderStatusHandlers,
  PortalRequestHandlers,
  CustomerRequestHandlers,
  AccessHandlers,
  KitHandlers,
  OutworkHandlers,
  OrderReportHandlers,
  FloorHandlers,
  SheetRequestHandlers,
  FloorProblemHandlers,
  QueueHandlers,
  BriefHandlers,
  SearchHandlers,
  TransportSetupHandlers,
  TripHandlers,
  CollectionTripHandlers,
  ScheduleHandlers,
  DeliveryBoardHandlers,
  DriverHandlers,
  DocumentEmailHandlers,
  SpecCostingHandlers,
  SpecialExportHandlers,
  FreightHandlers,
  PriceChangeHandlers,
  SpecDeletionHandlers,
  FinanceHandlers,
  SupplierRequestHandlers,
  AttachmentHandlers,
  BoardDecisionHandlers,
  QuickBooksHandlers,
  ItemFlagHandlers,
  SheetSizeHandlers,
  BoardSupplierRuleHandlers,
).pipe(Layer.provide(SharedLive), Layer.merge(AuthenticationLive));
