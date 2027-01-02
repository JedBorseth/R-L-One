import type { StaffPreferences } from "@rl-one/domain";
import { Link, type LinkProps } from "@tanstack/react-router";
import {
  CalendarRangeIcon,
  FactoryIcon,
  type LucideIcon,
  MonitorSmartphoneIcon,
  TimerIcon,
} from "lucide-react";
import type { ComponentType } from "react";
import { Panel } from "@/components/app/page";
import { BoardDecisionsSentBackPanel } from "@/components/dashboard/board-decisions-sent-back";
import { FollowedOrdersPanel } from "@/components/dashboard/followed-orders";
import { MorningNumbersSection } from "@/components/dashboard/morning-numbers";
import { OrderStagesPanel } from "@/components/dashboard/order-stages";
import {
  AccountingPeriodPanel,
  type AttentionKind,
  AttentionPanel,
  HeadlineStats,
  LatePanel,
  LowStockPanel,
  NetSalesPanel,
  OnStopPanel,
  OrderIntakePanel,
  OrdersTakenPanel,
  ProductionLoadPanel,
  RecentOrdersPanel,
  TopCustomersPanel,
} from "@/components/dashboard/panels";
import { PrintBoardOrdersPanel } from "@/components/dashboard/print-board-orders";
import {
  LeadTimesPanel,
  MyOrdersPanel,
  QuoteFollowUpsPanel,
  ReadyToSendPanel,
} from "@/components/dashboard/sales-panels";
import { SupplierOnTimePanel } from "@/components/dashboard/supplier-on-time";
import {
  DASHBOARDS,
  type DashboardId,
  isPanelId,
  PANEL_IDS,
  type PanelId,
} from "@/components/dashboard/views";
import { WorkQueuesPanel } from "@/components/dashboard/work-queues";
import { AtRiskPanel } from "@/components/production/at-risk";
import { QuoteStats } from "@/components/quotes/quote-stats";
import type { Access } from "@/lib/access";
import { cn } from "@/lib/utils";

/*
 * Every panel a dashboard can show, and how a dashboard lays out the ones someone chose
 * ("Customize", saved in their preferences) or, until they do, its role's default
 * (`DASHBOARDS[id].panels`). Panels go in a two-column grid on a laptop: a "full" panel
 * takes the row, two "half" panels share one, and a half panel with no partner widens.
 */

interface PanelContext {
  readonly today: string;
  readonly email: string;
  readonly dashboard: DashboardId;
}

interface PanelDefinition {
  /** Its name in Customize, as its heading says. */
  readonly label: string;
  /** One line in Customize on what it shows. */
  readonly description: string;
  readonly size: "full" | "half";
  /** Whether the user may see it at all: Customize offers only these. */
  readonly allowed: (access: Access, dashboard: DashboardId) => boolean;
  readonly Show: ComponentType<PanelContext>;
}

/** The kinds of "Needs attention" item each dashboard chases. */
const ATTENTION: Record<DashboardId, ReadonlyArray<AttentionKind>> = {
  overview: ["lateOrders", "lateJobs", "lowStock", "onStop", "posting"],
  sales: ["lateOrders", "onStop"],
  estimating: ["lateOrders", "onStop"],
  production: ["lateOrders", "lateJobs", "lowStock"],
  shopfloor: ["lateJobs", "lowStock"],
  purchasing: ["lateOrders", "onStop"],
  accounts: ["onStop", "posting"],
};

const ATTENTION_CALL = {
  lateOrders: "orderBookSummary",
  lateJobs: "dashboardSummary",
  lowStock: "minimumStockList",
  onStop: "listCustomers",
  posting: "invoiceSummary",
} as const;

