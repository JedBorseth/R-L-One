import { useAtomValue } from "@effect/atom-react";
import { DeliveryKind, type WorkQueues } from "@rl-one/domain";
import { Link, type LinkProps } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowRightIcon,
  BanknoteIcon,
  BookCheckIcon,
  CalendarX2Icon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  ClockAlertIcon,
  ContactRoundIcon,
  CylinderIcon,
  DropletIcon,
  DropletOffIcon,
  FactoryIcon,
  FileCheckIcon,
  FileClockIcon,
  FileMinusIcon,
  FileSignatureIcon,
  FlaskConicalIcon,
  InboxIcon,
  LayersIcon,
  type LucideIcon,
  MailCheckIcon,
  MessageSquareWarningIcon,
  PackageCheckIcon,
  PackageOpenIcon,
  PackageXIcon,
  PrinterIcon,
  ReceiptTextIcon,
  RouteOffIcon,
  ScissorsIcon,
  SendIcon,
  ShoppingBagIcon,
  SplitIcon,
  TimerOffIcon,
  TriangleAlertIcon,
  TrophyIcon,
  TruckIcon,
  UndoIcon,
  WrenchIcon,
} from "lucide-react";
import { Panel } from "@/components/app/page";
import { Skeleton } from "@/components/ui/skeleton";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { workQueuesQuery } from "@/rpc/queues";

interface Queue {
  readonly key: keyof WorkQueues;
  readonly label: string;
  readonly detail: string;
  readonly icon: LucideIcon;
  readonly link: LinkProps;
}

/**
 * Every queue a dashboard can show (`DASHBOARDS` picks which, and in what order). `email` is
 * the signed-in user's, whose CRM tasks "My follow-ups due" opens.
 */
