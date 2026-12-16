import type { Permission } from "@rl-one/domain";
import { BUSINESS_TIME_ZONE } from "@rl-one/domain";
import {
  ClientOnly,
  createFileRoute,
  Link,
  type LinkProps,
  redirect,
} from "@tanstack/react-router";
import {
  CalendarRangeIcon,
  ClipboardListIcon,
  ContactRoundIcon,
  FactoryIcon,
  FileTextIcon,
  type LucideIcon,
  MonitorSmartphoneIcon,
  PackageCheckIcon,
  ReceiptTextIcon,
  ShoppingBagIcon,
  ShoppingCartIcon,
  TimerIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { MorningNumbersSection } from "@/components/dashboard/morning-numbers";
import {
  AccountingPeriodPanel,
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
import {
  DASHBOARD_IDS,
  DASHBOARDS,
  type DashboardId,
  dashboardsFor,
  pickDashboard,
} from "@/components/dashboard/views";
import { WorkQueuesPanel } from "@/components/dashboard/work-queues";
import { QuoteStats } from "@/components/quotes/quote-list";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { literal, searchParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";

const dashboardSearch = searchParams({
  /** Which of the user's dashboards to show; omitted, their first (`dashboardsFor`). */
  dashboard: literal(DASHBOARD_IDS),
});

export const Route = createFileRoute("/_staff/")({
  validateSearch: dashboardSearch,
  // A driver's home is driver mode.
  beforeLoad: ({ context }) => {
    const can = (p: string) => context.user.permissions.some((q) => q === p);
    if (can("deliveries.drive") && !can("despatch.view")) throw redirect({ to: "/driver" });
  },
  component: DashboardPage,
});

/**
 * Each member of staff's home page: the dashboard of their role (`components/dashboard/
 * views.ts`, docs/auth.md "Dashboards"). Someone with several roles, and admins and
 * managers, switch between dashboards with the tabs.
 */
function DashboardPage() {
  const { user } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const available = dashboardsFor(user);
  const current = pickDashboard(available, search.dashboard);
  const firstName = (user.name || user.email.split("@")[0] || "").split(/[\s.]/)[0] ?? "";
  return (
    <Page>
      <PageHeader
        eyebrow={<ClientOnly fallback={<span>&nbsp;</span>}>{longToday()}</ClientOnly>}
        title={
          <ClientOnly fallback="Dashboard">
            {greeting()}
            {firstName ? `, ${capitalise(firstName)}` : ""}
          </ClientOnly>
        }
        description={DASHBOARDS[current].description}
        actions={<HeaderActions dashboard={current} />}
      />
      {available.length > 1 && (
        <div className="-mt-2 max-w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
          <Tabs
            value={current}
            onValueChange={(value) =>
              navigate({
                search: (prev) => ({
                  ...prev,
                  dashboard: value === available[0] ? undefined : (value as DashboardId),
                }),
                replace: true,
              })
            }
          >
            <TabsList aria-label="Dashboards">
              {available.map((id) => (
                <TabsTrigger key={id} value={id} className="px-3 text-[13px]">
                  {DASHBOARDS[id].label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
      {/* Every query runs in the browser: the server has no /rpc origin to call. */}
      <ClientOnly fallback={<DashboardSkeleton />}>
        <DashboardBody dashboard={current} email={user.email} />
      </ClientOnly>
    </Page>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* The dashboards                                                                             */
/* ------------------------------------------------------------------------------------------ */

function DashboardBody({
  dashboard,
  email,
}: {
  readonly dashboard: DashboardId;
  readonly email: string;
}) {
  const today = todayIso();
  const { canCall } = useAccess();
  const queues = (
    <WorkQueuesPanel
      today={today}
      email={email}
      keys={DASHBOARDS[dashboard].queues}
      {...(dashboard === "overview" ? {} : { description: "What's waiting for you to act on" })}
    />
  );
  const morning = <MorningNumbersSection today={today} allowed={canCall("morningNumbers")} />;

  switch (dashboard) {
    case "overview":
      return (
        <Stack>
          {queues}
          {morning}
          <Row className="lg:grid-cols-2">
            <LatePanel today={today} />
            <OrdersTakenPanel today={today} />
          </Row>
          <HeadlineStats today={today} stats={["sales", "production", "toIssue"]} />
          <Row className="xl:grid-cols-3">
            <NetSalesPanel today={today} className="xl:col-span-2" />
            <TopCustomersPanel today={today} />
          </Row>
          <Row className="lg:grid-cols-2 xl:grid-cols-3">
            <OrderIntakePanel today={today} />
            <ProductionLoadPanel today={today} />
            <AttentionPanel
              today={today}
              include={["lateOrders", "lateJobs", "lowStock", "onStop", "posting"]}
              className="lg:col-span-2 xl:col-span-1"
            />
          </Row>
          <RecentOrdersPanel today={today} />
        </Stack>
      );
    case "sales":
      return (
        <Stack>
          {queues}
          <Row className="lg:grid-cols-2">
            <OrdersTakenPanel today={today} />
            <LatePanel today={today} />
          </Row>
          {canCall("summarizeQuotes") && <QuoteStats />}
          <Row className="lg:grid-cols-2">
            <OrderIntakePanel today={today} />
            <AttentionPanel today={today} include={["lateOrders", "onStop"]} />
          </Row>
          <RecentOrdersPanel today={today} />
        </Stack>
      );
    case "estimating":
      return (
        <Stack>
          {queues}
          {canCall("summarizeQuotes") && <QuoteStats />}
          <Row className="lg:grid-cols-2">
            <OrdersTakenPanel today={today} />
            <OrderIntakePanel today={today} />
          </Row>
          <RecentOrdersPanel today={today} />
        </Stack>
      );
    case "production":
      return (
        <Stack>
          {queues}
          {morning}
          <Row className="lg:grid-cols-2">
            <LatePanel today={today} />
            <ProductionLoadPanel today={today} />
          </Row>
          <Row className="lg:grid-cols-2">
            <LowStockPanel />
            <AttentionPanel today={today} include={["lateOrders", "lateJobs", "lowStock"]} />
          </Row>
        </Stack>
      );
    case "shopfloor":
      return (
        <Stack>
          <Shortcuts
            items={[
              {
                to: "/floor",
                label: "Machine tablet",
                detail: "Start and stop jobs",
                icon: MonitorSmartphoneIcon,
                requires: "production.view",
              },
              {
                to: "/bookings",
                label: "Bookings",
                detail: "What's been booked",
                icon: TimerIcon,
                requires: "production.view",
              },
              {
                to: "/planning",
                label: "Planning board",
                detail: "What runs on each machine",
                icon: CalendarRangeIcon,
                requires: "production.view",
              },
              {
                to: "/production",
                label: "Jobs",
                detail: "Every works order",
                icon: FactoryIcon,
                requires: "production.view",
              },
            ]}
          />
          {queues}
          <Row className="lg:grid-cols-2">
            <LatePanel today={today} jobsOnly />
            <ProductionLoadPanel today={today} />
          </Row>
          {morning}
        </Stack>
      );
    case "purchasing":
      return (
        <Stack>
          {queues}
          <Row className="lg:grid-cols-2">
            <LowStockPanel />
            <ProductionLoadPanel today={today} />
          </Row>
          <Row className="lg:grid-cols-2">
            <LatePanel today={today} />
            <AttentionPanel today={today} include={["lateOrders", "onStop"]} />
          </Row>
        </Stack>
      );
    case "accounts":
      return (
        <Stack>
          {queues}
          <HeadlineStats today={today} stats={["sales", "toIssue"]} />
          <Row className="lg:grid-cols-2">
            <AccountingPeriodPanel today={today} />
            <OnStopPanel />
          </Row>
          <Row className="xl:grid-cols-3">
            <NetSalesPanel today={today} className="xl:col-span-2" />
            <TopCustomersPanel today={today} />
          </Row>
        </Stack>
      );
  }
}

function Stack({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-col gap-6">{children}</div>;
}

/** A grid row of panels; hidden when the user may see none of them. */
function Row({
  className,
  children,
}: {
  readonly className: string;
  readonly children: ReactNode;
}) {
  return <div className={cn("grid gap-6 empty:hidden", className)}>{children}</div>;
}

/* ------------------------------------------------------------------------------------------ */
/* Header actions and shortcuts                                                               */
/* ------------------------------------------------------------------------------------------ */

interface Action {
  readonly to: NonNullable<LinkProps["to"]>;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly requires: Permission;
}

/** The screens each dashboard's people open most, the main one last (filled). */
const ACTIONS: Record<DashboardId, ReadonlyArray<Action>> = {
  overview: [
    { to: "/production", label: "Production", icon: FactoryIcon, requires: "production.view" },
    { to: "/orders", label: "Order book", icon: ShoppingCartIcon, requires: "orders.view" },
  ],
  sales: [
    { to: "/crm", label: "CRM", icon: ContactRoundIcon, requires: "sales.view" },
    { to: "/orders", label: "Order book", icon: ShoppingCartIcon, requires: "orders.view" },
  ],
  estimating: [
    { to: "/specs", label: "Items", icon: ClipboardListIcon, requires: "estimating.view" },
    { to: "/quotes", label: "Quotes", icon: FileTextIcon, requires: "estimating.view" },
  ],
  production: [
    { to: "/production", label: "Jobs", icon: FactoryIcon, requires: "production.view" },
    {
      to: "/planning",
      label: "Planning board",
      icon: CalendarRangeIcon,
      requires: "production.view",
    },
  ],
  shopfloor: [],
  purchasing: [
    { to: "/goods-in", label: "Goods in", icon: PackageCheckIcon, requires: "purchasing.view" },
    {
      to: "/purchasing",
      label: "Purchase orders",
      icon: ShoppingBagIcon,
      requires: "purchasing.view",
    },
  ],
  accounts: [
    {
      to: "/finance/calendar",
      label: "Accounting calendar",
      icon: CalendarRangeIcon,
      requires: "invoicing.view",
    },
    { to: "/invoices", label: "Invoices", icon: ReceiptTextIcon, requires: "invoicing.view" },
  ],
};

function HeaderActions({ dashboard }: { readonly dashboard: DashboardId }) {
  const { can } = useAccess();
  const actions = ACTIONS[dashboard].filter((a) => can(a.requires));
  if (actions.length === 0) return null;
  return (
    <>
      {actions.map((a, i) => (
        <Button
          key={a.to}
          variant={i === actions.length - 1 ? "default" : "outline"}
          size="sm"
          asChild
        >
          <Link to={a.to}>
            <a.icon />
            {a.label}
          </Link>
        </Button>
      ))}
    </>
  );
}

/** Big buttons to the screens the shop floor works in. */
function Shortcuts({
  items,
}: {
  readonly items: ReadonlyArray<Action & { readonly detail: string }>;
}) {
  const { can } = useAccess();
  const mine = items.filter((i) => can(i.requires));
  if (mine.length === 0) return null;
  return (
    <Panel>
      <ul aria-label="Shortcuts" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {mine.map((item) => (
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

/* ------------------------------------------------------------------------------------------ */
/* Skeleton and helpers                                                                       */
/* ------------------------------------------------------------------------------------------ */

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading">
      <div className="grid gap-6 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="bg-card shadow-card rounded-xl p-5">
            <Skeleton className="mb-6 h-4 w-32" />
            <Skeleton className="h-48 w-full" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="bg-card shadow-card space-y-4 rounded-xl p-5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-40" />
          </div>
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="bg-card shadow-card rounded-xl p-5 xl:col-span-2">
          <Skeleton className="mb-6 h-4 w-32" />
          <Skeleton className="h-64 w-full" />
        </div>
        <div className="bg-card shadow-card rounded-xl p-5">
          <Skeleton className="mb-6 h-4 w-32" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    </div>
  );
}

const longToday = () =>
  new Intl.DateTimeFormat("en-CA", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: BUSINESS_TIME_ZONE,
  }).format(new Date());

const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
};

const capitalise = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
