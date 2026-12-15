import { useAtomValue } from "@effect/atom-react";
import type { WorkQueues } from "@rl-one/domain";
import { Link, type LinkProps } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowRightIcon,
  ClipboardCheckIcon,
  FactoryIcon,
  FileCheckIcon,
  FileSignatureIcon,
  InboxIcon,
  LayersIcon,
  type LucideIcon,
  MailCheckIcon,
  PackageOpenIcon,
  ShoppingBagIcon,
  TimerOffIcon,
  TruckIcon,
} from "lucide-react";
import { Panel } from "@/components/app/page";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { workQueuesQuery } from "@/rpc/queues";

interface Queue {
  readonly key: keyof WorkQueues;
  readonly label: string;
  readonly detail: string;
  readonly icon: LucideIcon;
  readonly link: LinkProps;
}

/** Every hand-off from quote to invoice, in the order a job meets them. */
const queues = (today: string): ReadonlyArray<Queue> => [
  {
    key: "customerRequests",
    label: "Customer requests",
    detail: "quotes and orders asked for",
    icon: InboxIcon,
    link: { to: "/customer-requests", search: { status: "new" } },
  },
  {
    key: "quotesToApprove",
    label: "Quotes to approve",
    detail: "waiting for your approval",
    icon: FileSignatureIcon,
    link: { to: "/quotes", search: { tab: "approval" } },
  },
  {
    key: "specsToApprove",
    label: "Items to approve",
    detail: "pending or unapproved",
    icon: FileCheckIcon,
    link: { to: "/specs", search: { status: "awaiting" } },
  },
  {
    key: "ordersToAcknowledge",
    label: "Orders to acknowledge",
    detail: "not sent, or changed since",
    icon: MailCheckIcon,
    link: { to: "/orders", search: { view: "acknowledge" } },
  },
  {
    key: "jobsNeedingBoard",
    label: "Jobs needing board",
    detail: "no board ordered yet",
    icon: LayersIcon,
    link: { to: "/board-to-order" },
  },
  {
    key: "boughtInToOrder",
    label: "Bought-in lines to order",
    detail: "order lines bought from suppliers",
    icon: ShoppingBagIcon,
    link: { to: "/board-to-order", hash: "bought-in" },
  },
  {
    key: "latePurchaseOrderLines",
    label: "PO lines overdue",
    detail: "due date passed, not received",
    icon: TimerOffIcon,
    link: { to: "/po-lines", search: { dueTo: addDays(today, -1) } },
  },
  {
    key: "boardToIssue",
    label: "Board in, not issued",
    detail: "jobs with board waiting for them",
    icon: PackageOpenIcon,
    link: { to: "/stock/pallets", search: { boardToIssue: true } },
  },
  {
    key: "jobsToBookToStock",
    label: "Jobs to book to stock",
    detail: "finished, nothing in stock yet",
    icon: FactoryIcon,
    link: { to: "/production", search: { list: "to-stock" } },
  },
  {
    key: "linesReadyToShip",
    label: "Lines ready to ship",
    detail: "open order lines with stock",
    icon: TruckIcon,
    link: { to: "/despatch" },
  },
  {
    key: "despatchesMissingProof",
    label: "Proofs of delivery missing",
    detail: "despatched, not signed for",
    icon: ClipboardCheckIcon,
    link: { to: "/despatches", search: { proof: "missing" } },
  },
];

/**
 * "Whose turn is it" (docs/quote-to-invoice-gaps.md, "Across every step"): how many things
 * wait at each hand-off this user acts on, each opening the list behind it. The server leaves
 * out the queues a user does not act on, so each person sees only their own; the panel is
 * hidden when there are none.
 */
export function WorkQueuesPanel({ today }: { readonly today: string }) {
  const result = useAtomValue(workQueuesQuery(today));
  if (AsyncResult.isFailure(result)) return null;
  const counts = AsyncResult.isSuccess(result) ? result.value : undefined;
  const mine = queues(today).filter((q) => counts === undefined || counts[q.key] !== null);
  if (counts !== undefined && mine.length === 0) return null;
  return (
    <Panel title="Waiting on you" description="Work at each hand-off from quote to invoice">
      {counts === undefined ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[72px] rounded-lg" />
          ))}
        </div>
      ) : (
        <ul
          aria-label="Waiting on you"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
        >
          {mine.map((q) => (
            <li key={q.key}>
              <QueueLink queue={q} count={counts[q.key] ?? 0} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function QueueLink({ queue, count }: { readonly queue: Queue; readonly count: number }) {
  const Icon = queue.icon;
  return (
    <Link
      {...queue.link}
      aria-label={`${queue.label}: ${formatInteger(count)}`}
      className="hover:bg-muted/60 group flex h-full items-start gap-3 rounded-lg border p-3 transition-colors"
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-lg",
          count > 0 ? "bg-warning-soft text-warning-ink" : "bg-muted text-muted-foreground",
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span
            className={cn(
              "text-xl font-semibold tracking-tight tabular",
              count === 0 && "text-muted-foreground",
            )}
          >
            {formatInteger(count)}
          </span>
          <ArrowRightIcon className="text-muted-foreground size-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
        </span>
        <span className="block truncate text-sm font-medium">{queue.label}</span>
        <span className="text-muted-foreground block truncate text-xs">{queue.detail}</span>
      </span>
    </Link>
  );
}
