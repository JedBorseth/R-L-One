import { AccessRpcs } from "./Access.ts";
import { AttachmentRpcs } from "./Attachment.ts";
import { BoardDecisionRpcs } from "./BoardDecision.ts";
import { BoardLotRpcs } from "./BoardLot.ts";
import { BoardSupplierRuleRpcs } from "./BoardSupplierRules.ts";
import { BriefRpcs } from "./Brief.ts";
import { CallOffRpcs } from "./CallOff.ts";
import { ChangeHistoryRpcs } from "./ChangeHistory.ts";
import { CloseOutRpcs } from "./CloseOut.ts";
import { CollectionTripRpcs } from "./CollectionTrip.ts";
import { CommentRpcs } from "./Comment.ts";
import { CompanyRpcs } from "./Company.ts";
import { ComplaintRpcs } from "./Complaint.ts";
import { CustomerRpcs } from "./Customer.ts";
import { CustomerReturnRpcs } from "./CustomerReturn.ts";
import { CustomerSheetRpcs } from "./CustomerSheets.ts";
import { DeliveryBoardRpcs } from "./DeliveryBoard.ts";
import { DeliveryScheduleRpcs } from "./DeliverySchedule.ts";
import { DesignRequestRpcs } from "./DesignRequest.ts";
import { DespatchRpcs } from "./Despatch.ts";
import { DocumentEmailRpcs } from "./DocumentEmail.ts";
import { DriverRpcs } from "./DriverMode.ts";
import { EmptyPalletRpcs } from "./EmptyPallet.ts";
import { EstimatingRpcs } from "./Estimating.ts";
import { ExpectedDeliveryRpcs } from "./ExpectedDelivery.ts";
import { FinanceRpcs } from "./Finance.ts";
import { FloorRpcs } from "./Floor.ts";
import { FloorProblemRpcs } from "./FloorProblem.ts";
import { FreightRpcs } from "./Freight.ts";
import { InkRpcs } from "./Ink.ts";
import { InvoiceRpcs } from "./Invoice.ts";
import { ItemFlagRpcs } from "./ItemFlag.ts";
import { ItemRebuildRpcs } from "./ItemRebuild.ts";
import { KitRpcs } from "./Kit.ts";
import { NotificationRpcs } from "./Notification.ts";
import { OrderEntryRpcs } from "./OrderEntry.ts";
import { OrderReportRpcs } from "./OrderReport.ts";
import { OutworkRpcs } from "./Outwork.ts";
import { PageEditingRpcs } from "./PageEditing.ts";
import { PalletBalanceRpcs } from "./PalletBalance.ts";
import { CustomerRequestRpcs, PortalRequestRpcs } from "./PortalRequest.ts";
import { PriceChangeRpcs, SpecDeletionRpcs } from "./PriceChange.ts";
import { ProductionRpcs } from "./Production.ts";
import { ProductionPlanRpcs } from "./ProductionPlan.ts";
import { ProductionReportRpcs } from "./ProductionReport.ts";
import { PurchaseInvoiceRpcs } from "./PurchaseInvoice.ts";
import { PurchasingRpcs } from "./Purchasing.ts";
import { QueueRpcs } from "./Queues.ts";
import { QuickBooksRpcs } from "./QuickBooks.ts";
import { QuoteRpcs } from "./Quote.ts";
import { QuoteRequestRpcs } from "./QuoteRequest.ts";
import { RecordTabsRpcs } from "./RecordTabs.ts";
import { ReferenceRpcs } from "./Reference.ts";
import { RollStockRpcs } from "./RollStock.ts";
import { SalesOrderRpcs } from "./SalesOrder.ts";
import { SearchRpcs } from "./Search.ts";
import { SheetRequestRpcs } from "./SheetRequest.ts";
import { SheetSizeRpcs } from "./SheetSize.ts";
import { SpecRpcs } from "./Spec.ts";
import { SpecCostingRpcs } from "./SpecCosting.ts";
import { SpecialExportRpcs } from "./SpecialExports.ts";
import { StaffAskRpcs } from "./StaffAsk.ts";
import { OrderStatusRpcs, StatusLinkRpcs } from "./StatusLink.ts";
import { StockRpcs } from "./Stock.ts";
import { StockBoardRpcs } from "./StockBoard.ts";
import { StockReportRpcs } from "./StockReport.ts";
import { StocktakeRpcs } from "./Stocktake.ts";
import { SummaryRpcs } from "./Summary.ts";
import { SupplierRpcs } from "./Supplier.ts";
import { SupplierRequestRpcs } from "./SupplierRequest.ts";
import { SupplierReturnRpcs } from "./SupplierReturn.ts";
import { ToolingRpcs } from "./Tooling.ts";
import { TransportSetupRpcs } from "./Transport.ts";
import { TripRpcs } from "./Trip.ts";
import { WatchRpcs } from "./Watch.ts";