export const PANELS: Record<PanelId, PanelDefinition> = {
  queues: {
    label: "Waiting on you",
    description: "Counts of the work that is your turn",
    size: "full",
    allowed: () => true,
    Show: ({ today, email, dashboard }) => (
      <WorkQueuesPanel
        today={today}
        email={email}
        keys={DASHBOARDS[dashboard].queues}
        {...(dashboard === "overview" ? {} : { description: "What's waiting for you to act on" })}
      />
    ),
  },
  shortcuts: {
    label: "Shortcuts",
    description: "Big buttons to the machine tablet, bookings, planning and jobs",
    size: "full",
    allowed: ({ can }) => can("production.view"),
    Show: Shortcuts,
  },
  morning: {
    label: "Morning numbers",
    description: "On-time shipping, downtime, quotes won, efficiency, revenue per hour",
    size: "full",
    allowed: ({ canCall }) => canCall("morningNumbers"),
    Show: MorningNumbersSection,
  },
  myOrders: {
    label: "My orders this week",
    description: "Your customers' orders due this week and where production has got to",
    size: "full",
    allowed: ({ canCall }) => canCall("pageSalesOrders"),
    Show: MyOrdersPanel,
  },
  followedOrders: {
    label: "Orders I'm following",
    description: "The orders you starred, each from the customer's PO to delivery",
    size: "full",
    allowed: ({ canCall }) => canCall("listFollowedLines"),
    Show: FollowedOrdersPanel,
  },
  quoteFollowUps: {
    label: "Quote follow-ups",
    description: "Your sent quotes due a chase, first and second follow-ups",
    size: "half",
    // For whoever sends quotes: the follow-ups are the sender's (or author's).
    allowed: ({ canCall }) => canCall("listMyQuoteFollowUps") && canCall("sendQuote"),
    Show: QuoteFollowUpsPanel,
  },
  readyToSend: {
    label: "Ready to send",
    description: "Quotes approved, or not needing approval, that haven't gone out",
    size: "half",
    allowed: ({ canCall }) => canCall("listQuotes") && canCall("sendQuote"),
    Show: ReadyToSendPanel,
  },
  leadTimes: {
    label: "Lead times",
    description: "Days to promise on new orders, and the work in the plant",
    size: "half",
    allowed: () => true,
    Show: LeadTimesPanel,
  },
  quoteFigures: {
    label: "Quote figures",
    description: "Drafts, waiting on customer, pipeline, win rate, needs my approval",
    size: "full",
    allowed: ({ canCall }) => canCall("summarizeQuotes"),
    Show: QuoteStats,
  },
  late: {
    label: "Late",
    description: "Jobs and order lines past their due date",
    size: "half",
    allowed: ({ canCall }) => canCall("dashboardSummary"),
    Show: ({ today, dashboard }) => (
      <LatePanel today={today} jobsOnly={dashboard === "shopfloor"} />
    ),
  },
  ordersTaken: {
    label: "Orders taken",
    description: "Orders received today, this week and this month, and the open book",
    size: "half",
    allowed: ({ canCall }) => canCall("dashboardSummary"),
    Show: OrdersTakenPanel,
  },
  headline: {
    label: "Headline figures",
    description: "Sales this month, jobs in production, invoices to issue",
    size: "full",
    allowed: ({ canCall }) => canCall("dashboardSummary") || canCall("invoiceSummary"),
    Show: ({ today, dashboard }) => (
      <HeadlineStats
        today={today}
        stats={dashboard === "accounts" ? ["sales", "toIssue"] : ["sales", "production", "toIssue"]}
      />
    ),
  },
  netSales: {
    label: "Net sales",
    description: "Invoiced less credited, by month, last 12 months",
    size: "half",
    allowed: ({ can, canCall }) => can("prices.view") && canCall("invoiceSummary"),
    Show: NetSalesPanel,
  },
  topCustomers: {
    label: "Top customers",
    description: "Net sales by customer, last 12 months",
    size: "half",
    allowed: ({ can, canCall }) => can("prices.view") && canCall("invoiceSummary"),
    Show: TopCustomersPanel,
  },
  orderIntake: {
    label: "Order intake",
    description: "Value of orders received by month",
    size: "half",
    allowed: ({ can, canCall }) => can("prices.view") && canCall("orderBookSummary"),
    Show: OrderIntakePanel,
  },
  productionLoad: {
    label: "Production load",
    description: "Jobs planned or due each day, next 14 days",
    size: "half",
    allowed: ({ canCall }) => canCall("dashboardSummary"),
    Show: ProductionLoadPanel,
  },
  attention: {
    label: "Needs attention",
    description: "Things to chase today",
    size: "half",
    allowed: ({ canCall }, dashboard) =>
      ATTENTION[dashboard].some((kind) => canCall(ATTENTION_CALL[kind])),
    Show: ({ today, dashboard }) => <AttentionPanel today={today} include={ATTENTION[dashboard]} />,
  },
  recentOrders: {
    label: "Recent orders",
    description: "The latest sales orders",
    size: "full",
    allowed: ({ canCall }) => canCall("listSalesOrders"),
    Show: RecentOrdersPanel,
  },
  lowStock: {
    label: "Below minimum stock",
    description: "Parts under their minimum",
    size: "half",
    allowed: ({ canCall }) => canCall("minimumStockList"),
    Show: LowStockPanel,
  },
  onStop: {
    label: "On stop",
    description: "Customers whose orders and shipments need a credit override",
    size: "half",
    allowed: ({ canCall }) => canCall("listCustomers"),
    Show: OnStopPanel,
  },
  accountingPeriod: {
    label: "Accounting period",
    description: "The open period, days to period end, still to issue",
    size: "half",
    allowed: ({ canCall }) => canCall("getAccountingCalendar"),
    Show: AccountingPeriodPanel,
  },
  orderStages: {
    label: "Orders by stage",
    description: "Open orders waiting for materials or production, running, ready, part shipped",
    size: "half",
    allowed: ({ canCall }) => canCall("ordersByStage"),
    Show: OrderStagesPanel,
  },
  supplierOnTime: {
    label: "Supplier on-time",
    description: "Which suppliers deliver by the due date, and how long each takes",
    size: "half",
    allowed: ({ canCall }) => canCall("supplierOnTime"),
    Show: SupplierOnTimePanel,
  },
  printBoardOrders: {
    label: "Print board orders",
    description: "Stock board and job board orders raised, not yet printed or sent",
    size: "half",
    allowed: ({ canCall }) => canCall("markPurchaseOrdersPrinted"),
    Show: PrintBoardOrdersPanel,
  },
  boardDecisionsSentBack: {
    label: "Board decisions sent back",
    description: "Jobs the decider sent back with a question, to answer and send again",
    size: "full",
    // The order desk's, like its queue: Purchasing decides, so the questions here are its own.
    allowed: ({ can, canCall }) => can("orders.edit") && canCall("listBoardDecisions"),
    Show: BoardDecisionsSentBackPanel,
  },
  atRisk: {
    label: "At risk",
    description:
      "Jobs late or about to be, and orders due later than promised, with who tells the customer",
    size: "half",
    allowed: ({ canCall }) => canCall("jobsAtRisk"),
    Show: AtRiskPanel,
  },
};

