import type { Permission } from "@rl-one/domain";
import type { LinkProps } from "@tanstack/react-router";
import {
  ActivityIcon,
  BadgeDollarSignIcon,
  BanknoteIcon,
  BookMarkedIcon,
  BookUserIcon,
  BoxesIcon,
  Building2Icon,
  CalculatorIcon,
  CalendarCheckIcon,
  CalendarClockIcon,
  CalendarDaysIcon,
  CalendarRangeIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  CogIcon,
  CoinsIcon,
  CylinderIcon,
  DiamondIcon,
  DropletIcon,
  FactoryIcon,
  FileCheckIcon,
  FileClockIcon,
  FileSpreadsheetIcon,
  FlagIcon,
  FlaskConicalIcon,
  ForkliftIcon,
  GaugeIcon,
  HashIcon,
  HistoryIcon,
  HourglassIcon,
  InboxIcon,
  LandmarkIcon,
  LayersIcon,
  LayoutDashboardIcon,
  ListChecksIcon,
  ListOrderedIcon,
  ListTodoIcon,
  type LucideIcon,
  MapPinnedIcon,
  MegaphoneIcon,
  MessageSquareQuoteIcon,
  MessageSquareWarningIcon,
  PackageCheckIcon,
  PackageIcon,
  PackageOpenIcon,
  PackageSearchIcon,
  PenToolIcon,
  PercentIcon,
  PhoneCallIcon,
  PlugZapIcon,
  PrinterIcon,
  ReceiptIcon,
  ReceiptTextIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  RouteIcon,
  RulerIcon,
  ScaleIcon,
  ScissorsIcon,
  SearchCheckIcon,
  SendIcon,
  ShapesIcon,
  ShieldCheckIcon,
  ShipIcon,
  ShoppingBasketIcon,
  ShoppingCartIcon,
  SmartphoneIcon,
  SplitIcon,
  StoreIcon,
  TabletIcon,
  TagsIcon,
  TimerIcon,
  TimerOffIcon,
  Trash2Icon,
  TrendingUpIcon,
  TriangleAlertIcon,
  TruckIcon,
  Undo2Icon,
  UserRoundCheckIcon,
  UsersIcon,
  WarehouseIcon,
  WavesIcon,
} from "lucide-react";
import type { SessionUser } from "@/server/session";

/** A staff route the sidebar and command palette link to. */
export interface NavItem {
  readonly title: string;
  readonly to: NonNullable<LinkProps["to"]>;
  readonly icon: LucideIcon;
  /** Extra words the command palette matches on. */
  readonly keywords?: ReadonlyArray<string>;
  /**
   * Short names that mean this screen and no other ("po"): typed whole, the command palette
   * lists it as if its title had been typed, above longer titles that start the same way.
   */
  readonly aliases?: ReadonlyArray<string>;
  /**
   * What a user needs to see the entry and open its screens (the route and every path
   * under it). Without it, any active member of staff can.
   */
  readonly requires?: Permission;
  /** Only for the real RL One: left out on staging, so nobody uses it there by mistake. */
  readonly hiddenOnStaging?: boolean;
  /**
   * The folding sub-group of its section the sidebar lists it under. Without one it is listed
   * on its own, above the section's sub-groups: keep that for the screens used every day.
   */
  readonly group?: NavGroup;
  /**
   * The page this screen is a tab of (`/to-order`), or opens from by a button: the sidebar lists
   * that page instead and shows it as the one open, unless the screen is pinned. Search still
   * finds the screen. The page must link to it, and open to everyone the screen opens to.
   */
  readonly tabOf?: NavItem["to"];
}

/** A folding sub-group inside a sidebar section, such as Reports › Inventory reports. */
export interface NavGroup {
  readonly label: string;
  /** Stands for the sub-group when the sidebar is shrunk to icons. */
  readonly icon: LucideIcon;
}

export interface NavSection {
  readonly label: string;
  readonly items: ReadonlyArray<NavItem>;
  /** Folded in the sidebar until someone opens it (reference screens people rarely open). */
  readonly startsFolded?: boolean;
}

/** One line of a sidebar section: a screen, or a sub-group of screens that folds. */
export type NavRow =
  | { readonly _tag: "Item"; readonly item: NavItem }
  | { readonly _tag: "Group"; readonly group: NavGroup; readonly items: ReadonlyArray<NavItem> };

/**
 * The lines a section's `items` make in the sidebar: the screens without a sub-group first, in
 * order, then the sub-groups, in the order of their first screens. A sub-group holding one
 * screen (all a role opens, or all a folded section shows) is just that screen.
 */
