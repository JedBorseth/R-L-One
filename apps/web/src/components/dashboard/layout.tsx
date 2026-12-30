import { canSendForBoardDecision, type StaffPreferences } from "@rl-one/domain";
import { Link, type LinkProps } from "@tanstack/react-router";
import {
  CalendarRangeIcon,
  FactoryIcon,
  type LucideIcon,
  MonitorSmartphoneIcon,
  TimerIcon,
} from "lucide-react";
import type { ReactNode } from "react";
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
import { QuoteStats } from "@/components/quotes/quote-list";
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
  readonly render: (ctx: PanelContext) => ReactNode;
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
    render: ({ today, email, dashboard }) => (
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
    render: () => <Shortcuts items={SHOP_FLOOR_SHORTCUTS} />,
  },
  morning: {
    label: "Morning numbers",
    description: "On-time shipping, downtime, quotes won, efficiency, revenue per hour",
    size: "full",
    allowed: ({ canCall }) => canCall("morningNumbers"),
    render: ({ today }) => <MorningNumbersSection today={today} allowed />,
  },
  myOrders: {
    label: "My orders this week",
    description: "Your customers' orders due this week and where production has got to",
    size: "full",
    allowed: ({ canCall }) => canCall("pageSalesOrders"),
    render: ({ today }) => <MyOrdersPanel today={today} />,
  },
  followedOrders: {
    label: "Orders I'm following",
    description: "The orders you starred, each from the customer's PO to delivery",
    size: "full",
    allowed: ({ canCall }) => canCall("listFollowedLines"),
    render: ({ today }) => <FollowedOrdersPanel today={today} />,
  },
  quoteFollowUps: {
    label: "Quote follow-ups",
    description: "Your sent quotes due a chase, first and second follow-ups",
    size: "half",
    // For whoever sends quotes: the follow-ups are the sender's (or author's).
    allowed: ({ canCall }) => canCall("listMyQuoteFollowUps") && canCall("sendQuote"),
    render: ({ today }) => <QuoteFollowUpsPanel today={today} />,
  },
  readyToSend: {
    label: "Ready to send",
    description: "Quotes approved, or not needing approval, that haven't gone out",
    size: "half",
    allowed: ({ canCall }) => canCall("listQuotes") && canCall("sendQuote"),
    render: () => <ReadyToSendPanel />,
  },
  leadTimes: {
    label: "Lead times",
    description: "Days to promise on new orders, and the work in the plant",
    size: "half",
    allowed: () => true,
    render: ({ today }) => <LeadTimesPanel today={today} />,
  },
  quoteFigures: {
    label: "Quote figures",
    description: "Drafts, waiting on customer, pipeline, win rate, needs my approval",
    size: "full",
    allowed: ({ canCall }) => canCall("summarizeQuotes"),
    render: () => <QuoteStats />,
  },
  late: {
    label: "Late",
    description: "Jobs and order lines past their due date",
    size: "half",
    allowed: ({ canCall }) => canCall("dashboardSummary"),
    render: ({ today, dashboard }) => (
      <LatePanel today={today} jobsOnly={dashboard === "shopfloor"} />
    ),
  },
  ordersTaken: {
    label: "Orders taken",
    description: "Orders received today, this week and this month, and the open book",
    size: "half",
    allowed: ({ canCall }) => canCall("dashboardSummary"),
    render: ({ today }) => <OrdersTakenPanel today={today} />,
  },
  headline: {
    label: "Headline figures",
    description: "Sales this month, jobs in production, invoices to issue",
    size: "full",
    allowed: ({ canCall }) => canCall("dashboardSummary") || canCall("invoiceSummary"),
    render: ({ today, dashboard }) => (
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
    render: ({ today }) => <NetSalesPanel today={today} />,
  },
  topCustomers: {
    label: "Top customers",
    description: "Net sales by customer, last 12 months",
    size: "half",
    allowed: ({ can, canCall }) => can("prices.view") && canCall("invoiceSummary"),
    render: ({ today }) => <TopCustomersPanel today={today} />,
  },
  orderIntake: {
    label: "Order intake",
    description: "Value of orders received by month",
    size: "half",
    allowed: ({ can, canCall }) => can("prices.view") && canCall("orderBookSummary"),
    render: ({ today }) => <OrderIntakePanel today={today} />,
  },
  productionLoad: {
    label: "Production load",
    description: "Jobs planned or due each day, next 14 days",
    size: "half",
    allowed: ({ canCall }) => canCall("dashboardSummary"),
    render: ({ today }) => <ProductionLoadPanel today={today} />,
  },
  attention: {
    label: "Needs attention",
    description: "Things to chase today",
    size: "half",
    allowed: ({ canCall }, dashboard) =>
      ATTENTION[dashboard].some((kind) => canCall(ATTENTION_CALL[kind])),
    render: ({ today, dashboard }) => (
      <AttentionPanel today={today} include={ATTENTION[dashboard]} />
    ),
  },
  recentOrders: {
    label: "Recent orders",
    description: "The latest sales orders",
    size: "full",
    allowed: ({ canCall }) => canCall("listSalesOrders"),
    render: ({ today }) => <RecentOrdersPanel today={today} />,
  },
  lowStock: {
    label: "Below minimum stock",
    description: "Parts under their minimum",
    size: "half",
    allowed: ({ canCall }) => canCall("minimumStockList"),
    render: () => <LowStockPanel />,
  },
  onStop: {
    label: "On stop",
    description: "Customers whose orders and shipments need a credit override",
    size: "half",
    allowed: ({ canCall }) => canCall("listCustomers"),
    render: () => <OnStopPanel />,
  },
  accountingPeriod: {
    label: "Accounting period",
    description: "The open period, days to period end, still to issue",
    size: "half",
    allowed: ({ canCall }) => canCall("getAccountingCalendar"),
    render: ({ today }) => <AccountingPeriodPanel today={today} />,
  },
  orderStages: {
    label: "Orders by stage",
    description: "Open orders waiting for materials or production, running, ready, part shipped",
    size: "half",
    allowed: ({ canCall }) => canCall("ordersByStage"),
    render: () => <OrderStagesPanel />,
  },
  supplierOnTime: {
    label: "Supplier on-time",
    description: "Which suppliers deliver by the due date, and how long each takes",
    size: "half",
    allowed: ({ canCall }) => canCall("supplierOnTime"),
    render: ({ today }) => <SupplierOnTimePanel today={today} />,
  },
  printBoardOrders: {
    label: "Print board orders",
    description: "Stock board and job board orders raised, not yet printed or sent",
    size: "half",
    allowed: ({ canCall }) => canCall("markPurchaseOrdersPrinted"),
    render: ({ today }) => <PrintBoardOrdersPanel today={today} />,
  },
  boardDecisionsSentBack: {
    label: "Board decisions sent back",
    description: "Jobs the decider sent back with a question, to answer and send again",
    size: "full",
    // The office's: whoever may send a job for a decision answers it.
    allowed: ({ user, canCall }) =>
      canSendForBoardDecision(user.permissions) && canCall("listBoardDecisions"),
    render: () => <BoardDecisionsSentBackPanel />,
  },
  atRisk: {
    label: "At risk",
    description:
      "Jobs late or about to be, and orders due later than promised, with who tells the customer",
    size: "half",
    allowed: ({ canCall }) => canCall("jobsAtRisk"),
    render: ({ today }) => <AtRiskPanel today={today} />,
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
      {cells.map(({ id, wide }) => (
        // A panel the user can't see renders nothing: its empty cell is hidden.
        <div key={id} className={cn("min-w-0 empty:hidden", wide && "lg:col-span-2")}>
          {PANELS[id].render(ctx)}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Shortcuts                                                                                  */
/* ------------------------------------------------------------------------------------------ */

interface Shortcut {
  readonly to: NonNullable<LinkProps["to"]>;
  readonly label: string;
  readonly detail: string;
  readonly icon: LucideIcon;
}

const SHOP_FLOOR_SHORTCUTS: ReadonlyArray<Shortcut> = [
  {
    to: "/floor",
    label: "Machine tablet",
    detail: "Start and stop jobs",
    icon: MonitorSmartphoneIcon,
  },
  {
    to: "/bookings",
    label: "Bookings",
    detail: "What's been booked",
    icon: TimerIcon,
  },
  {
    to: "/planning",
    label: "Planning board",
    detail: "What runs on each machine",
    icon: CalendarRangeIcon,
  },
  {
    to: "/production",
    label: "Jobs",
    detail: "Every works order",
    icon: FactoryIcon,
  },
];

/** Big buttons to the screens the shop floor works in. */
function Shortcuts({ items }: { readonly items: ReadonlyArray<Shortcut> }) {
  return (
    <Panel>
      <ul aria-label="Shortcuts" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((item) => (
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
