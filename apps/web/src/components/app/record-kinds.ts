import type { SearchHit, SearchKind } from "@rl-one/domain";
import type { UseNavigateResult } from "@tanstack/react-router";
import {
  BoxesIcon,
  CalculatorIcon,
  ClipboardListIcon,
  ContactIcon,
  DiamondIcon,
  FactoryIcon,
  FileCheckIcon,
  FlaskConicalIcon,
  ForkliftIcon,
  InboxIcon,
  type LucideIcon,
  MessageSquareQuoteIcon,
  MessageSquareWarningIcon,
  PackageCheckIcon,
  PackageOpenIcon,
  ReceiptTextIcon,
  RouteIcon,
  RulerIcon,
  ScissorsIcon,
  SendIcon,
  ShoppingCartIcon,
  TruckIcon,
  Undo2Icon,
  UsersIcon,
  WarehouseIcon,
} from "lucide-react";
import type { StatusKind } from "@/components/status-badge";

/** What a record is opened by. */
type RecordRef = Pick<SearchHit, "key" | "number" | "accountCode">;
type Navigate = UseNavigateResult<string>;

export interface RecordKind {
  /** The group's heading in the ⌘K menu. */
  readonly heading: string;
  /** Its screen's icon in `nav.ts`. */
  readonly icon: LucideIcon;
  /** Whose words and colours its status takes; left out when the word speaks for itself. */
  readonly statusKind?: StatusKind;
  readonly open: (navigate: Navigate, record: RecordRef) => Promise<void>;
}

const openCustomer = (navigate: Navigate, code: string) =>
  navigate({ to: "/customers/$code", params: { code } });
const openSupplier = (navigate: Navigate, code: string) =>
  navigate({ to: "/suppliers/$code", params: { code } });

/**
 * How the ⌘K menu shows and opens each kind of record `globalSearch` finds. A new
 * `SearchKind` doesn't compile until it has an entry.
 */
