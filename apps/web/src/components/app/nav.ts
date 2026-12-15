import type { LinkProps } from "@tanstack/react-router";
import {
  BadgeDollarSignIcon,
  BanknoteIcon,
  BookMarkedIcon,
  BoxesIcon,
  Building2Icon,
  CalculatorIcon,
  CalendarCheckIcon,
  CalendarDaysIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  CogIcon,
  CoinsIcon,
  DiamondIcon,
  FactoryIcon,
  FileSpreadsheetIcon,
  FlaskConicalIcon,
  GaugeIcon,
  HashIcon,
  HourglassIcon,
  LayersIcon,
  LayoutDashboardIcon,
  ListChecksIcon,
  ListOrderedIcon,
  type LucideIcon,
  PackageCheckIcon,
  PackageOpenIcon,
  PackageSearchIcon,
  ReceiptIcon,
  ReceiptTextIcon,
  RulerIcon,
  ScissorsIcon,
  SendIcon,
  ShapesIcon,
  ShoppingCartIcon,
  TagsIcon,
  TimerIcon,
  TrendingUpIcon,
  TriangleAlertIcon,
  TruckIcon,
  UserRoundCheckIcon,
  UsersIcon,
  WarehouseIcon,
  WavesIcon,
} from "lucide-react";

/** A staff route the sidebar and command palette link to. */
export interface NavItem {
  readonly title: string;
  readonly to: NonNullable<LinkProps["to"]>;
  readonly icon: LucideIcon;
  /** Extra words the command palette matches on. */
  readonly keywords?: ReadonlyArray<string>;
}

export interface NavSection {
  readonly label: string;
  readonly items: ReadonlyArray<NavItem>;
  /** Start folded in the sidebar (reference screens people rarely open). */
  readonly collapsible?: boolean;
}

/**
 * Every staff screen, grouped by area. The sidebar, the breadcrumbs and the
 * command palette all read this, and apps/e2e/tests/navigation.spec.ts opens every entry:
 * a new screen gets an entry here and a line there.
 */