export const navRows = (items: ReadonlyArray<NavItem>): ReadonlyArray<NavRow> => {
  const groups = new Map<string, { group: NavGroup; items: Array<NavItem> }>();
  for (const item of items) {
    if (item.group === undefined) continue;
    const found = groups.get(item.group.label);
    if (found) found.items.push(item);
    else groups.set(item.group.label, { group: item.group, items: [item] });
  }
  return [
    ...items.flatMap((item) => (item.group === undefined ? [{ _tag: "Item" as const, item }] : [])),
    ...[...groups.values()].map(({ group, items: grouped }) =>
      grouped.length === 1 && grouped[0] !== undefined
        ? { _tag: "Item" as const, item: grouped[0] }
        : { _tag: "Group" as const, group, items: grouped },
    ),
  ];
};

// The sidebar's sub-groups. Labels are unique within a section: a folded sub-group is
// remembered by its section and label.
const pricing: NavGroup = { label: "Pricing", icon: TagsIcon };
const tooling: NavGroup = { label: "Dies and plates", icon: ScissorsIcon };
const boardOrders: NavGroup = { label: "Board orders", icon: LayersIcon };
const poTracking: NavGroup = { label: "Tracking", icon: PhoneCallIcon };
const stockHistory: NavGroup = { label: "Trim, tracing and audit", icon: HistoryIcon };
const shippingLists: NavGroup = { label: "Shipping lists", icon: ListChecksIcon };
const trucking: NavGroup = { label: "Trucks and drivers", icon: RouteIcon };
const orderReports: NavGroup = { label: "Order reports", icon: ListTodoIcon };
const purchaseReports: NavGroup = { label: "Purchase reports", icon: FileClockIcon };
const productionReports: NavGroup = { label: "Production reports", icon: GaugeIcon };
const stockReports: NavGroup = { label: "Inventory reports", icon: PackageSearchIcon };
const companySetup: NavGroup = { label: "Company and access", icon: Building2Icon };
const boardSetup: NavGroup = { label: "Board and styles", icon: WavesIcon };
const plantSetup: NavGroup = { label: "Machines and rates", icon: FactoryIcon };
const deliverySetup: NavGroup = { label: "Delivery", icon: TruckIcon };

/**
 * Every staff screen, grouped by area. The sidebar, the breadcrumbs and the
 * command palette all read this, and apps/e2e/tests/navigation.spec.ts opens every entry:
 * a new screen gets an entry here and a line there. In a long section, screens used less
 * often go in a sub-group (`group`), which starts folded.
 */