const queues = (today: string, email: string): ReadonlyArray<Queue> => [
  {
    key: "floorProblemsOpen",
    label: "Shop floor problems",
    detail: "reported from the tablets, not fixed",
    icon: TriangleAlertIcon,
    link: { to: "/floor-problems" },
  },
  {
    key: "customerRequests",
    label: "Customer requests",
    detail: "quotes and orders asked for",
    icon: InboxIcon,
    link: { to: "/customer-requests", search: { status: "new" } },
  },
  {
    key: "quoteRequestsToPrice",
    label: "Quote requests to price",
    detail: "no quote sent for them yet",
    icon: ClipboardListIcon,
    link: { to: "/quote-requests" },
  },
  {
    key: "quoteRequestsLate",
    label: "Quote requests late",
    detail: "past the day the price was due",
    icon: ClockAlertIcon,
    link: { to: "/quote-requests", search: { late: true } },
  },
  {
    key: "quotesToApprove",
    label: "Quotes to approve",
    detail: "waiting for your approval",
    icon: FileSignatureIcon,
    link: { to: "/quotes", search: { tab: "approval" } },
  },
  {
    key: "quotesToConvert",
    label: "Quotes to convert",
    detail: "won, waiting for an item and order",
    icon: TrophyIcon,
    link: { to: "/quotes", search: { tab: "convert" } },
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
    link: { to: "/orders", search: { view: "acknowledge", rep: "all" } },
  },
  {
    key: "jobsNeedingBoard",
    label: "Jobs needing board",
    detail: "to order, or short of it",
    icon: LayersIcon,
    link: { to: "/board-to-order" },
  },
  {
    key: "stockBoardToReorder",
    label: "Stock board below min",
    detail: "sheet sizes to re-order",
    icon: LayersIcon,
    link: { to: "/stock/board", search: { reorder: true } },
  },
  {
    key: "rollStockToOrder",
    label: "Roll stock to order",
    detail: "widths below min or short for jobs",
    icon: CylinderIcon,
    link: { to: "/stock/rolls-to-order" },
  },
  {
    key: "inkToOrder",
    label: "Ink to order",
    detail: "inks short for open jobs",
    icon: DropletOffIcon,
    link: { to: "/stock/ink-to-order" },
  },
  {
    key: "inkBelowMinimum",
    label: "Ink below minimum",
    detail: "stock ink to re-order",
    icon: DropletIcon,
    link: { to: "/stock/ink-to-order" },
  },
  {
    key: "stockBoardOrdersToPrint",
    label: "Stock board orders to print",
    detail: "raised, not printed or sent",
    icon: PrinterIcon,
    link: { to: "/purchasing/board-orders", search: { tab: "stock" } },
  },
  {
    key: "jobBoardOrdersToPrint",
    label: "Job board orders to print",
    detail: "raised, not printed or sent",
    icon: PrinterIcon,
    link: { to: "/purchasing/board-orders", search: { tab: "job" } },
  },
  {
    key: "boardDecisionsAwaiting",
    label: "Board decisions",
    detail: "stock sheets or order: yours to decide",
    icon: SplitIcon,
    link: { to: "/board-decisions", search: { view: "decide" } },
  },
  {
    key: "boardDecisionsToProcess",
    label: "Board decisions to process",
    detail: "decided: raise the PO or print",
    icon: ClipboardCheckIcon,
    link: { to: "/board-decisions", search: { view: "process" } },
  },
  {
    key: "boardDecisionsReturned",
    label: "Board decisions sent back",
    detail: "the decider has a question",
    icon: UndoIcon,
    link: { to: "/board-decisions", search: { view: "returned" } },
  },
  {
    key: "boughtInToOrder",
    label: "Bought-in lines to order",
    detail: "order lines bought from suppliers",
    icon: ShoppingBagIcon,
    link: { to: "/board-to-order", hash: "bought-in" },
  },
  {
    key: "toolingToOrder",
    label: "Tooling to order",
    detail: "new dies and plates won quotes need",
    icon: ScissorsIcon,
    link: { to: "/tooling/to-order" },
  },
  {
    key: "toolingPosNotSent",
    label: "Tooling POs not sent",
    detail: "dies and plates not sent to the maker",
    icon: SendIcon,
    link: {
      to: "/purchasing",
      search: { f: "type:tooling;status:open,part_received;sent:not_sent" },
    },
  },
  {
    key: "toolingToRepair",
    label: "Tooling to repair",
    detail: "dies and plates needing repair that orders need",
    icon: WrenchIcon,
    link: { to: "/tooling/to-order", search: { state: "repairs" } },
  },
  {
    key: "sundryPosNotSent",
    label: "Sundry POs not sent",
    detail: "raised, not marked as sent",
    icon: SendIcon,
    link: {
      to: "/purchasing",
      search: { f: "type:sundry;status:open,part_received;sent:not_sent" },
    },
  },
  {
    key: "latePurchaseOrderLines",
    label: "PO lines overdue",
    detail: "expected before today, not received",
    icon: TimerOffIcon,
    link: { to: "/purchasing/chase", search: { days: 0 } },
  },
  {
    key: "boardToIssue",
    label: "Board in, not issued",
    detail: "pallets of board waiting for their job",
    icon: PackageOpenIcon,
    link: { to: "/stock/pallets", search: { boardToIssue: true } },
  },
  {
    key: "jobsToBookToStock",
    label: "Jobs to book to stock",
    detail: "made, not all in stock yet",
    icon: FactoryIcon,
    link: { to: "/production", search: { list: "to-stock" } },
  },
  {
    key: "linesReadyToShip",
    label: "Lines ready to ship",
    detail: "with stock, each call-off its own line",
    icon: TruckIcon,
    link: { to: "/despatch" },
  },
  {
    key: "despatchesMissingProof",
    label: "Proofs of delivery missing",
    detail: "shipped, not signed for",
    icon: ClipboardCheckIcon,
    link: { to: "/despatches", search: { proof: "missing" } },
  },
  {
    key: "deliveriesWithProblem",
    label: "Deliveries with a problem",
    detail: "short, damaged or refused, not dealt with",
    icon: PackageXIcon,
    link: { to: "/despatches", search: { problem: "open" } },
  },
  {
    key: "ordersToPrepay",
    label: "Orders waiting for payment",
    detail: "can't ship until it is recorded",
    icon: BanknoteIcon,
    link: { to: "/orders", search: { f: "priceFlags:unpaid", rep: "all" } },
  },
  {
    key: "returnsToCredit",
    label: "Returns to credit",
    detail: "goods back, no credit note yet",
    icon: UndoIcon,
    link: { to: "/returns", search: { credited: "no" } },
  },
  {
    key: "palletsToCredit",
    label: "Collected pallets to credit",
    detail: "BOLs with empty pallets brought back",
    icon: PackageOpenIcon,
    link: { to: "/finance/pallets" },
  },
  {
    key: "pickupsWaiting",
    label: "Pickups waiting",
    detail: "ready, not collected",
    icon: PackageOpenIcon,
    link: { to: "/despatches", search: { pickup: "waiting" } },
  },
  {
    key: "myCrmTasksDue",
    label: "My follow-ups due",
    detail: "CRM tasks due today or overdue",
    icon: ContactRoundIcon,
    link: { to: "/crm", search: { assignedTo: email, dueTo: today } },
  },
  {
    key: "quotesAwaitingReply",
    label: "Quotes out",
    detail: "sent, waiting for the customer",
    icon: FileClockIcon,
    link: { to: "/quotes", search: { tab: "sent" } },
  },
  {
    key: "samplesToMake",
    label: "Samples to make",
    detail: "asked for, no job yet",
    icon: FlaskConicalIcon,
    link: { to: "/samples", search: { status: "pending", making: "to_make" } },
  },
  {
    key: "samplesToSend",
    label: "Samples to send",
    detail: "made, not sent to the customer",
    icon: FlaskConicalIcon,
    link: { to: "/samples", search: { status: "pending", making: "made" } },
  },
  {
    key: "samplesAwaitingReply",
    label: "Samples out",
    detail: "sent, waiting for the customer's verdict",
    icon: FlaskConicalIcon,
    link: { to: "/samples", search: { status: "pending", making: "sent" } },
  },
  {
    key: "planArrears",
    label: "Overdue steps",
    detail: "steps planned before today, not done",
    icon: CalendarX2Icon,
    link: { to: "/planning", search: { overdue: true } },
  },
  {
    key: "jobsWithoutRoute",
    label: "Jobs with no route",
    detail: "on no machine's plan",
    icon: RouteOffIcon,
    link: { to: "/planning", hash: "no-route" },
  },
  {
    key: "goodsDueToday",
    label: "Goods due in today",
    detail: "PO lines expected today",
    icon: PackageCheckIcon,
    link: {
      to: "/expected-deliveries",
      search: { kinds: DeliveryKind.literals.join(","), day: today },
    },
  },
  {
    key: "supplierFollowUps",
    label: "Supplier follow-ups",
    detail: "raised at goods in, not cleared",
    icon: MessageSquareWarningIcon,
    link: { to: "/goods-in", hash: "follow-ups" },
  },
  {
    key: "tripsToday",
    label: "Trips today",
    detail: "planned or on the road",
    icon: TruckIcon,
    link: { to: "/trips", search: { date: today } },
  },
  {
    key: "invoicesToIssue",
    label: "Invoices to issue",
    detail: "raised, not issued yet",
    icon: SendIcon,
    link: { to: "/invoices", search: { view: "issue" } },
  },
  {
    key: "invoicesToPost",
    label: "Invoices to post",
    detail: "issued, not in QuickBooks yet",
    icon: ReceiptTextIcon,
    link: { to: "/invoices", search: { view: "post" } },
  },
  {
    key: "billedNotShipped",
    label: "Billed, not shipped",
    detail: "goods or deposits to credit on closed orders",
    icon: FileMinusIcon,
    link: { to: "/invoices", hash: "billed-not-shipped" },
  },
  {
    key: "supplierInvoicesToPost",
    label: "Supplier invoices to post",
    detail: "entered, not posted yet",
    icon: BookCheckIcon,
    link: { to: "/supplier-invoices", search: { status: "entered" } },
  },
];

