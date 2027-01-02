import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardDecision,
  type BoardDecisionOptions,
  type BoardDecisionStatus,
  type BoardOtherComponent,
  type BoardProposal,
  bandPrice,
  blanksOnSheet,
  boardLineValue,
  boardMsf,
  boardOrderHints,
  canSendForBoardDecision,
  HOME_PRICE_CURRENCY,
  IsoDate,
  otherComponentName,
  partitionsOnSheet,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import {
  CircleAlertIcon,
  ClipboardListIcon,
  InfoIcon,
  LightbulbIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PrinterIcon,
  SendIcon,
  ShoppingCartIcon,
  SplitIcon,
  UndoIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Code, Panel, StatusBadge, type Tone } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { ByAt } from "@/components/data-table/by-at";
import { CustomerLink, JobLink, OrderRef, PurchaseOrderLink, SpecLink } from "@/components/links";
import { breakable, fillColumn, OneLine } from "@/components/one-line";
import { OrderJobSheetPanel } from "@/components/orders/line-jobs";
import { PriceInput } from "@/components/price-input";
import { describeFailure } from "@/components/production/status";
import { BoardPricesButton } from "@/components/purchasing/board-prices-button";
import { NameCell } from "@/components/purchasing/cells";
import { withMillScoresLabel } from "@/components/purchasing/mill-scores";
import {
  badPriceText,
  dayPassedText,
  isBadPrice,
  manyTimesText,
} from "@/components/purchasing/order-checks";
import {
  ProcessDecisionDialog,
  useAsksFirst,
  useProcessDecision,
} from "@/components/purchasing/process-decision";
import {
  ChosenStockSheet,
  type StockBoardJob,
  StockBoardPicker,
  type StockSheetUse,
  StockShortfall,
} from "@/components/purchasing/stock-board-picker";
import { supplierNote } from "@/components/purchasing/supplier-note";
import { Refusal } from "@/components/refusal";
import { lacksPieces } from "@/components/specs/item-gaps-note";
import { PartitionWorking } from "@/components/specs/spec-partition";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { date, dateTime, formatMoneyIn, formatNumber, moneyUnit, qty } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { cadTwin } from "@/lib/price-twin";
import { describePartNo, sheetSizeText } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  boardDecisionKeys,
  boardDecisionOptionsAtom,
  cancelBoardDecisionAtom,
  decideBoardSourcingAtom,
  jobBoardDecisionsAtom,
  returnBoardDecisionAtom,
  sendForBoardDecisionAtom,
} from "@/rpc/board-decisions";

/**
 * Board sourcing decisions (domain BoardDecision.ts): the office sends a job that needs board,
 * the decider chooses stock sheets or an order (or sends it back with a question), and the
 * office processes it: raises the board PO, or prints the job sheet with the stock sheet.
 */

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

const statusText: Record<BoardDecisionStatus, string> = {
  awaiting_decision: "Waiting for a decision",
  decided: "Decided, to process",
  returned: "Sent back to the office",
  processed: "Processed",
  cancelled: "Cancelled",
};

const statusTone: Record<BoardDecisionStatus, Tone> = {
  awaiting_decision: "warning",
  decided: "info",
  returned: "serious",
  processed: "success",
  cancelled: "neutral",
};

export function BoardDecisionStatusBadge({
  status,
  wrap = false,
}: {
  readonly status: BoardDecisionStatus;
  readonly wrap?: boolean;
}) {
  return (
    <StatusBadge tone={statusTone[status]} wrap={wrap}>
      {statusText[status]}
    </StatusBadge>
  );
}

/**
 * The decision in words, the sheet size first: "Stock sheets: 175 of 48 × 96 in, 4 up
 * (ECT 32 C-48x96)", "Order 350 sheets of 37.625 × 46 in, 2 up, from …".
 */
export const decisionText = (d: BoardDecision, currency = HOME_PRICE_CURRENCY): string => {
  const others = d.withOtherComponents ? "; its other components' board is ordered too" : "";
  const size =
    d.sheetDeckle16ths && d.sheetChop16ths
      ? `${sheetSizeText(d.sheetDeckle16ths, d.sheetChop16ths)}${d.numberUp ? `, ${d.numberUp} up` : ""}`
      : null;
  if (d.choice === "stock") {
    return size
      ? `Stock sheets: ${qty(d.sheets)} of ${size} (${d.stockPartNo})${others}`
      : `Stock sheets: ${qty(d.sheets)} of ${d.stockPartNo}${others}`;
  }
  if (d.choice === "order") {
    return `Order ${qty(d.sheets)} sheets${size ? ` of ${size},` : ""} from ${d.supplierName ?? d.supplierCode}${
      d.withMillScores ? "" : ", without mill scores"
    }${d.dueOn ? `, due ${date(d.dueOn)}` : ""}${d.pricePerMsf !== null ? ` at ${formatMoneyIn(d.pricePerMsf, currency)}/MSF` : ""}${others}`;
  }
  return "";
};

const actionText: Record<BoardDecision["events"][number]["action"], string> = {
  sent: "Sent for a decision",
  resent: "Sent again",
  decided: "Decided",
  returned: "Sent back to the office",
  processed: "Processed",
  cancelled: "Cancelled",
};

/** Who did what, and when, oldest first. */
export function BoardDecisionHistory({ decision }: { readonly decision: BoardDecision }) {
  return (
    <ol
      className="grid gap-1.5 text-sm"
      aria-label={`History of the board decision for job ${decision.woNo}`}
    >
      {decision.events.map((e, i) => (
        <li key={i} className="grid gap-0.5">
          <span>
            <span className="font-medium">{actionText[e.action]}</span>
            <span className="text-muted-foreground">
              {" "}
              · {e.byName ?? "RL One"} · {dateTime(e.at)}
            </span>
          </span>
          {e.summary && <span>{e.summary}</span>}
          {e.note && <span className="text-muted-foreground whitespace-pre-wrap">“{e.note}”</span>}
        </li>
      ))}
    </ol>
  );
}

/** Sheets covering the job already, in words; empty when none. */
const coverText = (d: BoardDecision) =>
  [
    d.boardOnOrder > 0 ? `${qty(d.boardOnOrder)} on order` : "",
    d.boardHeld > 0 ? `${qty(d.boardHeld)} held` : "",
    d.boardIssued > 0 ? `${qty(d.boardIssued)} issued` : "",
  ]
    .filter(Boolean)
    .join(", ");

/**
 * Whether the job's sheet (docket) is printed, so nobody has to ask. The decider doesn't wait for
 * it: a job on stock sheets prints them, so its sheet comes after the decision.
 */
function JobSheetState({ decision: d }: { readonly decision: BoardDecision }) {
  if (d.jobSheetPrintedAt !== null) return <>Printed {dateTime(d.jobSheetPrintedAt)}</>;
  if (d.jobSheetVoidNote !== "") {
    return (
      <>
        <span data-kept="" className="text-warning-ink font-medium">
          Reprint needed
        </span>{" "}
        <span className="text-muted-foreground">{d.jobSheetVoidNote}</span>
      </>
    );
  }
  return (
    <>
      <span data-kept="">Not printed yet</span>
      {d.status === "awaiting_decision" && (
        <span data-aside="note" className="text-muted-foreground">
          {" "}
          · not needed to decide the board
        </span>
      )}
    </>
  );
}