/**
 * The RPC contract between the web app and the backend worker: every group merged into
 * one. Both sides import it; one Schema codec round-trips every value over the wire.
 * RPC names are unique across groups. docs/api-phase-1.md lists them. Staff groups apply
 * `.middleware(Authentication)`; only groups meant for customers leave it off
 * (`OrderStatusRpcs`, the order-status links, and `PortalRequestRpcs`, the requests sent
 * through them).
 * RPC_PERMISSIONS (RpcPermissions.ts) names the permission each staff RPC needs.
 */
export const RlOneRpcs = ReferenceRpcs.merge(
  ChangeHistoryRpcs,
  CommentRpcs,
  StaffAskRpcs,
  RecordTabsRpcs,
  PageEditingRpcs,
  NotificationRpcs,
  WatchRpcs,
  CustomerRpcs,
  SupplierRpcs,
  EstimatingRpcs,
  SpecRpcs,
  SalesOrderRpcs,
  OrderEntryRpcs,
  CallOffRpcs,
  ProductionRpcs,
  CloseOutRpcs,
  ProductionPlanRpcs,
  ProductionReportRpcs,
  PurchasingRpcs,
  SupplierReturnRpcs,
  PurchaseInvoiceRpcs,
  ExpectedDeliveryRpcs,
  StockRpcs,
  StockBoardRpcs,
  BoardLotRpcs,
  CustomerSheetRpcs,
  RollStockRpcs,
  InkRpcs,
  EmptyPalletRpcs,
  PalletBalanceRpcs,
  StocktakeRpcs,
  StockReportRpcs,
  DespatchRpcs,
  CustomerReturnRpcs,
  ComplaintRpcs,
  InvoiceRpcs,
  CompanyRpcs,
  QuoteRpcs,
  ItemRebuildRpcs,
  QuoteRequestRpcs,
  DesignRequestRpcs,
  ToolingRpcs,
  SummaryRpcs,
  StatusLinkRpcs,
  OrderStatusRpcs,
  PortalRequestRpcs,
  CustomerRequestRpcs,
  AccessRpcs,
  KitRpcs,
  OutworkRpcs,
  OrderReportRpcs,
  FloorRpcs,
  SheetRequestRpcs,
  FloorProblemRpcs,
  QueueRpcs,
  BriefRpcs,
  SearchRpcs,
  TransportSetupRpcs,
  TripRpcs,
  CollectionTripRpcs,
  DeliveryScheduleRpcs,
  DeliveryBoardRpcs,
  DriverRpcs,
  DocumentEmailRpcs,
  SpecCostingRpcs,
  SpecialExportRpcs,
  FreightRpcs,
  PriceChangeRpcs,
  SpecDeletionRpcs,
  FinanceRpcs,
  SupplierRequestRpcs,
  AttachmentRpcs,
  BoardDecisionRpcs,
  QuickBooksRpcs,
  ItemFlagRpcs,
  SheetSizeRpcs,
  BoardSupplierRuleRpcs,
);
