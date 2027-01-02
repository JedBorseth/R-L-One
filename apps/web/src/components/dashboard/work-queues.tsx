import { useAtomValue } from "@effect/atom-react";
import { DeliveryKind, type WorkQueues } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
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
import type { ComponentProps } from "react";
import { Panel } from "@/components/app/page";
import { loaded, QueueTile } from "@/components/dashboard/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { workQueuesQuery } from "@/rpc/queues";

type Queue = Pick<ComponentProps<typeof QueueTile>, "label" | "detail" | "icon" | "link">;

/**
 * Every queue a dashboard can show (`DASHBOARDS` picks which, and in what order). `email` is
 * the signed-in user's, whose CRM tasks "My follow-ups due" opens.
 */
const queues = (today: string, email: string): Record<keyof WorkQueues, Queue> => ({
  floorProblemsOpen: {
    label: "Shop floor problems",
    detail: "reported from the tablets, not fixed",
    icon: TriangleAlertIcon,
    link: { to: "/floor-problems" },
  },
  customerRequests: {
    label: "Customer requests",
    detail: "quotes and orders asked for",
    icon: InboxIcon,
    link: { to: "/customer-requests", search: { status: "new" } },
  },
  quoteRequestsToPrice: {
    label: "Quote requests to price",
    detail: "no quote sent for them yet",
    icon: ClipboardListIcon,
    link: { to: "/quote-requests" },
  },
  quoteRequestsLate: {
    label: "Quote requests late",
    detail: "past the day the price was due",
    icon: ClockAlertIcon,
    link: { to: "/quote-requests", search: { late: true } },
  },
  quotesToApprove: {
    label: "Quotes to approve",
    detail: "waiting for your approval",
    icon: FileSignatureIcon,
    link: { to: "/quotes", search: { tab: "approval" } },
  },
  quotesToConvert: {
    label: "Quotes to convert",
    detail: "won, waiting for an item and order",
    icon: TrophyIcon,
    link: { to: "/quotes", search: { tab: "convert" } },
  },
  specsToApprove: {
    label: "Items to approve",
    detail: "pending or unapproved",
    icon: FileCheckIcon,
    link: { to: "/specs", search: { status: "awaiting" } },
  },
  ordersToAcknowledge: {
    label: "Orders to acknowledge",
    detail: "not sent, or changed since",
    icon: MailCheckIcon,
    link: { to: "/orders", search: { view: "acknowledge", rep: "all" } },
  },
  jobsNeedingBoard: {
    label: "Jobs needing board",
    detail: "to order, or short of it",
    icon: LayersIcon,
    link: { to: "/board-to-order" },
  },
  stockBoardToReorder: {
    label: "Stock board below min",
    detail: "sheet sizes to re-order",
    icon: LayersIcon,
    link: { to: "/stock/board", search: { reorder: true } },
  },
  rollStockToOrder: {
    label: "Roll stock to order",
    detail: "widths below min or short for jobs",
    icon: CylinderIcon,
    link: { to: "/stock/rolls-to-order" },
  },
  inkToOrder: {
    label: "Ink to order",
    detail: "inks short for open jobs",
    icon: DropletOffIcon,
    link: { to: "/stock/ink-to-order" },
  },
  inkBelowMinimum: {
    label: "Ink below minimum",
    detail: "stock ink to re-order",
    icon: DropletIcon,
    link: { to: "/stock/ink-to-order" },
  },
  stockBoardOrdersToPrint: {
    label: "Stock board orders to print",
    detail: "raised, not printed or sent",
    icon: PrinterIcon,
    link: { to: "/purchasing/board-orders", search: { tab: "stock" } },
  },
  jobBoardOrdersToPrint: {
    label: "Job board orders to print",
    detail: "raised, not printed or sent",
    icon: PrinterIcon,
    link: { to: "/purchasing/board-orders", search: { tab: "job" } },
  },
  boardDecisionsAwaiting: {
    label: "Board decisions",
    detail: "stock sheets or order: yours to decide",
    icon: SplitIcon,
    link: { to: "/board-decisions", search: { view: "decide" } },
  },
  boardDecisionsToProcess: {
    label: "Board decisions to process",
    detail: "decided: raise the PO or print",
    icon: ClipboardCheckIcon,
    link: { to: "/board-decisions", search: { view: "process" } },
  },
  boardDecisionsReturned: {
    label: "Board decisions sent back",
    detail: "the decider has a question",
    icon: UndoIcon,
    link: { to: "/board-decisions", search: { view: "returned" } },
  },
  boughtInToOrder: {
    label: "Bought-in lines to order",
    detail: "order lines bought from suppliers",
    icon: ShoppingBagIcon,
    link: { to: "/board-to-order", hash: "bought-in" },
  },
  toolingToOrder: {
    label: "Tooling to order",
    detail: "new dies and plates won quotes need",
    icon: ScissorsIcon,
    link: { to: "/tooling/to-order" },
  },
  toolingPosNotSent: {
    label: "Tooling POs not sent",
    detail: "dies and plates not sent to the maker",
    icon: SendIcon,
    link: {
      to: "/purchasing",
      search: { f: "type:tooling;status:open,part_received;sent:not_sent" },
    },
  },
  toolingToRepair: {
    label: "Tooling to repair",
    detail: "dies and plates needing repair that orders need",
    icon: WrenchIcon,
    link: { to: "/tooling/to-order", search: { state: "repairs" } },
  },
  sundryPosNotSent: {
    label: "Sundry POs not sent",
    detail: "raised, not marked as sent",
    icon: SendIcon,
    link: {
      to: "/purchasing",
      search: { f: "type:sundry;status:open,part_received;sent:not_sent" },
    },
  },
  latePurchaseOrderLines: {
    label: "PO lines overdue",
    detail: "expected before today, not received",
    icon: TimerOffIcon,
    link: { to: "/purchasing/chase", search: { days: 0 } },
  },
  boardToIssue: {
    label: "Board in, not issued",
    detail: "pallets of board waiting for their job",
    icon: PackageOpenIcon,
    link: { to: "/stock/pallets", search: { boardToIssue: true } },
  },
  jobsToBookToStock: {
    label: "Jobs to book to stock",
    detail: "made, not all in stock yet",
    icon: FactoryIcon,
    link: { to: "/production", search: { list: "to-stock" } },
  },
  linesReadyToShip: {
    label: "Lines ready to ship",
    detail: "with stock, each call-off its own line",
    icon: TruckIcon,
    link: { to: "/despatch" },
  },
  despatchesMissingProof: {
    label: "Proofs of delivery missing",
    detail: "shipped, not signed for",
    icon: ClipboardCheckIcon,
    link: { to: "/despatches", search: { proof: "missing" } },
  },
  deliveriesWithProblem: {
    label: "Deliveries with a problem",
    detail: "short, damaged or refused, not dealt with",
    icon: PackageXIcon,
    link: { to: "/despatches", search: { problem: "open" } },
  },
  ordersToPrepay: {
    label: "Orders waiting for payment",
    detail: "can't ship until it is recorded",
    icon: BanknoteIcon,
    link: { to: "/orders", search: { f: "priceFlags:unpaid", rep: "all" } },
  },
  returnsToCredit: {
    label: "Returns to credit",
    detail: "goods back, no credit note yet",
    icon: UndoIcon,
    link: { to: "/returns", search: { credited: "no" } },
  },
  palletsToCredit: {
    label: "Collected pallets to credit",
    detail: "BOLs with empty pallets brought back",
    icon: PackageOpenIcon,
    link: { to: "/finance/pallets" },
  },
  pickupsWaiting: {
    label: "Pickups waiting",
    detail: "ready, not collected",
    icon: PackageOpenIcon,
    link: { to: "/despatches", search: { pickup: "waiting" } },
  },
  myCrmTasksDue: {
    label: "My follow-ups due",
    detail: "CRM tasks due today or overdue",
    icon: ContactRoundIcon,
    link: { to: "/crm", search: { assignedTo: email, dueTo: today } },
  },
  quotesAwaitingReply: {
    label: "Quotes out",
    detail: "sent, waiting for the customer",
    icon: FileClockIcon,
    link: { to: "/quotes", search: { tab: "sent" } },
  },
  samplesToMake: {
    label: "Samples to make",
    detail: "asked for, no job yet",
    icon: FlaskConicalIcon,
    link: { to: "/samples", search: { status: "pending", making: "to_make" } },
  },
  samplesToSend: {
    label: "Samples to send",
    detail: "made, not sent to the customer",
    icon: FlaskConicalIcon,
    link: { to: "/samples", search: { status: "pending", making: "made" } },
  },
  samplesAwaitingReply: {
    label: "Samples out",
    detail: "sent, waiting for the customer's verdict",
    icon: FlaskConicalIcon,
    link: { to: "/samples", search: { status: "pending", making: "sent" } },
  },
  planArrears: {
    label: "Overdue steps",
    detail: "steps planned before today, not done",
    icon: CalendarX2Icon,
    link: { to: "/planning", search: { overdue: true } },
  },
  jobsWithoutRoute: {
    label: "Jobs with no route",
    detail: "on no machine's plan",
    icon: RouteOffIcon,
    link: { to: "/planning", hash: "no-route" },
  },
  goodsDueToday: {
    label: "Goods due in today",
    detail: "PO lines expected today",
    icon: PackageCheckIcon,
    link: {
      to: "/expected-deliveries",
      search: { kinds: DeliveryKind.literals.join(","), day: today },
    },
  },
  supplierFollowUps: {
    label: "Supplier follow-ups",
    detail: "raised at goods in, not cleared",
    icon: MessageSquareWarningIcon,
    link: { to: "/goods-in", hash: "follow-ups" },
  },
  tripsToday: {
    label: "Trips today",
    detail: "planned or on the road",
    icon: TruckIcon,
    link: { to: "/trips", search: { date: today } },
  },
  invoicesToIssue: {
    label: "Invoices to issue",
    detail: "raised, not issued yet",
    icon: SendIcon,
    link: { to: "/invoices", search: { view: "issue" } },
  },
  invoicesToPost: {
    label: "Invoices to post",
    detail: "issued, not in QuickBooks yet",
    icon: ReceiptTextIcon,
    link: { to: "/invoices", search: { view: "post" } },
  },
  billedNotShipped: {
    label: "Billed, not shipped",
    detail: "goods or deposits to credit on closed orders",
    icon: FileMinusIcon,
    link: { to: "/invoices", hash: "billed-not-shipped" },
  },
  supplierInvoicesToPost: {
    label: "Supplier invoices to post",
    detail: "entered, not posted yet",
    icon: BookCheckIcon,
    link: { to: "/supplier-invoices", search: { status: "entered" } },
  },
});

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
  const counts = loaded(result);
  const all = queues(today, email);
  const mine = keys.filter((key) => counts === undefined || counts[key] !== null);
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
          {mine.map((key) => (
            <QueueTile key={key} {...all[key]} count={counts[key] ?? 0} />
          ))}
        </ul>
      )}
    </Panel>
  );
}
