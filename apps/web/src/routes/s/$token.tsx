import { useAtomValue } from "@effect/atom-react";
import type {
  OrderProgress,
  OrderStatusCallOff,
  OrderStatusLine,
  OrderStatusOrder,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { BrandLogo } from "@/components/app/brand";
import { PortalRequests } from "@/components/status-links/portal-requests";
import { Skeleton } from "@/components/ui/skeleton";
import { date, qty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { orderStatusQuery } from "@/rpc/status-links";

/**
 * The customer's order-status page (docs/auth.md, "Customer pages"): outside the staff
 * layout, no sign-in, opened by the token in the link staff sent. Minimal:
 * order number, their PO, and for each line what was ordered and shipped, its progress and
 * the ETA, and, on a customer's link that takes them, their quote and order requests. A token
 * that doesn't open a page, for whatever reason, gets the same neutral
 * message. Kept out of search engines, and the token is not sent on as a referrer.
 */
export const Route = createFileRoute("/s/$token")({
  head: () => ({
    meta: [
      { title: "Order status · R&L Packaging" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: StatusPage,
});

function StatusPage() {
  const { token } = Route.useParams();
  return (
    <div className="bg-background min-h-screen">
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12">
        <header className="flex flex-col gap-3 border-b-2 border-foreground pb-4 sm:flex-row sm:items-end sm:justify-between">
          <BrandLogo className="h-12" />
          <h1 className="text-lg font-bold tracking-[0.08em] uppercase sm:text-right">
            Order status
          </h1>
        </header>
        <ClientOnly fallback={<StatusSkeleton />}>
          <StatusView token={token} />
        </ClientOnly>
        <footer className="text-muted-foreground border-t pt-4 text-xs leading-relaxed">
          Dates are estimates and can change. For anything else about your order, contact your
          R&amp;L Packaging representative.
        </footer>
      </main>
    </div>
  );
}

function StatusView({ token }: { readonly token: string }) {
  const result = useAtomValue(orderStatusQuery(token));
  return AsyncResult.builder(result)
    .onInitial(() => <StatusSkeleton />)
    .onErrorTag("StatusLinkInvalid", () => <NotValid />)
    .onFailure(() => (
      <Notice title="We couldn't load this page">
        Please check your connection and try again in a moment.
      </Notice>
    ))
    .onSuccess((view) => (
      <div className="flex flex-col gap-6">
        {view.orders.length === 0 ? (
          <Notice title="No open orders">There are no open orders to show right now.</Notice>
        ) : (
          view.orders.map((order) => <OrderCard key={order.orderNo} order={order} />)
        )}
        <p className="text-muted-foreground text-xs">As of {date(view.asOf)}.</p>
        {view.requests && <PortalRequests token={token} />}
      </div>
    ))
    .render();
}

function NotValid() {
  return (
    <Notice title="This link is no longer valid">
      It may have expired or been replaced. Please ask your R&amp;L Packaging representative for a
      new one.
    </Notice>
  );
}

function Notice({ title, children }: { readonly title: string; readonly children: string }) {
  return (
    <section className="bg-card shadow-card rounded-xl p-6" role="status">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-muted-foreground mt-1 text-sm">{children}</p>
    </section>
  );
}

const progressLabel: Record<OrderProgress, string> = {
  in_production: "In production",
  ready: "Ready to ship",
  part_shipped: "Part shipped",
  shipped: "Shipped",
};

const progressClass: Record<OrderProgress, string> = {
  in_production: "bg-info-soft text-info-ink",
  ready: "bg-brand-soft text-foreground",
  part_shipped: "bg-warning-soft text-warning-ink",
  shipped: "bg-success-soft text-success-ink",
};

function OrderCard({ order }: { readonly order: OrderStatusOrder }) {
  return (
    <section
      className="bg-card text-card-foreground shadow-card rounded-xl"
      aria-label={`Order ${order.orderNo}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b px-5 py-4">
        <h2 className="text-base font-semibold">
          {order.customerPo ? (
            <>Your PO {order.customerPo}</>
          ) : (
            <>
              Order <span className="font-mono">{order.orderNo}</span>
            </>
          )}
        </h2>
        <dl className="text-muted-foreground flex flex-wrap gap-x-4 text-sm">
          {order.customerPo && (
            <div className="flex gap-1">
              <dt>Our order</dt>
              <dd className="text-foreground font-mono">{order.orderNo}</dd>
            </div>
          )}
          <div className="flex gap-1">
            <dt>Ordered</dt>
            <dd className="text-foreground">{date(order.orderDate)}</dd>
          </div>
        </dl>
      </div>
      {order.status === "cancelled" ? (
        <p className="text-muted-foreground px-5 py-4 text-sm">This order was cancelled.</p>
      ) : order.lines.length === 0 ? (
        <p className="text-muted-foreground px-5 py-4 text-sm">No items on this order.</p>
      ) : (
        <ul className="divide-y">
          {order.lines.map((line) => (
            <LineRow key={line.lineNo} line={line} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** A delivery's date, or what to say when there is none to give. */
const etaText = (eta: string | null, ready: boolean) =>
  eta ? date(eta) : ready ? "Soon" : "To be confirmed";

function ProgressPill({ progress }: { readonly progress: OrderProgress }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center rounded-full px-2 text-xs font-medium",
        progressClass[progress],
      )}
    >
      {progressLabel[progress]}
    </span>
  );
}

/** The planned deliveries of a line called off in instalments, in date order. */
function CallOffs({ line }: { readonly line: OrderStatusLine }) {
  const scheduled = line.callOffs.reduce((sum, c) => sum + c.quantity, 0);
  const rest = Math.min(line.quantity - scheduled, line.quantity - line.despatchedQty);
  return (
    <ul
      className="divide-y border-t text-sm sm:col-span-2"
      aria-label={`Deliveries of item ${line.lineNo}`}
    >
      {line.callOffs.map((c) => (
        <CallOffRow key={c.seq} callOff={c} />
      ))}
      {line.progress !== "shipped" && rest > 0 && (
        <li className="text-muted-foreground py-2 tabular">{qty(rest)} not yet scheduled</li>
      )}
    </ul>
  );
}

function CallOffRow({ callOff: c }: { readonly callOff: OrderStatusCallOff }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <span className="font-medium tabular">{qty(c.quantity)}</span>
      {c.reference && <span className="text-muted-foreground">{c.reference}</span>}
      <ProgressPill progress={c.progress} />
      {c.progress === "part_shipped" && (
        <span className="text-muted-foreground text-xs tabular">
          {qty(c.despatchedQty)} shipped
        </span>
      )}
      <span className="ml-auto tabular">
        {c.progress === "shipped" ? `Due ${date(c.dueOn)}` : etaText(c.eta, c.progress === "ready")}
      </span>
    </li>
  );
}

function LineRow({ line }: { readonly line: OrderStatusLine }) {
  const next = line.callOffs.find((c) => c.progress !== "shipped");
  return (
    <li className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{line.description || `Item ${line.lineNo}`}</span>
          <ProgressPill progress={line.progress} />
        </div>
        <p className="text-muted-foreground text-sm tabular">
          {qty(line.despatchedQty)} of {qty(line.quantity)} shipped
        </p>
        {line.shipments.length > 0 && (
          <ul className="text-muted-foreground text-xs" aria-label="Shipments">
            {line.shipments.map((s) => (
              <li key={s.date}>
                Shipped {qty(s.quantity)} on {date(s.date)}
              </li>
            ))}
          </ul>
        )}
      </div>
      {line.progress !== "shipped" && (
        <div className="sm:text-right">
          <div className="text-muted-foreground text-xs">
            {next
              ? "Next delivery expected"
              : line.progress === "part_shipped"
                ? "Rest expected"
                : "Expected to ship"}
          </div>
          <div className="text-sm font-semibold">
            {etaText(line.eta, (next ?? line).progress === "ready")}
          </div>
        </div>
      )}
      {line.callOffs.length > 0 && <CallOffs line={line} />}
    </li>
  );
}

function StatusSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-20 w-full rounded-xl opacity-60" />
    </div>
  );
}
