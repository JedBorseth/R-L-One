import type { OrderProgress, OrderStatusView } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { BrandLogo } from "@/components/app/brand";
import { Skeleton } from "@/components/ui/skeleton";
import { date, qty } from "@/lib/format";
import { preloadable } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { countOrderStatusPageView, getOrderStatusPage } from "@/server/order-status";
import type { OrderStatusPage } from "@/server/order-status-backend";

type OrderStatusOrder = (typeof OrderStatusView.Encoded)["orders"][number];
type OrderStatusLine = OrderStatusOrder["lines"][number];
type OrderStatusCallOff = OrderStatusLine["callOffs"][number];

const UNAVAILABLE: OrderStatusPage = { state: "unavailable" };

const readPage = (token: string): Promise<OrderStatusPage> =>
  getOrderStatusPage({ data: token }).catch(() => UNAVAILABLE);

/**
 * The customer's requests, on a link that takes them: a form needs JavaScript anyway, so it
 * comes in its own chunk with the RPC client it calls. If it can't load, the order still shows.
 */
const PortalRequests = preloadable<{ readonly token: string }>(
  () =>
    import("@/components/status-links/portal-requests").then(
      (m) => m.PortalRequests,
      () => () => null,
    ),
  () => <Skeleton className="h-24 w-full rounded-xl" />,
);

/**
 * The customer's order-status page (docs/auth.md, "Customer pages"): outside the staff
 * layout, no sign-in, opened by the token in the link staff sent. Minimal:
 * order number, their PO, and for each line their part number, what was ordered and shipped (by
 * BOL, with the signed proof), its progress and the ETA, and, on a customer's link that takes them, their quote and order requests.
 *
 * The order is in the page's HTML, so it shows on a slow phone before any JavaScript arrives,
 * and without it. The browser then only counts the view and adds the requests. A token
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
  // The HTML holds the customer's orders: no cache may keep it.
  headers: () => ({ "Cache-Control": "private, no-store" }),
  loader: ({ params }) => readPage(params.token),
  staleTime: Number.POSITIVE_INFINITY,
  // React sends a large Suspense boundary hidden, for a script to reveal. Without a boundary
  // a long list of orders shows with no JavaScript too.
  wrapInSuspense: false,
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
        <StatusView token={token} />
        <footer className="text-muted-foreground border-t pt-4 text-xs leading-relaxed">
          Dates are estimates and can change. For anything else about your order, contact your
          R&amp;L Packaging representative.
        </footer>
      </main>
    </div>
  );
}

/**
 * What to show: what came in the HTML, or, when the server couldn't read the order in time,
 * what the browser gets when it asks once more itself.
 */
function useStatusPage(token: string): OrderStatusPage {
  const loaded = Route.useLoaderData();
  const [again, setAgain] = useState<OrderStatusPage>();
  useEffect(() => {
    if (loaded.state !== "unavailable") return;
    let live = true;
    readPage(token).then((page) => live && setAgain(page));
    return () => {
      live = false;
    };
  }, [loaded, token]);
  return loaded.state === "unavailable" ? (again ?? loaded) : loaded;
}

function StatusView({ token }: { readonly token: string }) {
  const page = useStatusPage(token);
  const open = page.state === "open";
  // A view is the page shown by a browser. Email scanners and link previews fetch the HTML
  // without running this, so they are not counted.
  useEffect(() => {
    if (open) countOrderStatusPageView({ data: token }).catch(() => {});
  }, [open, token]);

  if (page.state === "invalid") return <NotValid />;
  if (page.state === "unavailable") return <Unavailable token={token} />;
  const { view } = page;
  return (
    <div className="flex flex-col gap-6">
      {view.orders.length === 0 ? (
        <Notice title="No open orders">There are no open orders to show right now.</Notice>
      ) : (
        view.orders.map((order) => <OrderCard key={order.orderNo} order={order} token={token} />)
      )}
      <p className="text-muted-foreground text-xs">As of {date(view.asOf)}.</p>
      {view.requests && <Requests token={token} />}
    </div>
  );
}

