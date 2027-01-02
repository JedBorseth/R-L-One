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
import type { MenuEntry } from "./command-search";

/** A staff route the sidebar and command palette link to. */
export interface NavItem extends MenuEntry {
  readonly to: NonNullable<LinkProps["to"]>;
  readonly icon: LucideIcon;
  /** Needed to open the route and every path under it. Without it, any active member of staff can. */
  readonly requires?: Permission;
  /** Left out on staging, so nobody uses it there by mistake. */
  readonly hiddenOnStaging?: boolean;
  /** The folding sub-group the sidebar lists it under. Without one: a screen used every day. */
  readonly group?: NavGroup;
  /**
   * The page this screen is a tab of (`/to-order`), or opens from by a button: the sidebar lists
   * that page instead and shows it as the one open, unless the screen is pinned. Search still
   * finds the screen. The page must link to it, and open to everyone the screen opens to.
   */
  readonly tabOf?: NavItem["to"];
}

/** A folding sub-group of a sidebar section. Its label is unique there: it is remembered by it. */
export interface NavGroup {
  readonly label: string;
  /** Stands for the sub-group when the sidebar is shrunk to icons. */
  readonly icon: LucideIcon;
}

export interface NavSection {
  readonly label: string;
  readonly items: ReadonlyArray<NavItem>;
  /** Folded in the sidebar until someone opens it. */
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
export const navRows = (items: ReadonlyArray<NavItem>): ReadonlyArray<NavRow> =>
  [undefined, ...new Set(items.flatMap((item) => item.group ?? []))].flatMap(
    (group): ReadonlyArray<NavRow> => {
      const grouped = items.filter((item) => item.group === group);
      return group === undefined || grouped.length === 1
        ? grouped.map((item) => ({ _tag: "Item", item }))
        : [{ _tag: "Group", group, items: grouped }];
    },
  );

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
 * Every staff screen, grouped by area, for the sidebar, the breadcrumbs and the command palette.
 * apps/e2e/tests/navigation.spec.ts opens every entry: a new screen gets a line there too.
 */
/** `items`, each with the `shared` fields it doesn't set itself. */
const sharing = (
  shared: Pick<NavItem, "requires" | "group">,
  items: ReadonlyArray<NavItem>,
): ReadonlyArray<NavItem> => items.map((item) => ({ ...shared, ...item }));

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
      ...sharing({ requires: "sales.view" }, [
        {
          title: "Customers",
          to: "/customers",
          icon: UsersIcon,
          keywords: ["accounts", "prospects"],
        },
        {
          title: "CRM tasks",
          to: "/crm",
          icon: CalendarCheckIcon,
          keywords: ["follow up", "my crm"],
        },
        {
          title: "Quote requests",
          to: "/quote-requests",
          icon: ClipboardListIcon,
          keywords: ["rfq", "to quote", "quoting board", "trello", "enquiry", "inquiry"],
        },
      ]),
      {
        title: "Quotes",
        to: "/quotes",
        requires: "quotes.view",
        icon: CalculatorIcon,
        keywords: ["quoting", "estimating", "estimates", "costing", "approvals"],
      },
      ...sharing({ requires: "estimating.view" }, [
        {
          title: "Items",
          to: "/specs",
          icon: RulerIcon,
          keywords: ["specs", "designs", "quotes", "estimating"],
        },
        {
          title: "Items by size",
          to: "/specs/by-size",
          tabOf: "/specs",
          icon: ShapesIcon,
          keywords: ["dimensions"],
        },
        { title: "Samples", to: "/samples", icon: FlaskConicalIcon },
      ]),
      {
        title: "Design requests",
        to: "/design-requests",
        requires: "designs.view",
        icon: PenToolIcon,
        keywords: ["cad", "cad drawings", "trello", "designer", "drawing", "dieline"],
      },
      ...sharing({ group: pricing, requires: "prices.view" }, [
        {
          title: "Customer prices",
          to: "/prices",
          icon: TagsIcon,
          keywords: ["price bands"],
        },
        {
          title: "Price increases",
          to: "/price-increases",
          icon: TrendingUpIcon,
          keywords: ["selling prices", "global change", "supplier increase"],
        },
        {
          title: "Recost items",
          to: "/specs/recost",
          requires: "costs.view",
          icon: RefreshCwIcon,
          keywords: ["spec rate change", "recost specs", "exchange rate", "costing"],
        },
      ]),
      ...sharing({ requires: "orders.view" }, [
        {
          title: "Sales orders",
          to: "/orders",
          icon: ShoppingCartIcon,
          keywords: ["order book"],
          aliases: ["order", "so"],
        },
        {
          title: "Complaints",
          to: "/complaints",
          icon: MessageSquareWarningIcon,
          keywords: ["customer complaint", "quality", "redo", "remake", "credit"],
        },
        {
          title: "Order schedule",
          to: "/order-lines",
          icon: ListOrderedIcon,
          keywords: ["outstanding"],
          aliases: ["order lines"],
        },
      ]),
      {
        title: "Customer requests",
        to: "/customer-requests",
        requires: "sales.view",
        icon: InboxIcon,
        keywords: ["portal", "quote requests", "repeat orders"],
      },
    ],
  },
  {
    label: "Purchasing",
    items: sharing({ requires: "purchasing.view" }, [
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
        icon: BoxesIcon,
        keywords: ["vendors"],
      },
      {
        title: "Purchase orders",
        to: "/purchasing",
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
        icon: ScissorsIcon,
        keywords: ["tooling po", "steel dies", "print plates"],
      },
      {
        title: "Board decisions",
        group: boardOrders,
        to: "/board-decisions",
        icon: SplitIcon,
        keywords: ["stock sheets", "board sourcing", "approval", "decide board"],
      },
      {
        title: "PO order book",
        group: poTracking,
        to: "/po-lines",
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
      ...sharing({ group: poTracking }, [
        {
          title: "Collection schedule",
          to: "/collection-schedule",
          icon: CalendarDaysIcon,
          keywords: ["purchase delivery schedule", "due in", "collections", "pallets"],
        },
        {
          title: "PO chase list",
          to: "/purchasing/chase",
          tabOf: "/po-lines",
          icon: PhoneCallIcon,
          keywords: ["po progress", "overdue purchase orders", "late deliveries"],
        },
      ]),
      {
        title: "Print board orders",
        group: boardOrders,
        to: "/purchasing/board-orders",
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
        icon: MessageSquareQuoteIcon,
        keywords: ["rfq", "request for quotation", "supplier quotes"],
      },
      {
        title: "Delete board orders",
        group: boardOrders,
        to: "/purchasing/delete-board-orders",
        tabOf: "/purchasing/board-orders",
        icon: Trash2Icon,
        keywords: ["old board orders", "clear board orders", "cancel board orders"],
      },
    ]),
  },
  {
    label: "Inventory",
    items: sharing({ requires: "stock.view" }, [
      {
        title: "Inventory",
        to: "/stock",
        icon: WarehouseIcon,
        keywords: ["stock", "parts", "finished goods"],
        aliases: ["stock"],
      },
      {
        title: "Board inventory",
        to: "/stock/board",
        icon: LayersIcon,
        keywords: ["stock sheets", "sheet sizes", "minimum", "re-order", "stock board prices"],
        aliases: ["board stock"],
      },
      ...sharing({ group: stockHistory }, [
        {
          title: "Trim",
          to: "/stock/trim",
          icon: ScissorsIcon,
          keywords: [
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
          to: "/stock/board-trace",
          icon: SearchCheckIcon,
          keywords: ["recall", "load tag", "which jobs used", "lot"],
          aliases: ["board trace", "recall"],
        },
      ]),
      {
        title: "Roll stock",
        to: "/stock/rolls",
        icon: CylinderIcon,
        keywords: ["rolls", "chipboard", "masonite", "linear feet", "lineal feet", "tons"],
      },
      {
        title: "Roll stock to order",
        to: "/stock/rolls-to-order",
        tabOf: "/to-order",
        icon: CylinderIcon,
        keywords: ["roll po", "truckload", "full truck", "rolls to order"],
      },
      {
        title: "Ink",
        to: "/stock/ink",
        icon: DropletIcon,
        keywords: ["inks", "colours", "colors", "gcmi", "reflex blue", "customer ink"],
      },
      {
        title: "Ink to order",
        to: "/stock/ink-to-order",
        tabOf: "/to-order",
        icon: DropletIcon,
        keywords: ["ink po", "ink below minimum"],
      },
      {
        title: "Empty pallets",
        to: "/stock/empty-pallets",
        icon: PackageOpenIcon,
        keywords: [
          "pallet sizes",
          "pallet types",
          "40 x 48",
          "pallet count",
          "reused pallets",
          "broken pallets",
          "pallets to order",
        ],
      },
      {
        title: "Finished stock",
        to: "/stock/pallets",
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
        icon: MapPinnedIcon,
        keywords: ["located stock", "bins", "warehouse", "where is stock", "oldest pallet"],
        aliases: ["stock by location"],
      },
      {
        title: "Customer location inventory",
        to: "/stock/customer-locations",
        tabOf: "/stock/pallets",
        icon: MapPinnedIcon,
        keywords: ["customer site", "consignment", "transfer customer stock", "sales area"],
      },
      {
        title: "Inventory audit",
        group: stockHistory,
        to: "/stock/movements",
        icon: BookMarkedIcon,
        keywords: ["stock audit", "movements", "history"],
        aliases: ["stock audit"],
      },
      {
        title: "Valuation and minimums",
        to: "/stock/valuation",
        tabOf: "/stock",
        icon: FileSpreadsheetIcon,
        keywords: ["minimum stock"],
      },
      {
        title: "Stocktakes",
        to: "/stock/stocktakes",
        icon: ClipboardCheckIcon,
        keywords: ["stock take", "scanner", "cycle count"],
      },
    ]),
  },
  {
    label: "Production",
    items: sharing({ requires: "production.view" }, [
      {
        title: "Production",
        to: "/production",
        icon: FactoryIcon,
        keywords: ["works orders", "jobs", "machines"],
      },
      {
        title: "Planning",
        to: "/planning",
        icon: CalendarDaysIcon,
        keywords: ["schedule", "works order plan", "machine plan", "crew", "operators", "board"],
      },
      {
        title: "Daily tasks",
        to: "/planning/morning",
        icon: ClipboardCheckIcon,
        keywords: ["morning plan", "morning sheet", "who does what", "temps"],
      },
      {
        title: "Work-to lists",
        to: "/planning/work-to",
        icon: PrinterIcon,
        keywords: ["machine list", "run order", "print the day"],
      },
      {
        title: "Production plan",
        to: "/production/plan",
        tabOf: "/production",
        icon: ListOrderedIcon,
        keywords: ["production planning", "board availability", "material", "board due", "route"],
      },
      {
        title: "Shop floor",
        to: "/floor",
        icon: TabletIcon,
        keywords: ["tablet", "timer", "setup", "run", "downtime", "start", "stop", "scanner"],
      },
      {
        title: "Forklift",
        to: "/forklift",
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
        icon: TriangleAlertIcon,
        keywords: [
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
      ...sharing({ group: tooling, requires: "tooling.view" }, [
        {
          title: "Dies",
          to: "/tooling/dies",
          icon: ScissorsIcon,
          keywords: ["formes", "cutting dies", "tooling", "forme list"],
        },
        {
          title: "Printing plates",
          to: "/tooling/plates",
          icon: DiamondIcon,
          keywords: ["stereos", "tooling", "stereo list"],
        },
      ]),
    ]),
  },
  {
    label: "Delivery and invoicing",
    items: sharing({ requires: "despatch.view" }, [
      {
        // Also a tab of the Trips screens, but the section's first screen (Trello card 141).
        title: "Delivery schedule",
        to: "/trips/schedule",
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
        icon: TruckIcon,
        keywords: ["shipment", "delivery", "despatch"],
      },
      {
        title: "BOLs",
        to: "/despatches",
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
        ],
      },
      {
        title: "Customer returns",
        to: "/returns",
        icon: Undo2Icon,
        keywords: ["returned goods", "restock", "scrap", "rma", "credit"],
      },
      ...sharing({ group: shippingLists }, [
        {
          title: "Delivery requirements",
          to: "/despatch/requirements",
          icon: CalendarCheckIcon,
          keywords: ["reschedule", "order notes", "despatch due"],
        },
        {
          title: "Balance list",
          to: "/despatch/balance-list",
          icon: ListChecksIcon,
          keywords: ["outstanding", "owed", "pick list", "balance note"],
        },
      ]),
      ...sharing({ group: trucking }, [
        {
          title: "Trips",
          to: "/trips",
          icon: RouteIcon,
          keywords: ["delivery", "routes", "loads", "trucks", "drivers", "load planner"],
        },
        {
          title: "Collection trips",
          to: "/trips/collections",
          tabOf: "/trips",
          icon: TruckIcon,
          keywords: ["collections", "supplier pick up", "purchase", "pckm031"],
        },
        {
          title: "Driver mode",
          to: "/driver",
          requires: "deliveries.drive",
          icon: SmartphoneIcon,
          keywords: ["proof of delivery", "signature", "pod"],
        },
      ]),
      {
        title: "Invoices",
        to: "/invoices",
        requires: "invoicing.view",
        icon: ReceiptTextIcon,
        keywords: ["billing", "credit notes", "quickbooks"],
      },
    ]),
  },
  {
    label: "Finance",
    items: sharing({ requires: "invoicing.view" }, [
      {
        title: "Accounting periods",
        to: "/finance/calendar",
        icon: CalendarRangeIcon,
        keywords: ["period end", "accounting calendar", "fiscal year", "close period"],
      },
      {
        title: "Invoice export",
        to: "/finance/export",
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
        keywords: ["on stop", "credit check"],
      },
      {
        title: "Customer pallets",
        to: "/finance/pallets",
        icon: PackageOpenIcon,
        keywords: ["empty pallets", "collected", "pallet credit", "pallet balance"],
      },
    ]),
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
      ...sharing({ group: orderReports, requires: "orders.view" }, [
        {
          title: "Outstanding orders",
          to: "/reports/outstanding-orders",
          icon: ListTodoIcon,
          keywords: ["open orders", "to ship", "free stock", "routing", "pckp050"],
        },
        {
          title: "Outstanding by customer",
          to: "/reports/outstanding-orders-by-customer",
          icon: BookUserIcon,
          keywords: ["open orders", "customer totals", "sopp022"],
        },
        {
          title: "Orders due",
          to: "/reports/orders-due",
          icon: CalendarClockIcon,
          keywords: ["late jobs", "due this week", "orders due analysis", "by machine", "sope016"],
        },
        {
          title: "On-time shipping",
          to: "/reports/on-time-shipping",
          requires: "despatch.view",
          icon: CalendarCheckIcon,
          keywords: ["otif", "late deliveries", "promised", "delivery performance"],
        },
      ]),
      ...sharing({ group: purchaseReports, requires: "purchasing.view" }, [
        {
          title: "Outstanding purchase orders",
          to: "/reports/outstanding-purchase-orders",
          icon: FileClockIcon,
          keywords: ["open POs", "suppliers owe", "pckp025"],
        },
        {
          title: "Purchase orders by supplier",
          to: "/reports/purchase-orders-by-supplier",
          icon: StoreIcon,
          keywords: ["POs placed", "supplier totals", "pckp040"],
        },
        {
          title: "Unmatched receipts and supplier invoices",
          to: "/reports/unallocated-purchase-receipts",
          requires: "costs.view",
          icon: FileClockIcon,
          keywords: [
            "unallocated purchase receipts",
            "grni",
            "received not invoiced",
            "billed not received",
            "accrual",
            "pckp066",
          ],
        },
        {
          title: "Supplier price differences",
          to: "/reports/supplier-price-differences",
          requires: "costs.view",
          icon: ScaleIcon,
          keywords: ["invoice variance", "overcharged", "surcharge", "delivery charges"],
        },
        {
          title: "Landed costs",
          to: "/reports/landed-costs",
          requires: "costs.view",
          icon: ShipIcon,
          keywords: ["duty", "freight", "broker", "customs", "tariff", "import costs"],
        },
        {
          title: "Supplier returns",
          to: "/reports/supplier-returns",
          icon: Undo2Icon,
          keywords: ["returned to supplier", "pckp062"],
        },
      ]),
      ...sharing({ group: productionReports, requires: "production.view" }, [
        {
          title: "Production report",
          to: "/reports/production",
          icon: ClipboardListIcon,
          keywords: ["bookings", "operators", "hours", "csv", "pckp073"],
        },
        {
          title: "Production efficiency",
          to: "/reports/production-efficiency",
          icon: GaugeIcon,
          keywords: ["utilisation", "standard time", "machines", "wipp028"],
        },
        {
          title: "Downtime",
          to: "/reports/downtime",
          icon: TimerOffIcon,
          keywords: ["down hours", "stoppages", "reasons", "pareto"],
        },
        {
          title: "OEE by machine",
          to: "/reports/oee",
          icon: ActivityIcon,
          keywords: ["overall equipment effectiveness", "availability", "performance", "quality"],
        },
        {
          title: "Waste",
          to: "/reports/waste",
          icon: Trash2Icon,
          keywords: ["scrap", "waste reasons", "spoilage"],
        },
        {
          title: "Production valuation",
          to: "/reports/production-valuation",
          requires: "costs.view",
          icon: BanknoteIcon,
          keywords: ["labour value", "overhead", "pckp063"],
        },
        {
          title: "Gross profit by job",
          to: "/reports/job-profit",
          requires: "costs.view",
          icon: TrendingUpIcon,
          keywords: ["margin", "gp", "quoted against actual", "pckp035"],
        },
        {
          title: "Redo cost",
          to: "/reports/redo-cost",
          requires: "costs.view",
          icon: RotateCcwIcon,
          keywords: ["rework", "remake", "redos", "scrapped", "complaints", "material cost"],
        },
      ]),
      ...sharing({ group: stockReports, requires: "stock.view" }, [
        {
          title: "Material stock list",
          to: "/reports/material-stock",
          icon: PackageSearchIcon,
          keywords: ["board", "on order", "required", "pckp015"],
        },
        {
          title: "Material stock valuation",
          to: "/reports/material-stock-valuation",
          requires: "costs.view",
          icon: CoinsIcon,
          keywords: ["board value", "pckp017"],
        },
        {
          title: "Finished stock valuation",
          to: "/reports/finished-stock-valuation",
          requires: "costs.view",
          icon: BadgeDollarSignIcon,
          keywords: ["finished parts", "stock value", "pckp016"],
        },
        {
          title: "Minimum stock list",
          to: "/reports/minimum-stock",
          icon: TriangleAlertIcon,
          keywords: ["re-order", "reorder", "below minimum", "pckp042"],
        },
        {
          title: "Finished stock cover",
          to: "/reports/finished-stock-cover",
          icon: GaugeIcon,
          keywords: [
            "weeks of cover",
            "usage",
            "maximum",
            "re-order",
            "stock programme",
            "min max",
          ],
        },
        {
          title: "Customer stock status",
          to: "/reports/customer-stock-status",
          icon: UserRoundCheckIcon,
          keywords: ["held stock", "call-off", "pckp052"],
        },
        {
          title: "Customer stock retention",
          to: "/reports/customer-stock-retention",
          icon: HourglassIcon,
          keywords: ["aged stock", "old pallets", "pckp043"],
        },
      ]),
    ],
  },
  {
    label: "Setup",
    startsFolded: true,
    items: sharing({ requires: "setup.view" }, [
      ...sharing({ group: companySetup }, [
        {
          title: "Code tables",
          to: "/setup/codes",
          icon: CogIcon,
          keywords: ["reference codes"],
        },
        {
          title: "Company",
          to: "/setup/company",
          icon: Building2Icon,
          keywords: ["company details", "letterhead", "tax registration", "gst number"],
        },
        {
          title: "Tax by province",
          to: "/setup/tax-by-province",
          icon: PercentIcon,
          keywords: ["tax codes", "gst", "pst", "hst", "qst", "sales tax", "ship to", "states"],
        },
        {
          title: "Document numbers",
          to: "/setup/sequences",
          icon: HashIcon,
          keywords: ["lead times", "system parameters"],
        },
      ]),
      ...sharing({ group: boardSetup }, [
        { title: "Flutes", to: "/setup/flutes", icon: WavesIcon },
        { title: "Styles", to: "/setup/styles", icon: ShapesIcon },
        {
          title: "Item flags",
          to: "/setup/item-flags",
          icon: FlagIcon,
          keywords: ["colours", "colors", "labels", "item type", "tags"],
        },
        {
          title: "Board grades",
          to: "/setup/materials",
          icon: LayersIcon,
          keywords: ["materials"],
        },
        {
          title: "Roll grades",
          to: "/setup/roll-grades",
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
          to: "/setup/board-prices",
          requires: "costs.view",
          icon: ReceiptIcon,
          keywords: ["price books", "supplier prices", "msf"],
        },
        {
          title: "Supplier price changes",
          to: "/setup/supplier-prices",
          requires: "costs.view",
          icon: PercentIcon,
          keywords: ["global change", "purchase prices", "price history", "material prices"],
        },
        {
          title: "Supplier sheet limits",
          to: "/setup/sheet-limits",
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
      ]),
      ...sharing({ group: plantSetup }, [
        {
          title: "Quoting rates",
          to: "/setup/quoting-rates",
          icon: GaugeIcon,
          keywords: ["machine rates", "wages", "margins", "quoting settings", "estimating"],
        },
        { title: "Machines", to: "/setup/machines", icon: FactoryIcon },
        {
          title: "Die types",
          to: "/setup/die-types",
          icon: ScissorsIcon,
          keywords: ["dies", "flatbed", "rotary", "pioneer", "forme types", "tooling", "disposal"],
        },
      ]),
      ...sharing({ group: deliverySetup }, [
        {
          title: "Transport",
          to: "/setup/transport",
          icon: TruckIcon,
          keywords: ["trucks", "drivers", "vehicles", "delivery", "trips"],
        },
        {
          title: "Freight",
          to: "/setup/freight",
          icon: ReceiptIcon,
          keywords: ["delivery charge", "delivery costs", "post codes", "zip codes", "zones"],
        },
      ]),
      {
        title: "QuickBooks",
        group: companySetup,
        to: "/setup/quickbooks",
        icon: LandmarkIcon,
        keywords: ["accounting", "quickbooks online", "qbo", "intuit", "books"],
      },
      {
        title: "Production calendar",
        group: plantSetup,
        to: "/setup/calendar",
        icon: CalendarDaysIcon,
      },
      ...sharing({ group: companySetup, requires: "users.manage" }, [
        {
          title: "Users and roles",
          to: "/setup/users",
          icon: ShieldCheckIcon,
          keywords: ["access", "permissions", "admin", "security"],
        },
        {
          title: "Staff alerts",
          to: "/setup/alerts",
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
      ]),
    ]),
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

/** The nav item a pathname belongs to (longest matching prefix). */
export const navItemFor = (pathname: string): NavItem | undefined =>
  allNavItems
    .filter((item) =>
      item.to === "/"
        ? pathname === "/"
        : pathname === item.to || pathname.startsWith(`${item.to}/`),
    )
    .sort((a, b) => b.to.length - a.to.length)[0];