export const navSections: ReadonlyArray<NavSection> = [
  {
    label: "Overview",
    items: [
      { title: "Dashboard", to: "/", icon: LayoutDashboardIcon, keywords: ["home"] },
      {
        title: "Progress vs OrderlineBOX",
        to: "/progress",
        icon: ListChecksIcon,
        keywords: ["parity", "orderlinebox"],
      },
    ],
  },
  {
    label: "Sales",
    items: [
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
        title: "Quotes",
        to: "/quotes",
        icon: CalculatorIcon,
        keywords: ["quoting", "estimates", "costing", "approvals"],
      },
      {
        title: "Specifications",
        to: "/specs",
        icon: RulerIcon,
        keywords: ["specs", "designs", "quotes"],
      },
      { title: "Specs by size", to: "/specs/by-size", icon: ShapesIcon, keywords: ["dimensions"] },
      { title: "Samples", to: "/samples", icon: FlaskConicalIcon },
      { title: "Customer prices", to: "/prices", icon: TagsIcon, keywords: ["price bands"] },
      {
        title: "Price increases",
        to: "/price-increases",
        icon: TrendingUpIcon,
        keywords: ["selling prices", "global change", "supplier increase"],
      },
      { title: "Sales orders", to: "/orders", icon: ShoppingCartIcon, keywords: ["order book"] },
      {
        title: "Order lines",
        to: "/order-lines",
        icon: ListOrderedIcon,
        keywords: ["outstanding"],
      },
    ],
  },
  {
    label: "Production",
    items: [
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
      { title: "Bookings", to: "/bookings", icon: TimerIcon, keywords: ["shopfloor"] },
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
        keywords: ["stereos", "plates", "tooling", "stereo list"],
      },
    ],
  },
  {
    label: "Purchasing",
    items: [
      { title: "Suppliers", to: "/suppliers", icon: BoxesIcon, keywords: ["vendors"] },
      {
        title: "Purchase orders",
        to: "/purchasing",
        icon: PackageCheckIcon,
        keywords: ["po", "board"],
      },
      {
        title: "Board to order",
        to: "/board-to-order",
        icon: LayersIcon,
        keywords: ["job board", "board orders", "proposals", "shortages", "msf"],
      },
      { title: "PO order book", to: "/po-lines", icon: ClipboardListIcon, keywords: ["po lines"] },
      {
        title: "Goods received",
        to: "/goods-in",
        icon: PackageOpenIcon,
        keywords: ["grn", "receipts"],
      },
    ],
  },
  {
    label: "Stock",
    items: [
      { title: "Stock", to: "/stock", icon: WarehouseIcon, keywords: ["inventory", "parts"] },
      { title: "Pallets", to: "/stock/pallets", icon: LayersIcon },
      {
        title: "Stock audit",
        to: "/stock/movements",
        icon: BookMarkedIcon,
        keywords: ["movements"],
      },
      {
        title: "Valuation and minimums",
        to: "/stock/valuation",
        icon: FileSpreadsheetIcon,
        keywords: ["minimum stock"],
      },
      {
        title: "Stocktakes",
        to: "/stock/stocktakes",
        icon: ClipboardCheckIcon,
        keywords: ["stock take", "count", "scanner", "cycle count"],
      },
    ],
  },
  {
    label: "Despatch and invoicing",
    items: [
      { title: "Despatch", to: "/despatch", icon: TruckIcon, keywords: ["delivery", "shipping"] },
      { title: "Despatch notes", to: "/despatches", icon: SendIcon, keywords: ["bill of lading"] },
      {
        title: "Invoices",
        to: "/invoices",
        icon: ReceiptTextIcon,
        keywords: ["billing", "credit notes", "sage"],
      },
    ],
  },
  {
    label: "Reports",
    items: [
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
        title: "Production valuation",
        to: "/reports/production-valuation",
        icon: BanknoteIcon,
        keywords: ["labour value", "overhead", "pckp063"],
      },
      {
        title: "Material stock list",
        to: "/reports/material-stock",
        icon: PackageSearchIcon,
        keywords: ["board", "stock board", "on order", "required", "pckp015"],
      },
      {
        title: "Material stock valuation",
        to: "/reports/material-stock-valuation",
        icon: CoinsIcon,
        keywords: ["stock value", "board value", "pckp017"],
      },
      {
        title: "Finished stock valuation",
        to: "/reports/finished-stock-valuation",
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
    ],
  },
  {
    label: "Setup",
    collapsible: true,
    items: [
      { title: "Code tables", to: "/setup/codes", icon: CogIcon, keywords: ["reference codes"] },
      {
        title: "Company",
        to: "/setup/company",
        icon: Building2Icon,
        keywords: ["company details", "letterhead", "tax registration", "gst number"],
      },
      { title: "Document numbers", to: "/setup/sequences", icon: HashIcon },
      { title: "Flutes", to: "/setup/flutes", icon: WavesIcon },
      { title: "Styles", to: "/setup/styles", icon: ShapesIcon },
      { title: "Board grades", to: "/setup/materials", icon: LayersIcon, keywords: ["materials"] },
      {
        title: "Board prices",
        to: "/setup/board-prices",
        icon: ReceiptIcon,
        keywords: ["price books", "supplier prices", "msf"],
      },
      {
        title: "Quoting rates",
        to: "/setup/quoting-rates",
        icon: GaugeIcon,
        keywords: ["machine rates", "wages", "margins", "quoting settings"],
      },
      { title: "Machines", to: "/setup/machines", icon: FactoryIcon },
      { title: "Production calendar", to: "/setup/calendar", icon: CalendarDaysIcon },
    ],
  },
];

export const allNavItems: ReadonlyArray<NavItem> = navSections.flatMap((s) => s.items);

/** The nav item a pathname belongs to (longest matching prefix). */
export const navItemFor = (pathname: string): NavItem | undefined =>
  allNavItems
    .filter((item) =>
      item.to === "/"
        ? pathname === "/"
        : pathname === item.to || pathname.startsWith(`${item.to}/`),
    )
    .sort((a, b) => b.to.length - a.to.length)[0];