/** The requests, once the page runs: without JavaScript nothing pretends to be loading. */
function Requests({ token }: { readonly token: string }) {
  const [running, setRunning] = useState(false);
  useEffect(() => setRunning(true), []);
  return running ? <PortalRequests token={token} /> : null;
}

/** The server couldn't read the order. The link reloads the page, with or without JavaScript. */
function Unavailable({ token }: { readonly token: string }) {
  return (
    <Notice title="We couldn't load this page">
      Please check your connection and try again in a moment.{" "}
      <a className="text-foreground underline underline-offset-4" href={`/s/${token}`}>
        Try again
      </a>
    </Notice>
  );
}

function NotValid() {
  return (
    <Notice title="This link is no longer valid">
      It may have expired or been replaced. Please ask your R&amp;L Packaging representative for a
      new one.
    </Notice>
  );
}

function Notice({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="bg-card shadow-card rounded-xl p-6" role="status">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-muted-foreground mt-1 text-sm">{children}</p>
    </section>
  );
}

const progressLabel: Record<OrderProgress, string> = {
  received: "Order received",
  on_order: "On order",
  waiting_materials: "Waiting for materials",
  scheduled: "Scheduled",
  in_production: "In production",
  ready: "Ready to ship",
  part_shipped: "Part shipped",
  shipped: "Shipped",
};

const progressClass: Record<OrderProgress, string> = {
  received: "bg-muted text-muted-foreground",
  on_order: "bg-info-soft text-info-ink",
  waiting_materials: "bg-muted text-muted-foreground",
  scheduled: "bg-info-soft text-info-ink",
  in_production: "bg-info-soft text-info-ink",
  ready: "bg-brand-soft text-foreground",
  part_shipped: "bg-warning-soft text-warning-ink",
  shipped: "bg-success-soft text-success-ink",
};

function OrderCard({ order, token }: { readonly order: OrderStatusOrder; readonly token: string }) {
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
            <LineRow key={line.lineNo} line={line} token={token} />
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

/** One BOL's share of a line: when it left, and, once our driver delivered it, who signed. */
function Shipment({
  shipment: s,
  token,
}: {
  readonly shipment: OrderStatusLine["shipments"][number];
  readonly token: string;
}) {
  return (
    <li>
      Shipped {qty(s.quantity)} on {date(s.date)}, BOL{" "}
      <span className="font-mono">{s.despatchNo}</span>
      {(s.carrier || s.proNumber) && (
        <>
          , by {s.carrier || "carrier"}
          {s.proNumber && (
            <>
              , PRO <span className="font-mono">{s.proNumber}</span>
            </>
          )}
        </>
      )}
      {s.deliveredOn && (
        <>
          . Delivered {date(s.deliveredOn)}
          {s.receivedBy && `, signed for by ${s.receivedBy}`}
        </>
      )}
      {s.hasProof && (
        <>
          {" "}
          <a
            className="text-foreground underline underline-offset-4"
            href={`/s/${token}/proof/${s.despatchNo}`}
            target="_blank"
            rel="noreferrer"
          >
            Proof of delivery
          </a>
        </>
      )}
    </li>
  );
}

function LineRow({ line, token }: { readonly line: OrderStatusLine; readonly token: string }) {
  const next = line.callOffs.find((c) => c.progress !== "shipped");
  return (
    <li className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{line.description || `Item ${line.lineNo}`}</span>
          <ProgressPill progress={line.progress} />
        </div>
        {line.customerPartNo && (
          <p className="text-muted-foreground text-sm">
            Your part no. <span className="text-foreground">{line.customerPartNo}</span>
          </p>
        )}
        <p className="text-muted-foreground text-sm tabular">
          {qty(line.despatchedQty)} of {qty(line.quantity)} shipped
          {line.progress === "shipped" &&
            line.despatchedQty < line.quantity &&
            ", and no more to come"}
        </p>
        {line.shipments.length > 0 && (
          <ul className="text-muted-foreground text-xs" aria-label="Shipments">
            {line.shipments.map((s) => (
              <Shipment key={s.despatchNo} shipment={s} token={token} />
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
