import type { LinkProps } from "@tanstack/react-router";
import {
  BookMarked,
  BookOpen,
  Boxes,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ClipboardList,
  Cog,
  Factory,
  FileText,
  FlaskConical,
  Hash,
  Layers,
  Layers3,
  LayoutDashboard,
  ListChecks,
  ListOrdered,
  type LucideIcon,
  PackageCheck,
  PackageOpen,
  Receipt,
  Send,
  Shapes,
  ShoppingCart,
  Tags,
  Timer,
  Truck,
  Users,
  Waves,
} from "lucide-react";

export interface NavItem {
  title: string;
  to: NonNullable<LinkProps["to"]>;
  icon: LucideIcon;
  /** One line for the dashboard. */
  description: string;
}

export interface NavSection {
  title: string;
  items: ReadonlyArray<NavItem>;
}

/**
 * Every staff screen, grouped the way people find them: the sidebar and the dashboard both
 * render this. A new screen gets an entry here.
 */
export const navigation: ReadonlyArray<NavSection> = [
  {
    title: "Overview",
    items: [
      {
        title: "Dashboard",
        to: "/",
        icon: LayoutDashboard,
        description: "Today's work at a glance.",
      },
      {
        title: "Progress vs OrderlineBOX",
        to: "/progress",
        icon: ListChecks,
        description: "Every OrderlineBOX menu entry and where RL One is with it.",
      },
    ],
  },
  {
    title: "Sales",
    items: [
      {
        title: "Customers",
        to: "/customers",
        icon: Users,
        description: "Customer and prospect accounts, contacts, delivery addresses.",
      },
      {
        title: "CRM tasks",
        to: "/crm",
        icon: CalendarCheck,
        description: "Follow-ups by account and spec; My CRM.",
      },
      {
        title: "Specifications",
        to: "/specs",
        icon: FileText,
        description: "Quotes and product specs, by customer, status, or size.",
      },
      {
        title: "Samples",
        to: "/samples",
        icon: FlaskConical,
        description: "Sample requests and customer replies.",
      },
      {
        title: "Customer prices",
        to: "/prices",
        icon: Tags,
        description: "Price bands per customer part, with history.",
      },
      {
        title: "Sales orders",
        to: "/orders",
        icon: ShoppingCart,
        description: "Orders by customer, status and date.",
      },
      {
        title: "Order lines",
        to: "/order-lines",
        icon: ListOrdered,
        description: "Outstanding orders, orders by date, history by spec.",
      },
    ],
  },
  {
    title: "Production",
    items: [
      {
        title: "Works orders",
        to: "/jobs",
        icon: Factory,
        description: "Job status, outstanding job sheets, jobs by machine.",
      },
      {
        title: "Machine schedule",
        to: "/schedule",
        icon: CalendarRange,
        description: "Planned operations and load per machine and day.",
      },
      {
        title: "Bookings",
        to: "/bookings",
        icon: Timer,
        description: "Production booked by machine, job, and date.",
      },
    ],
  },
  {
    title: "Purchasing",
    items: [
      {
        title: "Suppliers",
        to: "/suppliers",
        icon: Truck,
        description: "Supplier accounts, contacts and addresses.",
      },
      {
        title: "Purchase orders",
        to: "/purchase-orders",
        icon: ClipboardList,
        description: "Board, sundry, stocked-product and back-to-back POs.",
      },
      {
        title: "PO order book",
        to: "/po-lines",
        icon: BookOpen,
        description: "Outstanding PO lines and the chase list.",
      },
      {
        title: "Goods received",
        to: "/goods-in",
        icon: PackageCheck,
        description: "GRNs against purchase orders.",
      },
    ],
  },
  {
    title: "Stock",
    items: [
      {
        title: "Parts and stock",
        to: "/stock",
        icon: Boxes,
        description: "Finished parts, board and other items with stock figures.",
      },
      {
        title: "Pallets",
        to: "/stock/pallets",
        icon: Layers,
        description: "Every pallet by part, job and location.",
      },
      {
        title: "Stock audit",
        to: "/stock/movements",
        icon: ListOrdered,
        description: "Every stock movement, newest first.",
      },
      {
        title: "Valuation and minimums",
        to: "/stock/valuation",
        icon: Layers3,
        description: "Stock value as at a date; parts below minimum.",
      },
    ],
  },
  {
    title: "Despatch and invoicing",
    items: [
      {
        title: "Delivery requirements",
        to: "/despatch",
        icon: PackageOpen,
        description: "Open order lines with stock ready to ship.",
      },
      {
        title: "Despatch notes",
        to: "/despatches",
        icon: Send,
        description: "Despatch history and bills of lading.",
      },
      {
        title: "Invoices and credits",
        to: "/invoices",
        icon: Receipt,
        description: "Invoices, credit notes, and what awaits printing or posting.",
      },
    ],
  },
  {
    title: "Setup",
    items: [
      {
        title: "Code tables",
        to: "/setup/codes",
        icon: BookMarked,
        description: "Reps, units, tax codes, delivery codes and the other code lists.",
      },
      {
        title: "Document numbers",
        to: "/setup/sequences",
        icon: Hash,
        description: "The next number of each document series.",
      },
      {
        title: "Flutes",
        to: "/setup/flutes",
        icon: Waves,
        description: "Flutes with glue flap, thickness and stack height.",
      },
      {
        title: "Styles",
        to: "/setup/styles",
        icon: Shapes,
        description: "Box styles and their standard routes.",
      },
      {
        title: "Board grades",
        to: "/setup/materials",
        icon: Layers3,
        description: "Board grades and supplier price bands.",
      },
      {
        title: "Machines",
        to: "/setup/machines",
        icon: Cog,
        description: "Machines with speeds, crews, rates and capabilities.",
      },
      {
        title: "Production calendar",
        to: "/setup/calendar",
        icon: CalendarDays,
        description: "Holidays, closed days and overtime.",
      },
    ],
  },
];