export const recordKinds: { readonly [Kind in SearchKind]: RecordKind } = {
  customer: {
    heading: "Customers",
    icon: UsersIcon,
    statusKind: "customer",
    open: (navigate, { key }) => openCustomer(navigate, key),
  },
  order: {
    heading: "Sales orders",
    icon: ShoppingCartIcon,
    statusKind: "order",
    open: (navigate, { key }) => navigate({ to: "/orders/$orderNo", params: { orderNo: key } }),
  },
  job: {
    heading: "Jobs",
    icon: FactoryIcon,
    statusKind: "job",
    open: (navigate, { key }) => navigate({ to: "/production/$woNo", params: { woNo: key } }),
  },
  quote: {
    heading: "Quotes",
    icon: CalculatorIcon,
    statusKind: "quote",
    open: (navigate, { key }) => navigate({ to: "/quotes/$quoteNo", params: { quoteNo: key } }),
  },
  spec: {
    heading: "Items",
    icon: RulerIcon,
    statusKind: "spec",
    open: (navigate, { key }) => navigate({ to: "/specs/$specNo", params: { specNo: key } }),
  },
  purchase_order: {
    heading: "Purchase orders",
    icon: PackageCheckIcon,
    open: (navigate, { key }) => navigate({ to: "/purchasing/$poNo", params: { poNo: key } }),
  },
  despatch: {
    heading: "BOLs",
    icon: SendIcon,
    statusKind: "despatch",
    open: (navigate, { key }) =>
      navigate({ to: "/despatches/$despatchNo", params: { despatchNo: key } }),
  },
  invoice: {
    heading: "Invoices",
    icon: ReceiptTextIcon,
    statusKind: "invoice",
    open: (navigate, { key }) =>
      navigate({ to: "/invoices/$invoiceNo", params: { invoiceNo: key } }),
  },
  supplier: {
    heading: "Suppliers",
    icon: BoxesIcon,
    open: (navigate, { key }) => openSupplier(navigate, key),
  },
  part: {
    heading: "Inventory parts",
    icon: WarehouseIcon,
    open: (navigate, { key }) => navigate({ to: "/stock/$partId", params: { partId: key } }),
  },
  // A pallet has no page: Finished stock lists it alone, with where it is.
  pallet: {
    heading: "Pallets",
    icon: ForkliftIcon,
    open: (navigate, { key }) =>
      navigate({ to: "/stock/pallets", search: { pallet: Number(key) } }),
  },
  // A contact has no page of its own: its account's page lists it.
  contact: {
    heading: "Contacts",
    icon: ContactIcon,
    open: (navigate, { accountCode }) =>
      accountCode === null ? navigate({ to: "/customers" }) : openCustomer(navigate, accountCode),
  },
  supplier_contact: {
    heading: "Supplier contacts",
    icon: ContactIcon,
    open: (navigate, { accountCode }) =>
      accountCode === null ? navigate({ to: "/suppliers" }) : openSupplier(navigate, accountCode),
  },
  goods_receipt: {
    heading: "Goods received",
    icon: PackageOpenIcon,
    open: (navigate, { key }) => navigate({ to: "/goods-in/$grnNo", params: { grnNo: key } }),
  },
  supplier_invoice: {
    heading: "Supplier invoices",
    icon: FileCheckIcon,
    open: (navigate, { key }) => navigate({ to: "/supplier-invoices/$id", params: { id: key } }),
  },
  // Tools have no page either: open the register searched for the number, retired ones too.
  die: {
    heading: "Dies",
    icon: ScissorsIcon,
    open: (navigate, { number }) =>
      navigate({ to: "/tooling/dies", search: { q: number, retired: true } }),
  },
  plate: {
    heading: "Printing plates",
    icon: DiamondIcon,
    open: (navigate, { number }) =>
      navigate({ to: "/tooling/plates", search: { q: number, retired: true } }),
  },
  // A delivery trip is opened on its day of the trips board, which looks the day up.
  trip: {
    heading: "Trips",
    icon: RouteIcon,
    statusKind: "trip",
    open: (navigate, { key }) => navigate({ to: "/trips", search: { trip: Number(key) } }),
  },
  collection_trip: {
    heading: "Collection trips",
    icon: TruckIcon,
    statusKind: "trip",
    open: (navigate, { key }) =>
      navigate({ to: "/trips/collections/$tripNo", params: { tripNo: key } }),
  },
  customer_return: {
    heading: "Customer returns",
    icon: Undo2Icon,
    open: (navigate, { key }) => navigate({ to: "/returns/$returnNo", params: { returnNo: key } }),
  },
  // A supplier return's own page is its returns note, which links to the receipt.
  supplier_return: {
    heading: "Supplier returns",
    icon: Undo2Icon,
    open: (navigate, { key }) =>
      navigate({ to: "/supplier-returns/$returnId/print", params: { returnId: key } }),
  },
  // A sample's number is its item's, whose page lists its samples.
  sample: {
    heading: "Samples",
    icon: FlaskConicalIcon,
    open: (navigate, { number }) => navigate({ to: "/specs/$specNo", params: { specNo: number } }),
  },
  customer_request: {
    heading: "Customer requests",
    icon: InboxIcon,
    statusKind: "customerRequest",
    open: (navigate, { key }) => navigate({ to: "/customer-requests/$id", params: { id: key } }),
  },
  quote_request: {
    heading: "Quote requests",
    icon: ClipboardListIcon,
    statusKind: "quoteRequest",
    open: (navigate, { key }) =>
      navigate({ to: "/quote-requests/$requestNo", params: { requestNo: key } }),
  },
  supplier_request: {
    heading: "Supplier quote requests",
    icon: MessageSquareQuoteIcon,
    open: (navigate, { key }) =>
      navigate({
        to: "/purchasing/supplier-requests/$requestNo",
        params: { requestNo: key },
      }),
  },
  complaint: {
    heading: "Complaints",
    icon: MessageSquareWarningIcon,
    statusKind: "complaint",
    open: (navigate, { key }) =>
      navigate({ to: "/complaints/$complaintNo", params: { complaintNo: key } }),
  },
};