/**
 * "Whose turn is it" (docs/quote-to-invoice-gaps.md, "Across every step"): how many things
 * wait at each queue of the dashboard (`keys`) that this user acts on, each opening the list
 * behind it. The server leaves out the queues a user does not act on, so each person sees
 * only their own; the panel is hidden when there are none.
 */
export function WorkQueuesPanel({
  today,
  email,
  keys,
  description = "Work at each hand-off from quote to invoice",
}: {
  readonly today: string;
  /** The signed-in user's. */
  readonly email: string;
  /** The queues to show, in order. */
  readonly keys: ReadonlyArray<keyof WorkQueues>;
  readonly description?: string;
}) {
  const result = useAtomValue(workQueuesQuery(today));
  if (AsyncResult.isFailure(result)) return null;
  const counts = AsyncResult.isSuccess(result) ? result.value : undefined;
  const all = queues(today, email);
  const mine = keys
    .map((key) => all.find((q) => q.key === key))
    .filter((q): q is Queue => q !== undefined)
    .filter((q) => counts === undefined || counts[q.key] !== null);
  if (counts !== undefined && mine.length === 0) return null;
  return (
    <Panel title="Waiting on you" description={description}>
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
        {/* Labels wrap: five across at 1440 wide is too narrow for "Orders to acknowledge". */}
        <span className="block text-sm leading-snug font-medium">{queue.label}</span>
        <span className="text-muted-foreground block text-xs">{queue.detail}</span>
      </span>
    </Link>
  );
}