export const navSections: ReadonlyArray<NavSection> = [
  {
    label: "Overview",
    items: [
      { title: "Dashboard", to: "/", icon: LayoutDashboardIcon, keywords: ["home"] },
      {
        title: "Connect Claude",
        to: "/connect-claude",
        icon: PlugZapIcon,
        keywords: ["mcp", "connector", "ai", "assistant", "claude code"],
        hiddenOnStaging: true,
      },
    ],
  },
  {
    label: "Sales",
    items: [
      {
        title: "Customers",
        to: "/customers",
        requires: "sales.view",
        icon: UsersIcon,
        keywords: ["accounts", "prospects"],
      },
      {
        title: "CRM tasks",
        to: "/crm",
        requires: "sales.view",
        icon: CalendarCheckIcon,
        keywords: ["follow up", "my crm"],
      },
      {
        title: "Quote requests",
        to: "/quote-requests",
        requires: "sales.view",
        icon: ClipboardListIcon,
        keywords: ["rfq", "to quote", "quoting board", "trello", "enquiry", "inquiry"],
      },
      {
        title: "Quotes",
        to: "/quotes",
        requires: "quotes.view",
        icon: CalculatorIcon,
        keywords: ["quoting", "estimating", "estimates", "costing", "approvals"],
      },
      {
        title: "Items",
        to: "/specs",
        requires: "estimating.view",
        icon: RulerIcon,
        keywords: ["specs", "designs", "quotes", "estimating"],
      },
      {
        title: "Items by size",
        to: "/specs/by-size",
        tabOf: "/specs",
        requires: "estimating.view",
        icon: ShapesIcon,
        keywords: ["dimensions"],
      },
      { title: "Samples", to: "/samples", requires: "estimating.view", icon: FlaskConicalIcon },
      {
        title: "Design requests",
        to: "/design-requests",
        requires: "designs.view",
        icon: PenToolIcon,
        keywords: ["cad", "cad drawings", "trello", "designer", "drawing", "dieline"],
      },
      {
        title: "Customer prices",
        group: pricing,
        to: "/prices",
        requires: "prices.view",
        icon: TagsIcon,
        keywords: ["price bands"],
      },
      {
        title: "Price increases",
        group: pricing,
        to: "/price-increases",
        requires: "prices.view",
        icon: TrendingUpIcon,
        keywords: ["selling prices", "global change", "supplier increase"],
      },
      {
        title: "Recost items",
        group: pricing,
        to: "/specs/recost",
        requires: "costs.view",
        icon: RefreshCwIcon,
        keywords: ["spec rate change", "recost specs", "exchange rate", "costing"],
      },
      {
        title: "Sales orders",
        to: "/orders",
        requires: "orders.view",
        icon: ShoppingCartIcon,
        keywords: ["order book"],
        aliases: ["order", "so"],
      },
      {
        title: "Complaints",
        to: "/complaints",
        requires: "orders.view",
        icon: MessageSquareWarningIcon,
        keywords: ["customer complaint", "quality", "redo", "remake", "credit"],
      },
      {
        title: "Order schedule",
        to: "/order-lines",
        requires: "orders.view",
        icon: ListOrderedIcon,
        keywords: ["outstanding"],
        aliases: ["order lines"],
      },
      {
        title: "Customer requests",
        to: "/customer-requests",
        requires: "sales.view",
        icon: InboxIcon,
        keywords: ["portal", "quote requests", "order requests", "repeat orders"],
      },
    ],
  },
  {
    label: "Purchasing",
    items: [
      {
        title: "To order",
        to: "/to-order",
        requires: "stock.view",
        icon: ShoppingBasketIcon,
        keywords: [
          "board to order",
          "stock sheets to order",
          "rolls to order",
          "ink to order",
          "tooling to order",
          "pos not sent",
          "purchase orders not sent",
        ],
      },
      {
        title: "Suppliers",
        to: "/suppliers",
        requires: "purchasing.view",
        icon: BoxesIcon,
        keywords: ["vendors"],
      },
      {
        title: "Purchase orders",
        to: "/purchasing",
        requires: "purchasing.view",
        icon: PackageCheckIcon,
        keywords: ["board"],
        aliases: ["po", "pos"],
      },
      {
        title: "Board to order",
        group: boardOrders,
        to: "/board-to-order",
        tabOf: "/to-order",
        requires: "costs.view",
        icon: LayersIcon,
        keywords: ["job board", "board orders", "proposals", "shortages", "msf"],
      },
      {
        title: "Tooling to order",
        to: "/tooling/to-order",
        tabOf: "/to-order",
        requires: "purchasing.view",
        icon: ScissorsIcon,
        keywords: ["dies to order", "plates to order", "tooling po", "steel dies", "print plates"],
      },
      {
        title: "Board decisions",
        group: boardOrders,
        to: "/board-decisions",
        requires: "purchasing.view",
        icon: SplitIcon,
        keywords: ["stock sheets", "board sourcing", "approval", "decide board"],
      },
      {
        title: "PO order book",
        group: poTracking,
        to: "/po-lines",
        requires: "purchasing.view",
        icon: ClipboardListIcon,
        keywords: ["po lines"],
      },
      {
        title: "Expected deliveries",
        to: "/expected-deliveries",
        // The forklift drivers (Shop floor) see what is coming; only the office changes ETAs.
        requires: "stock.view",
        icon: CalendarClockIcon,
        keywords: [
          "eta",
          "arrivals",
          "incoming",
          "due in",
          "deliveries calendar",
          "forklift",
          "sheets coming",
          "receiving",
        ],
      },
      {
        title: "Goods received",
        to: "/goods-in",
        requires: "purchasing.view",
        icon: PackageOpenIcon,
        keywords: ["grn", "receipts"],
      },
      {
        title: "Supplier invoices",
        to: "/supplier-invoices",
        requires: "costs.view",
        icon: FileCheckIcon,
        keywords: ["allocate po invoice", "invoice matching", "purchase invoices", "pckt017"],
      },
      {
        title: "Collection schedule",
        group: poTracking,
        to: "/collection-schedule",
        requires: "purchasing.view",
        icon: CalendarDaysIcon,
        keywords: ["purchase delivery schedule", "due in", "collections", "pallets"],
      },
      {
        title: "PO chase list",
        group: poTracking,
        to: "/purchasing/chase",
        tabOf: "/po-lines",
        requires: "purchasing.view",
        icon: PhoneCallIcon,
        keywords: ["po progress", "overdue purchase orders", "late deliveries", "chase"],
      },
      {
        title: "Print board orders",
        group: boardOrders,
        to: "/purchasing/board-orders",
        requires: "purchasing.view",
        icon: PrinterIcon,
        keywords: [
          "board orders batch",
          "board orders select",
          "print purchase orders",
          "stock board orders",
          "job board orders",
          "board pos not printed",
        ],
      },
      {
        title: "Supplier quote requests",
        to: "/purchasing/supplier-requests",
        requires: "purchasing.view",
        icon: MessageSquareQuoteIcon,
        keywords: ["supplier requests", "rfq", "request for quotation", "supplier quotes"],
      },
      {
        title: "Delete board orders",
        group: boardOrders,
        to: "/purchasing/delete-board-orders",
        tabOf: "/purchasing/board-orders",
        requires: "purchasing.view",
        icon: Trash2Icon,
        keywords: ["old board orders", "clear board orders", "cancel board orders"],
      },
    ],
  },
  {
    label: "Inventory",
    items: [
      {
        title: "Inventory",
        to: "/stock",
        requires: "stock.view",
        icon: WarehouseIcon,
        keywords: ["stock", "parts", "finished goods"],
        aliases: ["stock"],
      },
      {
        title: "Board inventory",
        to: "/stock/board",
        requires: "stock.view",
        icon: LayersIcon,
        keywords: [
          "board stock",
          "stock board",
          "stock sheets",
          "sheet sizes",
          "minimum",
          "re-order",
          "stock board prices",
        ],
        aliases: ["board stock"],
      },
      {
        title: "Trim",
        group: stockHistory,
        to: "/stock/trim",
        requires: "stock.view",
        icon: ScissorsIcon,
        keywords: [
          "trim",
          "offcuts",
          "leftover sheets",
          "move to trim",
          "trim rack",
          "pallet bases",
          "shrouding",
          "write off board",
        ],
      },
      {
        title: "Trace a board PO",
        group: stockHistory,
        to: "/stock/board-trace",
        requires: "stock.view",
        icon: SearchCheckIcon,
        keywords: ["recall", "board po", "load tag", "trace", "which jobs used", "lot"],
        aliases: ["board trace", "recall"],
      },
      {
        title: "Roll stock",
        to: "/stock/rolls",
        requires: "stock.view",
        icon: CylinderIcon,
        keywords: ["rolls", "chipboard", "masonite", "linear feet", "lineal feet", "tons"],
      },
      {
        title: "Roll stock to order",
        to: "/stock/rolls-to-order",
        tabOf: "/to-order",
        requires: "stock.view",
        icon: CylinderIcon,
        keywords: ["roll po", "truckload", "full truck", "rolls to order"],
      },
      {
        title: "Ink",
        to: "/stock/ink",
        requires: "stock.view",
        icon: DropletIcon,
        keywords: ["inks", "colours", "colors", "gcmi", "reflex blue", "customer ink"],
      },
      {
        title: "Ink to order",
        to: "/stock/ink-to-order",
        tabOf: "/to-order",
        requires: "stock.view",
        icon: DropletIcon,
        keywords: ["ink po", "ink below minimum", "order ink"],
      },
      {
        title: "Empty pallets",
        to: "/stock/empty-pallets",
        requires: "stock.view",
        icon: PackageOpenIcon,
        keywords: [
          "pallet sizes",
          "pallet types",
          "40 x 48",
          "pallet count",
          "reused pallets",
          "broken pallets",
          "pallets to order",
          "order pallets",
        ],
      },
      {
        title: "Finished stock",
        to: "/stock/pallets",
        requires: "stock.view",
        icon: PackageIcon,
        keywords: [
          "pallets",
          "finished goods",
          "boxes on hand",
          "pallet quantities",
          "split pallet",
        ],
      },
      {
        title: "Inventory by location",
        to: "/stock/locations",
        tabOf: "/stock/pallets",
        requires: "stock.view",
        icon: MapPinnedIcon,
        keywords: [
          "location stock",
          "located stock",
          "bins",
          "warehouse",
          "stock by bin",
          "stock by location",
          "where is stock",
          "oldest pallet",
        ],
        aliases: ["stock by location"],
      },
      {
        title: "Customer location inventory",
        to: "/stock/customer-locations",
        tabOf: "/stock/pallets",
        requires: "stock.view",
        icon: MapPinnedIcon,
        keywords: [
          "customer location stock",
          "customer site",
          "consignment",
          "transfer customer stock",
          "sales area",
        ],
      },
      {
        title: "Inventory audit",
        group: stockHistory,
        to: "/stock/movements",
        requires: "stock.view",
        icon: BookMarkedIcon,
        keywords: ["stock audit", "movements", "stock movements", "history"],
        aliases: ["stock audit"],
      },
      {
        title: "Valuation and minimums",
        to: "/stock/valuation",
        tabOf: "/stock",
        requires: "stock.view",
        icon: FileSpreadsheetIcon,
        keywords: ["minimum stock"],
      },
      {
        title: "Stocktakes",
        to: "/stock/stocktakes",
        requires: "stock.view",
        icon: ClipboardCheckIcon,
        keywords: ["stock take", "count", "scanner", "cycle count"],
      },
    ],
  },
  {
    label: "Production",
    items: [
      {
        title: "Production",
        to: "/production",
        requires: "production.view",
        icon: FactoryIcon,
        keywords: ["works orders", "jobs", "machines"],
      },
      {
        title: "Planning",
        to: "/planning",
        requires: "production.view",
        icon: CalendarDaysIcon,
        keywords: ["schedule", "works order plan", "machine plan", "crew", "operators", "board"],
      },
      {
        title: "Daily tasks",
        to: "/planning/morning",
        requires: "production.view",
        icon: ClipboardCheckIcon,
        keywords: ["morning plan", "morning sheet", "who does what", "daily plan", "temps"],
      },
      {
        title: "Work-to lists",
        to: "/planning/work-to",
        requires: "production.view",
        icon: PrinterIcon,
        keywords: ["work to", "machine list", "run order", "print the day"],
      },
      {
        title: "Production plan",
        to: "/production/plan",
        tabOf: "/production",
        requires: "production.view",
        icon: ListOrderedIcon,
        keywords: ["production planning", "board availability", "material", "board due", "route"],
      },
      {
        title: "Shop floor",
        to: "/floor",
        requires: "production.view",
        icon: TabletIcon,
        keywords: ["tablet", "timer", "setup", "run", "downtime", "start", "stop", "scanner"],
      },
      {
        title: "Forklift",
        to: "/forklift",
        requires: "production.view",
        icon: ForkliftIcon,
        keywords: [
          "sheet requests",
          "request sheets",
          "driver",
          "stage",
          "loads",
          "board to machine",
        ],
      },
      {
        title: "Shop floor problems",
        to: "/floor-problems",
        requires: "production.view",
        icon: TriangleAlertIcon,
        keywords: [
          "problem",
          "report a problem",
          "alert",
          "bad board",
          "breakdown",
          "maintenance",
          "quality",
          "photo",
        ],
      },
      {
        title: "Bookings",
        to: "/bookings",
        requires: "production.view",
        icon: TimerIcon,
        keywords: ["shopfloor"],
      },
      {
        title: "Batch bookings",
        to: "/bookings/batch",
        tabOf: "/bookings",
        requires: "production.book",
        icon: ListChecksIcon,
        keywords: ["book many", "multiple bookings"],
      },
      {
        title: "Dies",
        group: tooling,
        to: "/tooling/dies",
        requires: "tooling.view",
        icon: ScissorsIcon,
        keywords: ["formes", "cutting dies", "tooling", "forme list"],
      },
      {
        title: "Printing plates",
        group: tooling,
        to: "/tooling/plates",
        requires: "tooling.view",
        icon: DiamondIcon,
        keywords: ["stereos", "plates", "tooling", "stereo list"],
      },
    ],
  },
  {
    label: "Delivery and invoicing",
    items: [
      {
        // Also a tab of the Trips screens, but the section's first screen (Trello card 141).
        title: "Delivery schedule",
        to: "/trips/schedule",
        requires: "despatch.view",
        icon: CalendarRangeIcon,
        keywords: [
          "due",
          "deliveries",
          "delivery board",
          "zone",
          "by day",
          "trip planning",
          "pick list",
        ],
      },
      {
        title: "Shipping",
        to: "/despatch",
        requires: "despatch.view",
        icon: TruckIcon,
        keywords: ["ship", "shipment", "delivery", "despatch"],
      },
      {
        title: "BOLs",
        to: "/despatches",
        requires: "despatch.view",
        icon: SendIcon,
        keywords: [
          "bill of lading",
          "shipments",
          "shipping history",
          "shipped lines",
          "otif",
          "on time",
          "late deliveries",
          "despatch notes",
          "despatches",
          "despatch history",
        ],
      },
      {
        title: "Customer returns",
        to: "/returns",
        requires: "despatch.view",
        icon: Undo2Icon,
        keywords: ["returned goods", "restock", "scrap", "rma", "credit"],
      },
      {
        title: "Delivery requirements",
        group: shippingLists,
        to: "/despatch/requirements",
        requires: "despatch.view",
        icon: CalendarCheckIcon,
        keywords: ["due", "reschedule", "order notes", "despatch due"],
      },
      {
        title: "Balance list",
        group: shippingLists,
        to: "/despatch/balance-list",
        requires: "despatch.view",
        icon: ListChecksIcon,
        keywords: ["outstanding", "owed", "pick list", "balance note"],
      },
      {
        title: "Trips",
        group: trucking,
        to: "/trips",
        requires: "despatch.view",
        icon: RouteIcon,
        keywords: ["delivery", "routes", "loads", "trucks", "drivers", "load planner"],
      },
      {
        title: "Collection trips",
        group: trucking,
        to: "/trips/collections",
        tabOf: "/trips",
        requires: "despatch.view",
        icon: TruckIcon,
        keywords: ["collections", "supplier pick up", "collect", "purchase", "pckm031"],
      },
      {
        title: "Driver mode",
        group: trucking,
        to: "/driver",
        requires: "deliveries.drive",
        icon: SmartphoneIcon,
        keywords: ["driver", "proof of delivery", "signature", "pod"],
      },
      {
        title: "Invoices",
        to: "/invoices",
        requires: "invoicing.view",
        icon: ReceiptTextIcon,
        keywords: ["billing", "credit notes", "quickbooks"],
      },
    ],
  },
  {
    label: "Finance",
    items: [
      {
        title: "Accounting periods",
        to: "/finance/calendar",
        requires: "invoicing.view",
        icon: CalendarRangeIcon,
        keywords: ["period end", "accounting calendar", "fiscal year", "close period"],
      },
      {
        title: "Invoice export",
        to: "/finance/export",
        requires: "invoicing.view",
        icon: FileSpreadsheetIcon,
        keywords: ["csv", "invoice details", "quickbooks", "accounting feed"],
      },
      {
        title: "Sales tax",
        to: "/finance/sales-tax",
        requires: "prices.view",
        icon: PercentIcon,
        keywords: ["gst", "pst", "hst", "tax return", "filing", "remittance"],
      },
      {
        title: "Credit overrides",
        to: "/finance/credit-overrides",
        requires: "sales.view",
        icon: BanknoteIcon,
        keywords: ["on stop", "credit check", "override"],
      },
      {
        title: "Customer pallets",
        to: "/finance/pallets",
        requires: "invoicing.view",
        icon: PackageOpenIcon,
        keywords: ["empty pallets", "collected", "pallet credit", "pallet balance"],
      },
    ],
  },
  {
    label: "Reports",
    items: [
      {
        // Each export on the page shows only to those who can open its list.
        title: "Exports",
        to: "/reports/exports",
        icon: FileSpreadsheetIcon,
        keywords: [
          "csv",
          "excel",
          "contacts",
          "mailing list",
          "pcks011",
          "sops016",
          "pcks023",
          "pcks027",
        ],
      },
      {
        title: "Sales by rep",
        to: "/reports/sales-by-rep",
        requires: "periods.close",
        icon: TrendingUpIcon,
        keywords: ["commission", "salesperson", "credit notes", "pckp051"],
      },
      {
        title: "Outstanding orders",
        group: orderReports,
        to: "/reports/outstanding-orders",
        requires: "orders.view",
        icon: ListTodoIcon,
        keywords: ["open orders", "to ship", "free stock", "routing", "pckp050"],
      },
      {
        title: "Outstanding by customer",
        group: orderReports,
        to: "/reports/outstanding-orders-by-customer",
        requires: "orders.view",
        icon: BookUserIcon,
        keywords: ["open orders", "customer totals", "sopp022"],
      },
      {
        title: "Orders due",
        group: orderReports,
        to: "/reports/orders-due",
        requires: "orders.view",
        icon: CalendarClockIcon,
        keywords: ["late jobs", "due this week", "orders due analysis", "by machine", "sope016"],
      },
      {
        title: "On-time shipping",
        group: orderReports,
        to: "/reports/on-time-shipping",
        requires: "despatch.view",
        icon: CalendarCheckIcon,
        keywords: ["otif", "on time", "late deliveries", "promised", "delivery performance"],
      },
      {
        title: "Outstanding purchase orders",
        group: purchaseReports,
        to: "/reports/outstanding-purchase-orders",
        requires: "purchasing.view",
        icon: FileClockIcon,
        keywords: ["open POs", "suppliers owe", "pckp025"],
      },
      {
        title: "Purchase orders by supplier",
        group: purchaseReports,
        to: "/reports/purchase-orders-by-supplier",
        requires: "purchasing.view",
        icon: StoreIcon,
        keywords: ["POs placed", "supplier totals", "pckp040"],
      },
      {
        title: "Unmatched receipts and supplier invoices",
        group: purchaseReports,
        to: "/reports/unallocated-purchase-receipts",
        requires: "costs.view",
        icon: FileClockIcon,
        keywords: [
          "unallocated purchase receipts",
          "grni",
          "received not invoiced",
          "invoiced not received",
          "billed not received",
          "accrual",
          "pckp066",
        ],
      },
      {
        title: "Supplier price differences",
        group: purchaseReports,
        to: "/reports/supplier-price-differences",
        requires: "costs.view",
        icon: ScaleIcon,
        keywords: ["variance", "invoice variance", "overcharged", "surcharge", "delivery charges"],
      },
      {
        title: "Landed costs",
        group: purchaseReports,
        to: "/reports/landed-costs",
        requires: "costs.view",
        icon: ShipIcon,
        keywords: ["duty", "freight", "broker", "customs", "tariff", "import costs"],
      },
      {
        title: "Supplier returns",
        group: purchaseReports,
        to: "/reports/supplier-returns",
        requires: "purchasing.view",
        icon: Undo2Icon,
        keywords: ["returned to supplier", "pckp062"],
      },
      {
        title: "Production report",
        group: productionReports,
        to: "/reports/production",
        requires: "production.view",
        icon: ClipboardListIcon,
        keywords: ["bookings", "operators", "hours", "csv", "pckp073"],
      },
      {
        title: "Production efficiency",
        group: productionReports,
        to: "/reports/production-efficiency",
        requires: "production.view",
        icon: GaugeIcon,
        keywords: ["utilisation", "standard time", "machines", "wipp028"],
      },
      {
        title: "Downtime",
        group: productionReports,
        to: "/reports/downtime",
        requires: "production.view",
        icon: TimerOffIcon,
        keywords: ["down hours", "stoppages", "reasons", "pareto"],
      },
      {
        title: "OEE by machine",
        group: productionReports,
        to: "/reports/oee",
        requires: "production.view",
        icon: ActivityIcon,
        keywords: ["overall equipment effectiveness", "availability", "performance", "quality"],
      },
      {
        title: "Waste",
        group: productionReports,
        to: "/reports/waste",
        requires: "production.view",
        icon: Trash2Icon,
        keywords: ["scrap", "waste reasons", "spoilage"],
      },
      {
        title: "Production valuation",
        group: productionReports,
        to: "/reports/production-valuation",
        requires: "costs.view",
        icon: BanknoteIcon,
        keywords: ["labour value", "overhead", "pckp063"],
      },
      {
        title: "Gross profit by job",
        group: productionReports,
        to: "/reports/job-profit",
        requires: "costs.view",
        icon: TrendingUpIcon,
        keywords: ["margin", "gp", "job profit", "quoted against actual", "pckp035"],
      },
      {
        title: "Redo cost",
        group: productionReports,
        to: "/reports/redo-cost",
        requires: "costs.view",
        icon: RotateCcwIcon,
        keywords: ["rework", "remake", "redos", "scrapped", "complaints", "material cost"],
      },
      {
        title: "Material stock list",
        group: stockReports,
        to: "/reports/material-stock",
        requires: "stock.view",
        icon: PackageSearchIcon,
        keywords: ["board", "stock board", "on order", "required", "pckp015"],
      },
      {
        title: "Material stock valuation",
        group: stockReports,
        to: "/reports/material-stock-valuation",
        requires: "costs.view",
        icon: CoinsIcon,
        keywords: ["stock value", "board value", "pckp017"],
      },
      {
        title: "Finished stock valuation",
        group: stockReports,
        to: "/reports/finished-stock-valuation",
        requires: "costs.view",
        icon: BadgeDollarSignIcon,
        keywords: ["finished parts", "stock value", "pckp016"],
      },
      {
        title: "Minimum stock list",
        group: stockReports,
        to: "/reports/minimum-stock",
        requires: "stock.view",
        icon: TriangleAlertIcon,
        keywords: ["re-order", "reorder", "below minimum", "pckp042"],
      },
      {
        title: "Finished stock cover",
        group: stockReports,
        to: "/reports/finished-stock-cover",
        requires: "stock.view",
        icon: GaugeIcon,
        keywords: ["weeks of cover", "usage", "maximum", "re-order", "stock programme", "min max"],
      },
      {
        title: "Customer stock status",
        group: stockReports,
        to: "/reports/customer-stock-status",
        requires: "stock.view",
        icon: UserRoundCheckIcon,
        keywords: ["held stock", "call-off", "pckp052"],
      },
      {
        title: "Customer stock retention",
        group: stockReports,
        to: "/reports/customer-stock-retention",
        requires: "stock.view",
        icon: HourglassIcon,
        keywords: ["aged stock", "old pallets", "pckp043"],
      },
    ],
  },
  {
    label: "Setup",
    startsFolded: true,
    items: [
      {
        title: "Code tables",
        group: companySetup,
        to: "/setup/codes",
        requires: "setup.view",
        icon: CogIcon,
        keywords: ["reference codes"],
      },
      {
        title: "Company",
        group: companySetup,
        to: "/setup/company",
        requires: "setup.view",
        icon: Building2Icon,
        keywords: ["company details", "letterhead", "tax registration", "gst number"],
      },
      {
        title: "Tax by province",
        group: companySetup,
        to: "/setup/tax-by-province",
        requires: "setup.view",
        icon: PercentIcon,
        keywords: ["tax codes", "gst", "pst", "hst", "qst", "sales tax", "ship to", "states"],
      },
      {
        title: "Document numbers",
        group: companySetup,
        to: "/setup/sequences",
        requires: "setup.view",
        icon: HashIcon,
        keywords: ["lead times", "system parameters"],
      },
      {
        title: "Flutes",
        group: boardSetup,
        to: "/setup/flutes",
        requires: "setup.view",
        icon: WavesIcon,
      },
      {
        title: "Styles",
        group: boardSetup,
        to: "/setup/styles",
        requires: "setup.view",
        icon: ShapesIcon,
      },
      {
        title: "Item flags",
        group: boardSetup,
        to: "/setup/item-flags",
        requires: "setup.view",
        icon: FlagIcon,
        keywords: ["colours", "colors", "labels", "item type", "tags"],
      },
      {
        title: "Board grades",
        group: boardSetup,
        to: "/setup/materials",
        requires: "setup.view",
        icon: LayersIcon,
        keywords: ["materials"],
      },
      {
        title: "Roll grades",
        group: boardSetup,
        to: "/setup/roll-grades",
        requires: "setup.view",
        icon: CylinderIcon,
        keywords: [
          "basis weight",
          "caliper",
          "roll widths",
          "truck rules",
          "chipboard",
          "masonite",
        ],
      },
      {
        title: "Board prices",
        group: boardSetup,
        to: "/setup/board-prices",
        requires: "costs.view",
        icon: ReceiptIcon,
        keywords: ["price books", "supplier prices", "msf"],
      },
      {
        title: "Supplier price changes",
        group: boardSetup,
        to: "/setup/supplier-prices",
        requires: "costs.view",
        icon: PercentIcon,
        keywords: ["global change", "purchase prices", "price history", "material prices"],
      },
      {
        title: "Supplier sheet limits",
        group: boardSetup,
        to: "/setup/sheet-limits",
        requires: "setup.view",
        icon: RulerIcon,
        keywords: [
          "sheet sizes",
          "minimum sheet",
          "maximum sheet",
          "corrugator",
          "order sheet",
          "40 x 48",
          "die trim",
        ],
      },
      {
        title: "Quoting rates",
        group: plantSetup,
        to: "/setup/quoting-rates",
        requires: "setup.view",
        icon: GaugeIcon,
        keywords: ["machine rates", "wages", "margins", "quoting settings", "estimating"],
      },
      {
        title: "Machines",
        group: plantSetup,
        to: "/setup/machines",
        requires: "setup.view",
        icon: FactoryIcon,
      },
      {
        title: "Die types",
        group: plantSetup,
        to: "/setup/die-types",
        requires: "setup.view",
        icon: ScissorsIcon,
        keywords: ["dies", "flatbed", "rotary", "pioneer", "forme types", "tooling", "disposal"],
      },
      {
        title: "Transport",
        group: deliverySetup,
        to: "/setup/transport",
        requires: "setup.view",
        icon: TruckIcon,
        keywords: ["trucks", "drivers", "vehicles", "delivery", "trips"],
      },
      {
        title: "Freight",
        group: deliverySetup,
        to: "/setup/freight",
        requires: "setup.view",
        icon: ReceiptIcon,
        keywords: ["delivery charge", "delivery costs", "post codes", "zip codes", "zones"],
      },
      {
        title: "QuickBooks",
        group: companySetup,
        to: "/setup/quickbooks",
        requires: "setup.view",
        icon: LandmarkIcon,
        keywords: ["accounting", "quickbooks online", "qbo", "intuit", "books"],
      },
      {
        title: "Production calendar",
        group: plantSetup,
        to: "/setup/calendar",
        requires: "setup.view",
        icon: CalendarDaysIcon,
      },
      {
        title: "Users and roles",
        group: companySetup,
        to: "/setup/users",
        requires: "users.manage",
        icon: ShieldCheckIcon,
        keywords: ["access", "permissions", "admin", "security"],
      },
      {
        title: "Staff alerts",
        group: companySetup,
        to: "/setup/alerts",
        requires: "users.manage",
        icon: MegaphoneIcon,
        keywords: [
          "alerts to everyone",
          "announcement",
          "broadcast",
          "notify",
          "notification",
          "message",
          "system",
        ],
      },
    ],
  },
];

