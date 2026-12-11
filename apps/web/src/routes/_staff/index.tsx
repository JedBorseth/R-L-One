import type { IsoDate } from "@rl-one/domain";
import { createFileRoute, Link, type LinkProps } from "@tanstack/react-router";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Skeleton } from "@/components/ui/skeleton";
import { todayIso } from "@/lib/format";
import { navigation } from "@/lib/navigation";
import { programs } from "@/lib/parity";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/")({ component: DashboardPage });

/** Counts come from list RPCs capped at this many rows. */
const CAP = 500;

function DashboardPage() {
  const today = todayIso() as IsoDate;
  const phase1 = programs.filter((p) => p.plan === "phase-1");
  const onScreen = phase1.filter((p) => p.level !== "api" && p.level !== "none").length;
  const tested = phase1.filter((p) => p.level === "e2e" || p.level === "done").length;

  return (
    <Page title="Dashboard" description="Today's work at a glance, and every screen in RL One.">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <CountTile
          title="Open sales orders"
          to="/orders"
          atom={RlOneClient.query("listSalesOrders", { status: "open", limit: CAP })}
        />
        <CountTile
          title="Lines ready to despatch"
          to="/despatch"
          atom={RlOneClient.query("listDespatchableLines", { limit: CAP })}
        />
        <CountTile
          title="Outstanding works orders"
          to="/jobs"
          atom={RlOneClient.query("listWorksOrders", { outstandingOnly: true, limit: CAP })}
        />
        <CountTile
          title="Job sheets to print"
          to="/jobs"
          atom={RlOneClient.query("listWorksOrders", {
            outstandingOnly: true,
            jobSheetPrinted: false,
            limit: CAP,
          })}
        />
        <CountTile
          title="Invoices awaiting print"
          to="/invoices"
          atom={RlOneClient.query("listInvoices", { status: "awaiting_print", limit: CAP })}
        />
        <CountTile
          title="CRM tasks due"
          to="/crm"
          atom={RlOneClient.query("listCrmTasks", { dueOnOrBefore: today, limit: CAP })}
        />
        <CountTile
          title="Outstanding purchase orders"
          to="/purchase-orders"
          atom={RlOneClient.query("listPurchaseOrders", { outstandingOnly: true, limit: CAP })}
        />
        <CountTile
          title="Parts below minimum"
          to="/stock/valuation"
          atom={RlOneClient.query("minimumStockList", {})}
        />
      </div>

      <Section
        title="Progress vs OrderlineBOX"
        actions={
          <Link to="/progress" className="text-primary text-sm underline-offset-4 hover:underline">
            See every program
          </Link>
        }
      >
        <p className="text-sm">
          <span className="text-2xl font-semibold tabular-nums">{onScreen}</span>
          <span className="text-muted-foreground">
            {" "}
            of the {phase1.length} OrderlineBOX programs planned for phase 1 have a screen in RL
            One; {tested} are browser-tested. {programs.length - phase1.length} more are left for
            later.
          </span>
        </p>
      </Section>

      {navigation.slice(1).map((section) => (
        <Section key={section.title} title={section.title}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {section.items.map((item) => (
              <Link
                key={item.title}
                to={item.to}
                className="hover:bg-accent flex gap-3 rounded-lg border p-3 transition-colors"
              >
                <item.icon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                <div>
                  <div className="text-sm font-medium">{item.title}</div>
                  <div className="text-muted-foreground text-xs">{item.description}</div>
                </div>
              </Link>
            ))}
          </div>
        </Section>
      ))}
    </Page>
  );
}

function CountTile<E>({
  title,
  to,
  atom,
}: {
  title: string;
  to: NonNullable<LinkProps["to"]>;
  atom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<unknown>, E>>;
}) {
  return (
    <Link to={to} className="bg-card hover:bg-accent rounded-xl border p-4 transition-colors">
      <div className="text-muted-foreground text-sm">{title}</div>
      <div className="mt-2 text-3xl font-semibold tabular-nums">
        <QueryView
          atom={atom}
          loading={
            <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-9 w-16" />
          }
        >
          {(rows) => (rows.length >= CAP ? `${CAP}+` : rows.length)}
        </QueryView>
      </div>
    </Link>
  );
}