/** Whether a decision's job sheet is printed, in order: void first, then not printed. */
const jobSheetOrder = (d: BoardDecision) =>
  d.jobSheetPrintedAt !== null ? d.jobSheetPrintedAt.getTime() : d.jobSheetVoidNote ? 0 : 1;

/**
 * When a job's board is needed, the same on Board decisions and Board to order: marked an
 * estimate when nothing is planned and the order gave no board date.
 */
export function NeededBy({ on, estimated }: { readonly on: string; readonly estimated: boolean }) {
  return (
    <span data-testid="board-needed-by">
      {date(on)}
      {estimated && (
        <span
          className="text-muted-foreground"
          title="Nothing is planned for the job yet: worked out from the customer's due date, less the board lead days on Setup › Production calendar."
        >
          {" "}
          est.
        </span>
      )}
    </span>
  );
}

/**
 * The decider's questions and the office's answers on one decision, oldest first: each time
 * it was sent back, and the note the office sent it again with. Empty when it never came back.
 */
export const questionsAndAnswers = (d: BoardDecision) => {
  const first = d.events.findIndex((e) => e.action === "returned");
  if (first < 0) return [];
  return d.events
    .slice(first)
    .filter((e) => e.action === "returned" || e.action === "resent")
    .map((e) => ({
      ...e,
      kind: e.action === "returned" ? ("question" as const) : ("answer" as const),
    }));
};

