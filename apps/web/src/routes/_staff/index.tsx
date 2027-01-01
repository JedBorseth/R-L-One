import { useAtomValue } from "@effect/atom-react";
import type { Permission } from "@rl-one/domain";
import { plantMinute } from "@rl-one/domain";
import {
  ClientOnly,
  createFileRoute,
  Link,
  type LinkProps,
  redirect,
} from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CalendarRangeIcon,
  ClipboardListIcon,
  ContactRoundIcon,
  FactoryIcon,
  FileTextIcon,
  type LucideIcon,
  PackageCheckIcon,
  ReceiptTextIcon,
  ShoppingBagIcon,
  ShoppingCartIcon,
} from "lucide-react";
import { Page, PageHeader } from "@/components/app/page";
import { AskedOfYou } from "@/components/asks/asked-of-you";
import { CustomizeDashboardButton } from "@/components/dashboard/customize-dashboard";
import { useLastDashboard } from "@/components/dashboard/last-dashboard";
import { DashboardGrid, panelsToShow, savedLayout } from "@/components/dashboard/layout";
import {
  DASHBOARD_IDS,
  DASHBOARDS,
  type DashboardId,
  dashboardsFor,
  pickDashboard,
} from "@/components/dashboard/views";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { useCompactView } from "@/lib/compact-view";
import { literal, searchParams } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { myPreferencesAtom } from "@/rpc/access";

const dashboardSearch = searchParams({
  /** Which of the user's dashboards to show; omitted, the tab they last picked, else their first. */
  dashboard: literal(DASHBOARD_IDS),
});

export const Route = createFileRoute("/_staff/")({
  validateSearch: dashboardSearch,
  // A driver's home is driver mode, and an outside designer's the design requests: neither sees
  // the orders and jobs a dashboard is made of.
  beforeLoad: ({ context }) => {
    const can = (p: string) => context.user.permissions.some((q) => q === p);
    if (can("deliveries.drive") && !can("despatch.view")) throw redirect({ to: "/driver" });
    if (can("designs.draw") && !can("orders.view") && !can("production.view")) {
      throw redirect({ to: "/design-requests" });
    }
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
  const [last, remember] = useLastDashboard(user.id);
  const current = pickDashboard(available, search.dashboard ?? last);
  const firstName = (user.name || user.email.split("@")[0] || "").split(/[\s.]/)[0] ?? "";
  const { compact } = useCompactView();
  // Also draws the greeting again, which is for the time of day.
  const today = useToday();
  const date = <ClientOnly fallback={<span>&nbsp;</span>}>{longDay(today)}</ClientOnly>;
  return (
    <Page>
      {/* Compact view puts the header on one line: the greeting, then only the date. */}
      <PageHeader
        eyebrow={compact ? undefined : date}
        title={
          <ClientOnly fallback="Dashboard">
            {greeting()}
            {firstName ? `, ${capitalise(firstName)}` : ""}
          </ClientOnly>
        }
        description={compact ? date : DASHBOARDS[current].description}
        actions={<HeaderActions dashboard={current} />}
      />
      {available.length > 1 && (
        <div className="-mt-2 compact:mt-0 max-w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
          <Tabs
            value={current}
            onValueChange={(value) => {
              const dashboard = value as DashboardId;
              remember(dashboard);
              void navigate({
                search: (prev) => ({
                  ...prev,
                  dashboard: dashboard === available[0] ? undefined : dashboard,
                }),
                replace: true,
              });
            }}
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

/**
 * The panels the user chose for this dashboard (Customize), else its role's default. While
 * an admin previews a role they see that role's default, as its staff would.
 */
function useLayout(dashboard: DashboardId) {
  const access = useAccess();
  const result = useAtomValue(myPreferencesAtom);
  const preferences = AsyncResult.isSuccess(result) ? result.value : undefined;
  const loading = AsyncResult.isInitial(result);
  const saved = access.previewRole ? undefined : savedLayout(preferences, dashboard);
  return {
    loading,
    saved,
    panels: panelsToShow(access, dashboard, saved),
    canCustomize: !access.previewRole && !AsyncResult.isFailure(result),
  };
}

function DashboardBody({
  dashboard,
  email,
}: {
  readonly dashboard: DashboardId;
  readonly email: string;
}) {
  const today = useToday();
  const { loading, panels } = useLayout(dashboard);
  if (loading) return <DashboardSkeleton />;
  return (
    <>
      {/* Whatever panels they chose: a colleague is waiting on each of these. */}
      <AskedOfYou />
      <DashboardGrid panels={panels} today={today} email={email} dashboard={dashboard} />
    </>
  );
}

/** "Customize" for the dashboard on screen, once the user's own layout has loaded. */
function Customize({ dashboard }: { readonly dashboard: DashboardId }) {
  const { loading, saved, panels, canCustomize } = useLayout(dashboard);
  if (loading || !canCustomize) return null;
  return (
    <CustomizeDashboardButton dashboard={dashboard} shown={panels} custom={saved !== undefined} />
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Header actions                                                                            */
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
    { to: "/quotes", label: "Quotes", icon: FileTextIcon, requires: "quotes.view" },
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
  return (
    <>
      <ClientOnly>
        <Customize dashboard={dashboard} />
      </ClientOnly>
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

const longDayFormat = new Intl.DateTimeFormat("en-CA", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});
const longDay = (iso: string) => longDayFormat.format(new Date(`${iso}T00:00:00Z`));

const greeting = () => {
  const hour = Number(plantMinute(new Date()).slice(11, 13));
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
};

const capitalise = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