export const allNavItems: ReadonlyArray<NavItem> = navSections.flatMap((s) => s.items);

/** The sections and entries `user` can open on this deploy; empty sections drop out. */
export const visibleNavSections = ({
  permissions,
  staging = false,
}: Pick<SessionUser, "permissions"> &
  Partial<Pick<SessionUser, "staging">>): ReadonlyArray<NavSection> =>
  navSections
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (item) =>
          (item.requires === undefined || permissions.includes(item.requires)) &&
          !(staging && item.hiddenOnStaging),
      ),
    }))
    .filter((section) => section.items.length > 0);

const requiredAt = new Map<string, Permission | undefined>();

/**
 * Whether somebody holding `permissions` may open the screen at `pathname`, by the menu entry it is
 * under. `pathname` may be a route ("/customers/$code"). Every staff page asks this before it shows,
 * and a link asks it before it is one (`opens`, `lib/access.ts`).
 */
export const mayOpen = (permissions: ReadonlyArray<Permission>, pathname: string): boolean => {
  // Driver mode is for drivers, and for despatch staff covering for one.
  if (pathname === "/driver")
    return permissions.includes("deliveries.drive") || permissions.includes("despatch.edit");
  // Kept, as every link in a long list asks.
  if (!requiredAt.has(pathname)) requiredAt.set(pathname, navItemFor(pathname)?.requires);
  const required = requiredAt.get(pathname);
  return required === undefined || permissions.includes(required);
};

/** The nav item a pathname belongs to (longest matching prefix). */
export const navItemFor = (pathname: string): NavItem | undefined =>
  allNavItems
    .filter((item) =>
      item.to === "/"
        ? pathname === "/"
        : pathname === item.to || pathname.startsWith(`${item.to}/`),
    )
    .sort((a, b) => b.to.length - a.to.length)[0];