/** The questions and answers on a decision (`questionsAndAnswers`), as a thread. */
export function BoardDecisionQuestions({ decision: d }: { readonly decision: BoardDecision }) {
  const thread = questionsAndAnswers(d);
  if (thread.length === 0) return null;
  return (
    <ol
      className="grid gap-1.5"
      aria-label={`Questions and answers on the board decision for job ${d.woNo}`}
    >
      {thread.map((e, i) => {
        const open = d.status === "returned" && i === thread.length - 1;
        return (
          <li key={i} className="grid gap-0.5">
            <span className="text-muted-foreground">
              {e.kind === "question" ? "Asked" : "Answered"} · {e.byName ?? "RL One"} ·{" "}
              {dateTime(e.at)}
            </span>
            <span
              className={cn(
                "whitespace-pre-wrap",
                open && "text-serious-ink font-medium",
                !e.note && "text-muted-foreground",
              )}
            >
              {e.note ? `“${e.note}”` : "Sent again with no answer"}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

type DecisionAction = "process" | "decide" | "sendBack" | "sendAgain" | "cancel" | "print";

/**
 * What the signed-in user can do next with a decision, the main thing first: raise the PO or
 * print the job sheet (purchasing), decide or send back (the decider), send again or cancel
 * (the office).
 */
function useDecisionActions() {
  const { user, canCall } = useAccess();
  const canDecide = canCall("decideBoardSourcing");
  const canProcess = canCall("processBoardDecision");
  const office = canSendForBoardDecision(user.permissions);
  return (d: BoardDecision): ReadonlyArray<DecisionAction> => {
    const undecided = d.status === "awaiting_decision" || d.status === "decided";
    return [
      ...(canProcess && d.status === "decided" ? ["process" as const] : []),
      ...(canDecide && undecided ? ["decide" as const, "sendBack" as const] : []),
      ...(office && d.status === "returned" ? ["sendAgain" as const] : []),
      ...(d.status === "processed" && d.choice === "stock" && d.jobStatus !== "cancelled"
        ? ["print" as const]
        : []),
      ...(office && (undecided || d.status === "returned") ? ["cancel" as const] : []),
    ];
  };
}

const actionLabel = (action: DecisionAction, d: BoardDecision) => {
  switch (action) {
    case "process":
      return d.choice === "order" ? "Raise board PO" : "Process and print";
    case "decide":
      return d.status === "decided" ? "Change decision" : "Decide";
    case "sendBack":
      return "Send back";
    case "sendAgain":
      return "Send again";
    case "print":
      return "Print job sheet";
    case "cancel":
      return "Cancel decision";
  }
};

function ActionIcon({
  action,
  decision: d,
}: {
  readonly action: DecisionAction;
  readonly decision: BoardDecision;
}) {
  switch (action) {
    case "process":
      return d.choice === "order" ? <ShoppingCartIcon /> : <PrinterIcon />;
    case "decide":
      return <SplitIcon />;
    case "sendBack":
      return <UndoIcon />;
    case "sendAgain":
      return <SendIcon />;
    case "print":
      return <PrinterIcon />;
    case "cancel":
      return <XIcon />;
  }
}

interface DecisionActing {
  /** Opens what the action asks, or does it when it asks nothing. */
  readonly act: (action: Exclude<DecisionAction, "print">, decision: BoardDecision) => void;
  /** The decision being processed without a question. */
  readonly busyId: number | null;
}

/**
 * Carries out decisions' actions, with their dialogs in one place above the list: a row leaves
 * its list as soon as somebody else decides, and a dialog of its own would go with it.
 * `decisions` are the ones on screen now, so an open dialog sees them change.
 */
function useDecisionActing(
  decisions: ReadonlyArray<BoardDecision>,
): DecisionActing & { readonly dialogs: ReactNode } {
  const [asking, setAsking] = useState<{
    readonly action: Exclude<DecisionAction, "print">;
    readonly decision: BoardDecision;
  } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const process = useProcessDecision();
  const asksFirst = useAsksFirst();
  const returnIt = useAtomSet(returnBoardDecisionAtom, { mode: "promiseExit" });
  const cancel = useAtomSet(cancelBoardDecisionAtom, { mode: "promiseExit" });

  const processNow = async (d: BoardDecision) => {
    setBusyId(d.id);
    const failed = await process(d);
    setBusyId(null);
    if (failed !== null) {
      toast.error("Couldn't process the board decision", { description: failed });
    }
  };
  const act: DecisionActing["act"] = (action, decision) => {
    if (action === "process" && !asksFirst(decision)) void processNow(decision);
    else setAsking({ action, decision });
  };

  const close = () => setAsking(null);
  const dialogs = () => {
    if (asking === null) return null;
    const d = decisions.find((x) => x.id === asking.decision.id) ?? asking.decision;
    switch (asking.action) {
      case "process":
        return (
          <ProcessDecisionDialog
            // Decided again meanwhile, it starts over on the new sheets.
            key={`${d.id} ${d.decidedAt?.getTime()}`}
            decision={d}
            changed={d.decidedAt?.getTime() !== asking.decision.decidedAt?.getTime()}
            onClose={close}
          />
        );
      case "decide":
        return <DecideDialog key={d.id} decisionId={d.id} woNo={d.woNo} onClose={close} />;
      case "sendAgain":
        return <AnswerBoardDecisionDialog decision={d} open onOpenChange={close} />;
      case "sendBack":
        return (
          <NoteDialog
            open
            onOpenChange={close}
            title={`Send job ${d.woNo} back to the office?`}
            description="Nothing is ordered while it is sent back. Say what you need to know, or why the board can't be decided yet: it shows on the office's dashboard, whoever sent the job is told, and the office answers and sends it again."
            noteLabel="Question or reason"
            required
            confirmLabel="Send back"
            onSubmit={(note) =>
              returnIt({ payload: { id: d.id, note }, reactivityKeys: boardDecisionKeys })
            }
            success={`Job ${d.woNo} sent back to the office`}
          />
        );
      case "cancel":
        return (
          <NoteDialog
            open
            onOpenChange={close}
            title={`Cancel the board decision for job ${d.woNo}?`}
            description="It leaves every queue. Nothing is ordered. Send the job again if it still needs a decision."
            noteLabel="Reason"
            confirmLabel="Cancel decision"
            destructive
            onSubmit={(note) =>
              cancel({
                payload: { id: d.id, ...(note ? { reason: note } : {}) },
                reactivityKeys: boardDecisionKeys,
              })
            }
            success={`Board decision for job ${d.woNo} cancelled`}
          />
        );
    }
  };
  return { act, busyId, dialogs: dialogs() };
}

function ActionButton({
  action,
  decision: d,
  acting,
  main,
  className,
}: {
  readonly action: DecisionAction;
  readonly decision: BoardDecision;
  readonly acting: DecisionActing;
  /** The main thing to do next. */
  readonly main: boolean;
  readonly className?: string | undefined;
}) {
  if (action === "print") {
    return (
      <Button size="sm" variant="outline" className={className} asChild>
        <Link to="/production/$woNo/print" params={{ woNo: String(d.woNo) }}>
          <PrinterIcon />
          {actionLabel(action, d)}
        </Link>
      </Button>
    );
  }
  const busy = action === "process" && acting.busyId === d.id;
  return (
    <Button
      size="sm"
      variant={main ? "default" : action === "cancel" ? "ghost" : "outline"}
      disabled={busy}
      className={className}
      onClick={() => acting.act(action, d)}
    >
      {busy ? (
        <Loader2Icon className="animate-spin" />
      ) : (
        action !== "decide" && <ActionIcon action={action} decision={d} />
      )}
      {actionLabel(action, d)}
    </Button>
  );
}

/** `decisionText`, its price in the supplier's currency. */
function DecisionText({ decision }: { readonly decision: BoardDecision }) {
  return decisionText(decision, useSupplierCurrency(decision.supplierCode)) || "—";
}

/** Who did something, and when: "Dana · 12/11/26 2:05 p.m.". */
const byAt = (name: string | null, at: Date | null) => `${name ?? "—"} · ${dateTime(at)}`;

/** One decision on its job's page, with what the signed-in user can do next and its history. */
function BoardDecisionCard({
  decision: d,
  acting,
}: {
  readonly decision: BoardDecision;
  readonly acting: DecisionActing;
}) {
  const actions = useDecisionActions()(d);
  const currency = useSupplierCurrency(d.supplierCode);
  return (
    <article
      className="grid gap-3"
      aria-label={`Board decision for job ${d.woNo}`}
      data-testid={`board-decision-${d.woNo}`}
    >
      <div>
        <BoardDecisionStatusBadge status={d.status} />
      </div>
      <dl className="grid gap-1.5 text-sm sm:grid-cols-[9rem_1fr]">
        <dt className="text-muted-foreground">Sent</dt>
        <dd>
          {byAt(d.sentByName, d.sentAt)}
          {d.sendNote && (
            <span className="text-muted-foreground block whitespace-pre-wrap">“{d.sendNote}”</span>
          )}
        </dd>
        {d.choice !== null && (
          <>
            <dt className="text-muted-foreground">Decision</dt>
            <dd>
              <span className="font-medium" data-testid={`decision-${d.woNo}`}>
                {decisionText(d, currency)}
              </span>
              <span className="text-muted-foreground block">
                {byAt(d.decidedByName, d.decidedAt)}
              </span>
              {d.decisionNote && (
                <span className="text-muted-foreground block whitespace-pre-wrap">
                  “{d.decisionNote}”
                </span>
              )}
            </dd>
          </>
        )}
        {d.status === "returned" && (
          <>
            <dt className="text-muted-foreground">Sent back</dt>
            <dd>
              <span className="text-serious-ink font-medium whitespace-pre-wrap">
                “{d.returnNote}”
              </span>
              <span className="text-muted-foreground block">
                {byAt(d.returnedByName, d.returnedAt)}
              </span>
            </dd>
          </>
        )}
        {questionsAndAnswers(d).length > (d.status === "returned" ? 1 : 0) && (
          <>
            <dt className="text-muted-foreground">Questions</dt>
            <dd>
              <BoardDecisionQuestions decision={d} />
            </dd>
          </>
        )}
        {(d.status === "processed" || d.status === "cancelled") && (
          <>
            <dt className="text-muted-foreground">{statusText[d.status]}</dt>
            <dd>
              <Outcome decision={d} />
            </dd>
          </>
        )}
      </dl>
      {actions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {actions.map((action, i) => (
            <ActionButton
              key={action}
              action={action}
              decision={d}
              acting={acting}
              main={i === 0}
            />
          ))}
        </div>
      )}
      <BoardDecisionHistory decision={d} />
    </article>
  );
}

/** What became of a decision processed or cancelled, who did it and when. */
function Outcome({ decision: d }: { readonly decision: BoardDecision }) {
  if (d.status === "processed") {
    return (
      <span>
        {d.poNo !== null ? (
          <>
            Board <PurchaseOrderLink poNo={d.poNo}>PO {d.poNo}</PurchaseOrderLink>
          </>
        ) : (
          "Job sheet with the stock sheet"
        )}
        <span data-aside="note" className="text-muted-foreground">
          {" "}
          · {byAt(d.processedByName, d.processedAt)}
        </span>
      </span>
    );
  }
  if (d.status === "cancelled") {
    return (
      <span>
        {d.cancelReason || "No reason given"}
        <span data-aside="note" className="text-muted-foreground">
          {" "}
          · {dateTime(d.cancelledAt)}
        </span>
      </span>
    );
  }
  return null;
}

/** What the office wrote when it sent the job, and the decider when they decided it. */
const notesOf = (d: BoardDecision) =>
  [
    { from: "Office", note: d.sendNote },
    { from: "Decider", note: d.decisionNote },
  ].filter(({ note }) => note !== "");

/**
 * Board decisions, one row each: the job and its order, when its board is needed, what was
 * decided and asked, and what the signed-in user can do next. A row opens to its history.
 */
export function BoardDecisionTable({
  decisions,
  label,
  withStatus,
  empty,
}: {
  readonly decisions: ReadonlyArray<BoardDecision>;
  readonly label: string;
  /** For a list of decisions in any state: what state each is in, and what became of it. */
  readonly withStatus: boolean;
  /** Shown for no decisions; an open dialog stays, though its row was the last. */
  readonly empty: ReactNode;
}) {
  const acting = useDecisionActing(decisions);
  const actionsOf = useDecisionActions();
  const { canCall } = useAccess();
  const [viewing, setViewing] = useState<BoardDecision | null>(null);
  // Read as production's when allowed, else as the order's.
  const asProduction = canCall("getJobSheet");
  const seesSheet = (d: BoardDecision) =>
    asProduction || (d.salesOrderNo !== null && canCall("getOrderJobSheet"));
  const some = (has: (d: BoardDecision) => boolean) => decisions.some(has);
  const decided = some((d) => d.choice !== null);
  const noted = some((d) => notesOf(d).length > 0 || questionsAndAnswers(d).length > 0);
  const columns: ReadonlyArray<Column<BoardDecision>> = [
    {
      header: "Job",
      cell: (d) => (
        <span className="font-medium">
          <JobLink woNo={d.woNo}>{d.woNo}</JobLink>
        </span>
      ),
      sort: (d) => d.woNo,
    },
    ...(withStatus
      ? [
          {
            header: "Status",
            manyLines: true,
            className: "min-w-26",
            cell: (d: BoardDecision) => <BoardDecisionStatusBadge status={d.status} wrap />,
            sort: (d: BoardDecision) => statusText[d.status],
          },
        ]
      : []),
    {
      header: "Order",
      priority: 2,
      manyLines: noted,
      cell: (d) =>
        d.salesOrderNo === null ? (
          <OneLine />
        ) : noted ? (
          // The number under the PO, in rows that are taller anyway: it leaves the notes room.
          <>
            {d.customerPo && (
              <OneLine className="max-w-32" text={`PO ${d.customerPo}`}>
                PO {d.customerPo}
              </OneLine>
            )}
            <OrderRef customerPo="" orderNo={d.salesOrderNo} lineNo={d.lineNo} />
          </>
        ) : (
          <OneLine
            text={orderText({
              customerPo: d.customerPo,
              orderNo: d.salesOrderNo,
              lineNo: d.lineNo,
            })}
            className="max-w-36"
          >
            <OrderRef customerPo={d.customerPo} orderNo={d.salesOrderNo} lineNo={d.lineNo} />
          </OneLine>
        ),
      sort: (d) => d.salesOrderNo,
    },
    {
      // Always there: a job's number alone says nothing of whose it is.
      header: "Customer",
      cell: (d) => (
        <NameCell text={d.customerName ?? d.customerCode ?? ""}>
          {d.customerCode && (
            <CustomerLink code={d.customerCode}>
              {breakable(d.customerName ?? d.customerCode)}
            </CustomerLink>
          )}
        </NameCell>
      ),
      sort: (d) => d.customerName ?? d.customerCode,
    },
    {
      header: "Item",
      priority: 2,
      cell: (d) => (d.specNo ? <SpecLink specNo={d.specNo} /> : <OneLine />),
      sort: (d) => d.specNo,
    },
    {
      header: "Description",
      priority: 3,
      className: fillColumn,
      cell: (d) => <OneLine fill text={d.description} />,
      sort: (d) => d.description,
    },
    {
      header: "Qty",
      priority: 1,
      numeric: true,
      cell: (d) => qty(d.jobQuantity),
      sort: (d) => d.jobQuantity,
    },
    {
      header: "Board",
      priority: 1,
      cell: (d) => (d.grade ? <Code>{d.grade}</Code> : <OneLine />),
      sort: (d) => d.grade,
    },
    ...(some((d) => coverText(d) !== "")
      ? [
          {
            header: "Already covered",
            priority: 1 as const,
            cell: (d: BoardDecision) => (
              <span className="text-warning-ink font-medium tabular">{coverText(d) || "—"}</span>
            ),
          },
        ]
      : []),
    {
      header: "Board needed by",
      // "est." goes under the date in the list of every state, which has the least room.
      manyLines: withStatus,
      cell: (d) => <NeededBy on={d.boardRequiredOn} estimated={d.boardRequiredEstimated} />,
      sort: (d) => d.boardRequiredOn,
    },
    {
      header: "Customer due",
      // The list of every state has its state too: the last column to go when there is no room.
      ...(withStatus ? { priority: 0 as const } : {}),
      cell: (d) => <span data-testid="customer-due">{date(d.customerDueOn)}</span>,
      sort: (d) => d.customerDueOn,
    },
    {
      header: "Sent",
      priority: 2,
      manyLines: decided,
      className: decided ? "min-[1440px]:min-w-34" : "",
      cell: (d) => <ByAt name={d.sentByName} at={d.sentAt} lines={decided} />,
      sort: (d) => d.sentAt,
    },
    ...(decided
      ? [
          {
            header: "Decision",
            // What the list is read for: the sheets, their size and who from, never cut short.
            manyLines: true,
            className: "min-w-48 min-[1440px]:min-w-56 min-[1800px]:min-w-52",
            cell: (d: BoardDecision) => (
              <span className="font-medium" data-testid={`decision-${d.woNo}`}>
                <DecisionText decision={d} />
              </span>
            ),
            sort: (d: BoardDecision) => decisionText(d),
          },
          {
            header: "Decided",
            priority: 2 as const,
            manyLines: true,
            className: "min-[1440px]:min-w-34",
            cell: (d: BoardDecision) =>
              d.decidedAt === null ? (
                <OneLine />
              ) : (
                <ByAt name={d.decidedByName} at={d.decidedAt} lines />
              ),
            sort: (d: BoardDecision) => d.decidedAt?.getTime(),
          },
        ]
      : []),
    {
      header: "Job sheet",
      manyLines: true,
      ...(withStatus ? { priority: 1 as const } : {}),
      cell: (d) => (
        <span data-testid={`job-sheet-${d.woNo}`}>
          <JobSheetState decision={d} />
        </span>
      ),
      sort: jobSheetOrder,
    },
    ...(noted
      ? [
          {
            header: "Notes and questions",
            // Why a job came back is what it is read for: in full, on as many lines as it takes.
            manyLines: true,
            className: "min-w-40 min-[1360px]:min-w-44",
            cell: (d: BoardDecision) =>
              notesOf(d).length === 0 && questionsAndAnswers(d).length === 0 ? (
                <OneLine />
              ) : (
                <div className="grid min-w-32 gap-1.5 py-1">
                  {notesOf(d).map(({ from, note }) => (
                    <div key={from} className="whitespace-pre-wrap">
                      <span className="text-muted-foreground">{from}:</span> “{note}”
                    </div>
                  ))}
                  <BoardDecisionQuestions decision={d} />
                </div>
              ),
          },
        ]
      : []),
    ...(withStatus && some((d) => d.status === "processed" || d.status === "cancelled")
      ? [
          {
            header: "Outcome",
            manyLines: decided,
            priority: 1 as const,
            cell: (d: BoardDecision) => <Outcome decision={d} />,
          },
        ]
      : []),
    {
      header: "",
      manyLines: true,
      cell: (d) => (
        <RowActions
          decision={d}
          actions={actionsOf(d)}
          acting={acting}
          onViewSheet={seesSheet(d) ? () => setViewing(d) : undefined}
        />
      ),
    },
  ];
  return (
    <>
      {decisions.length === 0 ? (
        empty
      ) : (
        <DataTable
          rows={decisions}
          columns={columns}
          rowKey={(d) => d.id}
          label={label}
          rowProps={(d) => ({
            "aria-label": `Board decision for job ${d.woNo}`,
            "data-testid": `board-decision-${d.woNo}`,
          })}
          expand={{
            label: (d) => `History of job ${d.woNo}`,
            detail: (d) => (d.events.length > 0 ? <BoardDecisionHistory decision={d} /> : null),
          }}
        />
      )}
      {acting.dialogs}
      <OrderJobSheetPanel
        orderNo={asProduction ? null : (viewing?.salesOrderNo ?? null)}
        woNo={viewing?.woNo ?? null}
        onOpenChange={(open) => !open && setViewing(null)}
      />
    </>
  );
}

/** A long button's words on two lines, where the table has no room to spare for them on one. */
const twoLineButton =
  "in-data-fit-tight:max-[1600px]:h-auto in-data-fit-tight:max-[1600px]:min-h-(--control-h-sm) in-data-fit-tight:max-[1600px]:min-w-28 in-data-fit-tight:max-[1600px]:shrink in-data-fit-tight:max-[1600px]:py-1 in-data-fit-tight:max-[1600px]:leading-tight in-data-fit-tight:max-[1600px]:whitespace-normal";

/** The job sheet to look at, the main thing to do next as a button, and the rest in a menu. */
function RowActions({
  decision: d,
  actions,
  acting,
  onViewSheet,
}: {
  readonly decision: BoardDecision;
  readonly actions: ReadonlyArray<DecisionAction>;
  readonly acting: DecisionActing;
  /** Left out for staff who may not see the job sheet. */
  readonly onViewSheet: (() => void) | undefined;
}) {
  const [main, ...rest] = actions;
  return (
    <span className="flex items-center justify-end gap-1">
      {onViewSheet && (
        <Button
          variant="ghost"
          size="icon-sm"
          title="View job sheet"
          aria-label="View job sheet"
          onClick={onViewSheet}
        >
          <ClipboardListIcon />
        </Button>
      )}
      {main !== undefined && (
        <ActionButton
          action={main}
          decision={d}
          acting={acting}
          main={main !== "cancel"}
          className={actionLabel(main, d).length > 12 ? twoLineButton : undefined}
        />
      )}
      {rest.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`More for job ${d.woNo}`}>
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {rest.map((action) =>
              action === "print" ? null : (
                <DropdownMenuItem
                  key={action}
                  variant={action === "cancel" ? "destructive" : "default"}
                  onSelect={() => acting.act(action, d)}
                >
                  <ActionIcon action={action} decision={d} />
                  {actionLabel(action, d)}
                </DropdownMenuItem>
              ),
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </span>
  );
}

/**
 * The office's reply box on a decision sent back: the answer to the decider's question, and the
 * job goes back to them to decide. The answer stays with the question on the decision.
 */
export function AnswerBoardDecisionDialog({
  decision: d,
  open,
  onOpenChange,
}: {
  readonly decision: BoardDecision;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const send = useAtomSet(sendForBoardDecisionAtom, { mode: "promiseExit" });
  return (
    <NoteDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Answer and send job ${d.woNo} for a board decision again?`}
      description={
        d.returnNote ? `${d.returnedByName ?? "The decider"} asked: “${d.returnNote}”` : undefined
      }
      noteLabel="Answer"
      confirmLabel="Send again"
      onSubmit={(note) =>
        send({
          payload: { woNo: d.woNo, ...(note ? { note } : {}) },
          reactivityKeys: boardDecisionKeys,
        })
      }
      success={`Job ${d.woNo} sent for a board decision again`}
    />
  );
}

/** Sends a job for a board decision, with a note for the decider. */
export function SendForBoardDecisionDialog({
  woNo,
  open,
  onOpenChange,
}: {
  readonly woNo: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const send = useAtomSet(sendForBoardDecisionAtom, { mode: "promiseExit" });
  return (
    <NoteDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Send job ${woNo} for a board decision?`}
      description="Whoever decides board sourcing chooses stock sheets or an order, and from which supplier. It then comes back to the office to raise the PO or print the job sheet."
      noteLabel="Note for the decider"
      confirmLabel="Send for decision"
      onSubmit={(note) =>
        send({ payload: { woNo, ...(note ? { note } : {}) }, reactivityKeys: boardDecisionKeys })
      }
      success={`Job ${woNo} sent for a board decision`}
    />
  );
}

function NoteDialog({
  open,
  onOpenChange,
  title,
  description,
  noteLabel,
  required = false,
  confirmLabel,
  destructive = false,
  onSubmit,
  success,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: ReactNode;
  readonly noteLabel: string;
  readonly required?: boolean;
  readonly confirmLabel: string;
  readonly destructive?: boolean;
  readonly onSubmit: (note: string) => Promise<Exit.Exit<unknown, unknown>>;
  readonly success: string;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = (next: boolean) => {
    if (busy) return;
    setError(null);
    if (!next) setNote("");
    onOpenChange(next);
  };
  const submit = async () => {
    const text = note.trim();
    if (required && text === "") return setError(`Enter the ${noteLabel.toLowerCase()}.`);
    setBusy(true);
    setError(null);
    const exit = await onSubmit(text);
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(success);
      setNote("");
      onOpenChange(false);
    } else {
      setError(describeFailure(exit));
    }
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <Field className="gap-1.5">
          <FieldLabel htmlFor={`${id}-note`}>
            {noteLabel}
            {required ? "" : " (optional)"}
          </FieldLabel>
          <Textarea
            id={`${id}-note`}
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <Refusal message={error} />
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)} disabled={busy}>
            Back
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            onClick={submit}
            disabled={busy}
          >
            {busy && <Loader2Icon className="animate-spin" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ErrorLine({
  message,
  itemNo,
}: {
  readonly message: string;
  /** The item to put it right on. */
  readonly itemNo?: string;
}) {
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>
        {message}
        {itemNo !== undefined && (
          <>
            {" "}
            <Link
              to="/specs/$specNo"
              params={{ specNo: itemNo }}
              className="font-medium underline underline-offset-2"
            >
              Open the item
            </Link>
          </>
        )}
      </span>
    </div>
  );
}

/** The decider's dialog: what the job needs, and stock sheets or an order. */
export function DecideDialog({
  decisionId,
  woNo,
  onClose,
}: {
  readonly decisionId: number;
  readonly woNo: number;
  readonly onClose: () => void;
}) {
  const result = useAtomValue(boardDecisionOptionsAtom(decisionId));
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-[860px]">
        <DialogHeader>
          <DialogTitle>Board for job {woNo}</DialogTitle>
          <DialogDescription>
            Use stock sheets on hand, or order board for the job. The office then raises the PO or
            prints the job sheet.
          </DialogDescription>
        </DialogHeader>
        {AsyncResult.isSuccess(result) ? (
          <DecideForm options={result.value} onClose={onClose} />
        ) : AsyncResult.isFailure(result) ? (
          <ErrorLine message="Couldn't load what the job needs. Close and try again." />
        ) : (
          <Skeleton className="h-64 rounded-lg" />
        )}
      </DialogContent>
    </Dialog>
  );
}

const sentenceCase = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/**
 * The job's other components still short of board (a second component, an inner sleeve). The
 * choice above is for the first, so each is named here with what it takes, and one tick orders
 * them when the decision is processed.
 */
function OtherComponents({
  others,
  orderable,
  checked,
  onChange,
}: {
  readonly others: ReadonlyArray<BoardOtherComponent>;
  /** False when none can be ordered here: they are only named. */
  readonly orderable: boolean;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <section
      className="grid gap-2 rounded-lg border px-4 py-3 text-sm"
      aria-label="The job's other components"
    >
      <p className="font-medium">
        This job also needs board for{" "}
        {others.map((o) => otherComponentName(o.component)).join(" and ")}
      </p>
      <ul className="grid gap-1 tabular">
        {others.map((o) => (
          <li key={o.component}>
            {sentenceCase(otherComponentName(o.component))}: {qty(o.neededSheets)} sheets
            {o.sheetDeckle16ths > 0 && ` of ${sheetSizeText(o.sheetDeckle16ths, o.sheetChop16ths)}`}
            , <Code>{o.grade}</Code>
            {o.problem !== null ? (
              <span className="text-critical-ink"> · {o.problem}</span>
            ) : (
              <span className="text-muted-foreground">
                {o.freeSheets > 0 && ` · ${qty(o.freeSheets)} free in stock`}
                {o.sheets > 0 && ` · ${qty(o.sheets)} to order from ${o.supplierName}`}
              </span>
            )}
          </li>
        ))}
      </ul>
      {orderable && (
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${id}-others`}
            checked={checked}
            onCheckedChange={(v) => onChange(v === true)}
          />
          <label htmlFor={`${id}-others`}>Order this too when the office processes it</label>
        </div>
      )}
      {!(orderable && checked) && (
        <p className="text-warning-ink">
          Not part of this decision: it is still to order on Board to order.
        </p>
      )}
    </section>
  );
}

/** A stock sheet with how many blanks it takes and the sheets the job needs of it. */
const stockFit = (
  p: BoardProposal,
  blanks: number,
  sheet: BoardProposal["stockSheets"][number],
) => {
  const fit =
    partitionsOnSheet(p.partition, sheet.sheetW, sheet.sheetL) ??
    blanksOnSheet(p.blankW, p.blankL, sheet.sheetW, sheet.sheetL, p.rotate);
  return { ...sheet, up: fit.up, needed: fit.up > 0 ? Math.ceil(blanks / fit.up - 1e-9) : null };
};

function DecideForm({
  options,
  onClose,
}: {
  readonly options: BoardDecisionOptions;
  readonly onClose: () => void;
}) {
  const { decision: d, proposal: p, others, blanks, problem } = options;
  const id = useId();
  const seeCosts = useAccess().can("costs.view");
  const decide = useAtomSet(decideBoardSourcingAtom, { mode: "promiseExit" });
  const firstStock = p
    ? p.stockSheets.map((s) => stockFit(p, blanks, s)).find((s) => s.up > 0)
    : undefined;
  // Tracked trim at $0 that fits and covers the job is suggested before ordering full board.
  const trimFit = p
    ? p.stockSheets
        .filter((s) => s.isTrim)
        .map((s) => stockFit(p, blanks, s))
        .find((s) => s.up > 0 && s.needed !== null && s.needed <= s.onHand)
    : undefined;
  const suggestTrim = d.choice === null && trimFit !== undefined;
  const [choice, setChoice] = useState<"stock" | "order">(
    d.choice ??
      (suggestTrim || (p && (p.problem !== null || p.suppliers.length === 0) && firstStock)
        ? "stock"
        : "order"),
  );
  const [stockPartId, setStockPartId] = useState<number | null>(
    d.stockPartId ?? (suggestTrim ? (trimFit?.partId ?? null) : null),
  );
  const [stockSheets, setStockSheets] = useState<number | undefined>(
    d.choice === "stock"
      ? (d.sheets ?? undefined)
      : suggestTrim
        ? (trimFit?.needed ?? undefined)
        : undefined,
  );
  const [stockUse, setStockUse] = useState<StockSheetUse | undefined>(undefined);
  const pickerJob = useMemo<StockBoardJob | null>(
    () =>
      p
        ? {
            woNo: p.worksOrderNo,
            blankW: p.blankW,
            blankL: p.blankL,
            rotate: p.rotate,
            partition: p.partition,
            blanks,
            board: { grade: p.grade, fluteCode: p.fluteCode },
          }
        : null,
    [p, blanks],
  );
  const [supplierCode, setSupplierCode] = useState(d.supplierCode ?? p?.supplierCode ?? "");
  const [orderSheets, setOrderSheets] = useState<number | undefined>(
    d.choice === "order"
      ? (d.sheets ?? undefined)
      : p
        ? p.sheets || (p.freeSheets > 0 ? undefined : p.neededSheets)
        : undefined,
  );
  const [price, setPrice] = useState<number | undefined>(d.pricePerMsf ?? undefined);
  const [dueOn, setDueOn] = useState<string>(d.dueOn ?? p?.requiredBy ?? "");
  const [withMillScores, setWithMillScores] = useState(d.withMillScores);
  // Every component's board is settled here unless the decider leaves the rest to Board to order.
  const orderable = others.some((o) => o.problem === null);
  const [withOthers, setWithOthers] = useState(
    d.choice === null ? orderable : d.withOtherComponents,
  );
  const [note, setNote] = useState(d.decisionNote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // As the dialog opened: the server refuses a decision somebody else has made since.
  const [wasDecidedAt] = useState(d.decidedAt);
  const filled = JSON.stringify([
    choice,
    stockPartId,
    stockSheets,
    supplierCode,
    orderSheets,
    price,
    dueOn,
    withMillScores,
    withOthers,
    note,
  ]);
  const [opened] = useState(filled);
  useDirtyDialog(filled !== opened);

  if (!p) {
    return (
      <div className="grid gap-4">
        <ErrorLine message={problem ?? "This job takes no board to decide on."} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </div>
    );
  }

  const option = p.suppliers.find((s) => s.supplierCode === supplierCode);
  const listPrice = option ? bandPrice(option.bands, (orderSheets ?? 0) * p.sheetFt2) : null;
  // What raising the PO uses with none on file.
  const lastPaid = listPrice === null ? option?.lastPaid : undefined;
  const linePrice = price ?? listPrice ?? lastPaid?.pricePerMsf ?? null;
  const value =
    linePrice === null || !orderSheets ? null : boardLineValue(orderSheets, p.sheetFt2, linePrice);
  const hints =
    seeCosts && choice === "order" && p.problem === null
      ? boardOrderHints({
          sheets: orderSheets ?? 0,
          sheetFt2: p.sheetFt2,
          jobQuantity: blanks,
          blankW: p.blankW,
          blankL: p.blankL,
          rotate: p.rotate,
          partition: p.partition,
          supplier: option,
          pricePerMsf: price ?? lastPaid?.pricePerMsf ?? null,
          suppliers: p.suppliers,
          stockSheets: p.stockSheets,
        })
      : [];
  const covered = p.orderedSheets + p.heldSheets + p.issuedSheets;
  // The chosen stock sheet's number up; before another is picked, the one decided or suggested.
  const stockUp =
    stockUse?.up ??
    (stockPartId === d.stockPartId
      ? d.numberUp
      : stockPartId === trimFit?.partId
        ? trimFit?.up
        : 0) ??
    0;

  const submit = async () => {
    setError(null);
    const sheets = choice === "stock" ? stockSheets : orderSheets;
    if (!sheets || !Number.isInteger(sheets) || sheets <= 0) {
      return setError("Enter a whole number of sheets.");
    }
    if (choice === "stock" && stockPartId === null) return setError("Choose the stock sheet.");
    if (choice === "order" && !option) return setError("Choose the supplier.");
    if (choice === "order" && isBadPrice(price)) return setError(badPriceText);
    setBusy(true);
    const exit = await decide({
      payload: {
        id: d.id,
        wasDecidedAt,
        choice,
        sheets,
        ...(choice === "stock" && stockPartId !== null ? { stockPartId } : {}),
        ...(choice === "order" ? { supplierCode } : {}),
        ...(choice === "order" && price !== undefined ? { pricePerMsf: price } : {}),
        ...(choice === "order" && dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
        ...(choice === "order" && p.millScores16ths.length > 0 ? { withMillScores } : {}),
        ...(orderable ? { withOtherComponents: withOthers } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: boardDecisionKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Board decided for job ${d.woNo}`, {
        description: decisionText(exit.value, option),
      });
      onClose();
    } else {
      setError(describeFailure(exit));
    }
  };

  return (
    <div className="grid gap-4">
      <div className="bg-muted/40 grid gap-1 rounded-lg px-4 py-3 text-sm">
        <div className="flex flex-wrap gap-x-3">
          <span className="font-medium">{d.customerName ?? "Stock job"}</span>
          <span className="text-muted-foreground">
            {d.partNo} · {d.description}
          </span>
        </div>
        <div className="text-muted-foreground flex flex-wrap gap-x-4 tabular">
          <span>{qty(p.jobQuantity)} off</span>
          <span>
            Board needed by <NeededBy on={p.requiredBy} estimated={p.requiredByEstimated} />
          </span>
          <span>Customer due {date(p.customerDueOn)}</span>
          <span>
            <Code>{p.grade}</Code>
          </span>
          {p.sheetDeckle16ths > 0 && (
            <span>
              Item's sheet {sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths)}
              {lacksPieces(p)
                ? ": sheets not known"
                : ` (${p.numberUp} up): ${qty(p.neededSheets)} sheets`}
            </span>
          )}
        </div>
        {p.partition && <PartitionWorking partition={p.partition} quantity={p.jobQuantity} />}
        {covered > 0 && (
          <div className="text-warning-ink font-medium">
            Already covered:
            {p.orderedSheets > 0 && ` ${qty(p.orderedSheets)} on order`}
            {p.heldSheets > 0 && ` ${qty(p.heldSheets)} held`}
            {p.issuedSheets > 0 && ` ${qty(p.issuedSheets)} issued`}. Short{" "}
            {qty(p.sheets + p.freeSheets)}.
          </div>
        )}
        {p.freeSheets > 0 && (
          <div className="text-success-ink font-medium" data-testid="own-size-free">
            {qty(p.freeSheets)} free sheets of the item's own size are in stock:{" "}
            {p.sheets > 0
              ? `order ${qty(p.sheets)} and they are held for the job.`
              : "nothing to order. Hold them for the job on Board to order."}
          </div>
        )}
        {questionsAndAnswers(d).length > 0 ? (
          <div className="text-foreground pt-1">
            <BoardDecisionQuestions decision={d} />
          </div>
        ) : (
          d.sendNote && <div className="whitespace-pre-wrap">Office: “{d.sendNote}”</div>
        )}
      </div>

      <RadioGroup
        value={choice}
        onValueChange={(v) => setChoice(v === "stock" ? "stock" : "order")}
        className="grid gap-2 sm:grid-cols-2"
        aria-label="Where the board comes from"
      >
        <Label
          htmlFor={`${id}-stock`}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-3 py-2.5 font-normal",
            choice === "stock" && "border-primary ring-primary/30 ring-2",
          )}
        >
          <RadioGroupItem id={`${id}-stock`} value="stock" />
          Use stock sheets
        </Label>
        <Label
          htmlFor={`${id}-order`}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-3 py-2.5 font-normal",
            choice === "order" && "border-primary ring-primary/30 ring-2",
          )}
        >
          <RadioGroupItem id={`${id}-order`} value="order" />
          Order board
        </Label>
      </RadioGroup>

      {choice === "stock" ? (
        <div className="grid gap-3">
          {suggestTrim && trimFit && stockPartId === trimFit.partId && (
            <p className="bg-success-soft text-success-ink rounded-md px-3 py-2 text-sm">
              {describePartNo(trimFit.partNo)} covers this job at $0, so it is picked. Quotes still
              priced the job at full board cost.
            </p>
          )}
          {pickerJob && (
            <StockBoardPicker
              job={pickerJob}
              value={stockPartId}
              label="Stock sheets on hand"
              onChange={(use) => {
                setStockPartId(use.sheet.partId);
                setStockUse(use);
                setStockSheets(use.needed ?? undefined);
              }}
            />
          )}
          <ChosenStockSheet use={stockUse} />
          <Field className="max-w-40 gap-1.5">
            <FieldLabel htmlFor={`${id}-stock-sheets`}>Sheets to use</FieldLabel>
            <Input
              id={`${id}-stock-sheets`}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              className="tabular"
              value={stockSheets ?? ""}
              onChange={(e) =>
                setStockSheets(e.target.value === "" ? undefined : e.target.valueAsNumber)
              }
            />
          </Field>
          <StockShortfall
            sheets={stockSheets}
            up={stockUp}
            blanks={Math.max(0, blanks - covered * p.numberUp)}
          />
        </div>
      ) : p.problem !== null ? (
        <ErrorLine message={p.problem} itemNo={p.specNo} />
      ) : (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1.6fr)_7rem_8rem_10rem]">
            <Field className="gap-1.5">
              <FieldLabel htmlFor={`${id}-supplier`}>Supplier</FieldLabel>
              <Select
                value={supplierCode}
                onValueChange={(code) => {
                  setSupplierCode(code);
                  setPrice(undefined);
                }}
              >
                <SelectTrigger id={`${id}-supplier`} className="w-full" aria-label="Supplier">
                  <SelectValue placeholder="Choose a supplier" />
                </SelectTrigger>
                <SelectContent>
                  {p.suppliers.map((s) => (
                    <SelectItem key={s.supplierCode} value={s.supplierCode}>
                      {s.supplierName}
                      {supplierNote(s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor={`${id}-order-sheets`}>Sheets</FieldLabel>
              <Input
                id={`${id}-order-sheets`}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                className="tabular"
                value={orderSheets ?? ""}
                onChange={(e) =>
                  setOrderSheets(e.target.value === "" ? undefined : e.target.valueAsNumber)
                }
              />
            </Field>
            {seeCosts && (
              <Field className="gap-1.5">
                <FieldLabel htmlFor={`${id}-price`}>
                  {moneyUnit(option?.currencyCode)} / MSF
                </FieldLabel>
                <PriceInput
                  twin={cadTwin(option ?? HOME_PRICE_CURRENCY)}
                  id={`${id}-price`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  className="tabular"
                  placeholder={
                    (listPrice ?? lastPaid?.pricePerMsf ?? null) === null
                      ? "No price"
                      : String(listPrice ?? lastPaid?.pricePerMsf)
                  }
                  value={price ?? ""}
                  onChange={(e) =>
                    setPrice(e.target.value === "" ? undefined : e.target.valueAsNumber)
                  }
                />
              </Field>
            )}
            <Field className="gap-1.5">
              <FieldLabel htmlFor={`${id}-due`}>Due</FieldLabel>
              <Input
                id={`${id}-due`}
                type="date"
                value={dueOn}
                onChange={(e) => setDueOn(e.target.value)}
              />
            </Field>
          </div>
          {[manyTimesText(orderSheets, p.sheets || p.neededSheets), dayPassedText(dueOn)]
            .filter((text) => text !== null)
            .map((text) => (
              <p key={text} role="status" className="text-warning-ink text-sm">
                {text}
              </p>
            ))}
          <p className="text-muted-foreground text-sm tabular">
            {sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths)} sheets ·{" "}
            {formatNumber(boardMsf(orderSheets ?? 0, p.sheetFt2))} MSF
            {seeCosts && value !== null
              ? ` · ${formatMoneyIn(value, option ?? HOME_PRICE_CURRENCY)}`
              : ""}
            {seeCosts && lastPaid && price === undefined
              ? ` · at the last price paid, on PO ${lastPaid.poNo}`
              : ""}
          </p>
          {p.millScores16ths.length > 0 && (
            <div className="flex items-center gap-2 text-sm">
              <Checkbox
                id={`${id}-mill-scores`}
                checked={withMillScores}
                onCheckedChange={(v) => setWithMillScores(v === true)}
              />
              <label htmlFor={`${id}-mill-scores`}>{withMillScoresLabel(p.millScores16ths)}</label>
              {!withMillScores && (
                <span className="text-muted-foreground">
                  · plain sheets: the PO says "No mill scores"
                </span>
              )}
            </div>
          )}
          {hints.length > 0 && (
            <ul className="grid gap-1.5 text-sm" aria-label="Hints">
              {hints.map((h) => (
                <li key={h.kind} className="text-muted-foreground flex items-start gap-2">
                  {h.kind === "tolerance" ? (
                    <InfoIcon className="mt-0.5 size-4 shrink-0" />
                  ) : (
                    <LightbulbIcon className="mt-0.5 size-4 shrink-0" />
                  )}
                  <span>{h.message}</span>
                  {h.kind === "no_price" && <BoardPricesButton />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {others.length > 0 && (
        <OtherComponents
          others={others}
          orderable={orderable}
          checked={withOthers}
          onChange={setWithOthers}
        />
      )}

      <Field className="gap-1.5">
        <FieldLabel htmlFor={`${id}-note`}>Note for the office (optional)</FieldLabel>
        <Textarea
          id={`${id}-note`}
          value={note}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <Refusal message={error} />
      <DialogFooter className="bg-background sticky bottom-0 z-10 border-t py-3">
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Back
        </Button>
        <Button onClick={submit} disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          {choice === "stock" ? "Use stock sheets" : "Order board"}
        </Button>
      </DialogFooter>
    </div>
  );
}

/**
 * A job's board decisions on its page: the open one with what can be done next, and the
 * history of every decision, oldest first. Hidden while the job has none.
 */
export function JobBoardDecisions({
  woNo,
  canSend = false,
}: {
  readonly woNo: number;
  /** The job still needs board, and the user may send it for a decision. */
  readonly canSend?: boolean;
}) {
  const result = useAtomValue(jobBoardDecisionsAtom(woNo));
  if (!AsyncResult.isSuccess(result) || result.value.length === 0) return null;
  const decisions = [...result.value].reverse();
  return <JobDecisions decisions={decisions} canSend={canSend} />;
}

function JobDecisions({
  decisions,
  canSend,
}: {
  readonly decisions: ReadonlyArray<BoardDecision>;
  readonly canSend: boolean;
}) {
  const acting = useDecisionActing(decisions);
  const latest = decisions[0];
  return (
    <Panel
      title="Board decision"
      description="Where this job's board comes from: stock sheets on hand, or board ordered for it"
      contentClassName="grid gap-5"
      action={
        <div className="flex flex-wrap gap-1">
          {canSend && latest?.status === "processed" && <DecideAgainButton woNo={latest.woNo} />}
          <Button variant="ghost" size="sm" className="h-7 text-xs" asChild>
            <Link to="/board-decisions">All board decisions</Link>
          </Button>
        </div>
      }
    >
      {decisions.map((d, i) => (
        <div key={d.id} className={cn(i > 0 && "border-t pt-4")}>
          <BoardDecisionCard decision={d} acting={acting} />
        </div>
      ))}
      {acting.dialogs}
    </Panel>
  );
}

/** A processed decision that no longer holds (the sheets are spoiled, say) is asked for again here. */
function DecideAgainButton({ woNo }: { readonly woNo: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setOpen(true)}>
        Ask for another decision
      </Button>
      <SendForBoardDecisionDialog woNo={woNo} open={open} onOpenChange={setOpen} />
    </>
  );
}

/**
 * "Send for board decision" on a job's page, while it has no decision waiting on someone and none
 * processed: after that the board is to issue or on its way, not to decide.
 */
export function SendForBoardDecisionButton({ woNo }: { readonly woNo: number }) {
  const [open, setOpen] = useState(false);
  const result = useAtomValue(jobBoardDecisionsAtom(woNo));
  if (!AsyncResult.isSuccess(result)) return null;
  if (result.value.some((d) => d.status !== "cancelled")) return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <SplitIcon />
        Send for board decision
      </Button>
      <SendForBoardDecisionDialog woNo={woNo} open={open} onOpenChange={setOpen} />
    </>
  );
}