/** The panels the user may see on `dashboard`, in Customize's order. */
export const panelsAllowed = (access: Access, dashboard: DashboardId): ReadonlyArray<PanelId> =>
  PANEL_IDS.filter((id) => PANELS[id].allowed(access, dashboard));

/** The layout the user saved for `dashboard`, if any (ids the app no longer has dropped). */
export const savedLayout = (
  preferences: StaffPreferences | undefined,
  dashboard: DashboardId,
): ReadonlyArray<PanelId> | undefined =>
  preferences?.dashboards.find((d) => d.dashboard === dashboard)?.panels.filter(isPanelId);

/**
 * The panels to show on `dashboard`, in order: the user's own layout, else the role's
 * default, less any the user may not see.
 */
export const panelsToShow = (
  access: Access,
  dashboard: DashboardId,
  saved: ReadonlyArray<PanelId> | undefined,
): ReadonlyArray<PanelId> =>
  (saved ?? DASHBOARDS[dashboard].panels).filter((id) => PANELS[id].allowed(access, dashboard));

/** The dashboard's panels in a grid; a half panel without a neighbour takes the row. */
export function DashboardGrid({
  panels,
  ...ctx
}: PanelContext & { readonly panels: ReadonlyArray<PanelId> }) {
  let column = 0;
  const cells = panels.map((id, i) => {
    const { size } = PANELS[id];
    const next = panels[i + 1];
    const wide =
      size === "full" || (column === 0 && (next === undefined || PANELS[next].size !== "half"));
    column = wide ? 0 : (column + 1) % 2;
    return { id, wide };
  });
  if (cells.length === 0) {
    return (
      <Panel>
        <p className="text-muted-foreground py-6 text-center text-sm">
          No panels on this dashboard. Click <span className="font-medium">Customize</span> to add
          some.
        </p>
      </Panel>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-2" data-testid="dashboard-panels">
      {cells.map(({ id, wide }) => {
        const { Show } = PANELS[id];
        return (
          // A panel the user can't see renders nothing: its empty cell is hidden.
          <div key={id} className={cn("min-w-0 empty:hidden", wide && "lg:col-span-2")}>
            <Show {...ctx} />
          </div>
        );
      })}
    </div>
  );
}

interface Shortcut {
  readonly to: NonNullable<LinkProps["to"]>;
  readonly label: string;
  readonly detail: string;
  readonly icon: LucideIcon;
}

const SHORTCUTS: ReadonlyArray<Shortcut> = [
  {
    to: "/floor",
    label: "Machine tablet",
    detail: "Start and stop jobs",
    icon: MonitorSmartphoneIcon,
  },
  { to: "/bookings", label: "Bookings", detail: "What's been booked", icon: TimerIcon },
  {
    to: "/planning",
    label: "Planning board",
    detail: "What runs on each machine",
    icon: CalendarRangeIcon,
  },
  { to: "/production", label: "Jobs", detail: "Every works order", icon: FactoryIcon },
];

/** Big buttons to the screens the shop floor works in. */
function Shortcuts() {
  return (
    <Panel>
      <ul aria-label="Shortcuts" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {SHORTCUTS.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              className="hover:bg-muted/60 flex h-full items-center gap-3 rounded-lg border p-4 transition-colors"
            >
              <span className="bg-brand-soft text-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
                <item.icon className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{item.label}</span>
                <span className="text-muted-foreground block truncate text-xs">{item.detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
