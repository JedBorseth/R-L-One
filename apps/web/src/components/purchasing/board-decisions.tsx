import { useAtomValue } from "@effect/atom-react";
import {
  type BoardDecision,
  type BoardDecisionStatus,
  canSendForBoardDecision,
  HOME_PRICE_CURRENCY,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ClipboardListIcon,
  Loader2Icon,
  type LucideIcon,
  MoreHorizontalIcon,
  PrinterIcon,
  SendIcon,
  ShoppingCartIcon,
  SplitIcon,
  UndoIcon,
  XIcon,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Code, Panel, StatusBadge, type Tone } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { ByAt } from "@/components/data-table/by-at";
import { DialogButtons } from "@/components/dialog-parts";
import { FieldBox } from "@/components/field-box";
import { CustomerLink, JobLink, OrderRef, PurchaseOrderLink, SpecLink } from "@/components/links";
import { breakable, fillColumn, OneLine } from "@/components/one-line";
import { OrderJobSheetPanel } from "@/components/orders/line-jobs";
import { describeFailure } from "@/components/production/status";
import { NameCell } from "@/components/purchasing/cells";
import { useAsksFirst, useProcessDecision } from "@/components/purchasing/use-process-decision";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { date, dateTime, formatMoneyIn, qty } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { openedLater } from "@/lib/preloadable";
import { sheetSizeText } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import {
  boardDecisionKeys,
  cancelBoardDecisionAtom,
  jobBoardDecisionsAtom,
  returnBoardDecisionAtom,
  sendForBoardDecisionAtom,
} from "@/rpc/board-decisions";

const DecideDialog = openedLater(() => import("./decide-board-dialog").then((m) => m.DecideDialog));

const ProcessDecisionDialog = openedLater(() =>
  import("@/components/purchasing/process-decision").then((m) => m.ProcessDecisionDialog),
);

const statuses: Record<BoardDecisionStatus, readonly [text: string, tone: Tone]> = {
  awaiting_decision: ["Waiting for a decision", "warning"],
  decided: ["Decided, to process", "info"],
  returned: ["Sent back to the office", "serious"],
  processed: ["Processed", "success"],
  cancelled: ["Cancelled", "neutral"],
};

export function BoardDecisionStatusBadge({
  status,
  wrap = false,
}: {
  readonly status: BoardDecisionStatus;
  readonly wrap?: boolean;
}) {
  const [text, tone] = statuses[status];
  return (
    <StatusBadge tone={tone} wrap={wrap}>
      {text}
    </StatusBadge>
  );
}

/** "Stock sheets: 175 of 48 × 96 in, 4 up (ECT 32 C-48x96)". */
export const decisionText = (d: BoardDecision, currency = HOME_PRICE_CURRENCY): string => {
  const others = d.withOtherComponents ? "; its other components' board is ordered too" : "";
  const size =
    d.sheetDeckle16ths && d.sheetChop16ths
      ? `${sheetSizeText(d.sheetDeckle16ths, d.sheetChop16ths)}${d.numberUp ? `, ${d.numberUp} up` : ""}`
      : null;
  if (d.choice === "stock") {
    return `Stock sheets: ${qty(d.sheets)} of ${size ? `${size} (${d.stockPartNo})` : d.stockPartNo}${others}`;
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

/** The sheets a job has already, in words; empty for none. */
export const sheetsCovered = (onOrder: number, held: number, issued: number) =>
  [
    onOrder > 0 && `${qty(onOrder)} on order`,
    held > 0 && `${qty(held)} held`,
    issued > 0 && `${qty(issued)} issued`,
  ]
    .filter(Boolean)
    .join(", ");

const coverText = (d: BoardDecision) => sheetsCovered(d.boardOnOrder, d.boardHeld, d.boardIssued);

/** The decider doesn't wait for the job sheet: one on stock sheets prints them, so it comes after. */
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

const jobSheetOrder = (d: BoardDecision) =>
  d.jobSheetPrintedAt !== null ? d.jobSheetPrintedAt.getTime() : d.jobSheetVoidNote ? 0 : 1;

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

/** Each time a decision was sent back, and the note it was sent again with, oldest first. */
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

/** What the signed-in user can do next with a decision, the main thing first. */
function useDecisionActions() {
  const { user, canCall } = useAccess();
  const canDecide = canCall("decideBoardSourcing");
  const canProcess = canCall("processBoardDecision");
  const office = canSendForBoardDecision(user.permissions);
  return (d: BoardDecision): ReadonlyArray<DecisionAction> => {
    const undecided = d.status === "awaiting_decision" || d.status === "decided";
    const actions: ReadonlyArray<DecisionAction | false> = [
      canProcess && d.status === "decided" && "process",
      canDecide && undecided && "decide",
      canDecide && undecided && "sendBack",
      office && d.status === "returned" && "sendAgain",
      d.status === "processed" && d.choice === "stock" && d.jobStatus !== "cancelled" && "print",
      office && (undecided || d.status === "returned") && "cancel",
    ];
    return actions.filter((action) => action !== false);
  };
}

const faceOf = (action: DecisionAction, d: BoardDecision): readonly [string, LucideIcon] => {
  const faces: Record<DecisionAction, readonly [string, LucideIcon]> = {
    process:
      d.choice === "order"
        ? ["Raise board PO", ShoppingCartIcon]
        : ["Process and print", PrinterIcon],
    decide: [d.status === "decided" ? "Change decision" : "Decide", SplitIcon],
    sendBack: ["Send back", UndoIcon],
    sendAgain: ["Send again", SendIcon],
    print: ["Print job sheet", PrinterIcon],
    cancel: ["Cancel decision", XIcon],
  };
  return faces[action];
};

interface DecisionActing {
  readonly act: (action: Exclude<DecisionAction, "print">, decision: BoardDecision) => void;
  /** The decision being processed without a question. */
  readonly busyId: number | null;
}

/**
 * Decisions' actions, with their dialogs above the list: a row leaves it as soon as somebody else
 * decides, and a dialog of its own would go with it.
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
            atom={returnBoardDecisionAtom}
            payload={(note) => ({ id: d.id, note })}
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
            atom={cancelBoardDecisionAtom}
            payload={(note) => ({ id: d.id, ...(note ? { reason: note } : {}) })}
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
  readonly main: boolean;
  readonly className?: string | undefined;
}) {
  const [label, Icon] = faceOf(action, d);
  if (action === "print") {
    return (
      <Button size="sm" variant="outline" className={className} asChild>
        <Link to="/production/$woNo/print" params={{ woNo: String(d.woNo) }}>
          <Icon />
          {label}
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
      {busy ? <Loader2Icon className="animate-spin" /> : action !== "decide" && <Icon />}
      {label}
    </Button>
  );
}

function DecisionText({ decision }: { readonly decision: BoardDecision }) {
  return decisionText(decision, useSupplierCurrency(decision.supplierCode)) || "—";
}

const byAt = (name: string | null, at: Date | null) => `${name ?? "—"} · ${dateTime(at)}`;

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function Quote({ text }: { readonly text: string }) {
  if (!text) return null;
  return <span className="text-muted-foreground block whitespace-pre-wrap">“{text}”</span>;
}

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
        <Fact label="Sent">
          {byAt(d.sentByName, d.sentAt)}
          <Quote text={d.sendNote} />
        </Fact>
        {d.choice !== null && (
          <Fact label="Decision">
            <span className="font-medium" data-testid={`decision-${d.woNo}`}>
              {decisionText(d, currency)}
            </span>
            <span className="text-muted-foreground block">
              {byAt(d.decidedByName, d.decidedAt)}
            </span>
            <Quote text={d.decisionNote} />
          </Fact>
        )}
        {d.status === "returned" && (
          <Fact label="Sent back">
            <span className="text-serious-ink font-medium whitespace-pre-wrap">
              “{d.returnNote}”
            </span>
            <span className="text-muted-foreground block">
              {byAt(d.returnedByName, d.returnedAt)}
            </span>
          </Fact>
        )}
        {questionsAndAnswers(d).length > (d.status === "returned" ? 1 : 0) && (
          <Fact label="Questions">
            <BoardDecisionQuestions decision={d} />
          </Fact>
        )}
        {(d.status === "processed" || d.status === "cancelled") && (
          <Fact label={statuses[d.status][0]}>
            <Outcome decision={d} />
          </Fact>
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

function Outcome({ decision: d }: { readonly decision: BoardDecision }) {
  const processed = d.status === "processed";
  if (!processed && d.status !== "cancelled") return null;
  return (
    <span>
      {!processed ? (
        d.cancelReason || "No reason given"
      ) : d.poNo !== null ? (
        <>
          Board <PurchaseOrderLink poNo={d.poNo}>PO {d.poNo}</PurchaseOrderLink>
        </>
      ) : (
        "Job sheet with the stock sheet"
      )}
      <span data-aside="note" className="text-muted-foreground">
        {" "}
        · {processed ? byAt(d.processedByName, d.processedAt) : dateTime(d.cancelledAt)}
      </span>
    </span>
  );
}

const notesOf = (d: BoardDecision) =>
  [
    { from: "Office", note: d.sendNote },
    { from: "Decider", note: d.decisionNote },
  ].filter(({ note }) => note !== "");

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
  const decided = decisions.some((d) => d.choice !== null);
  const noted = decisions.some((d) => notesOf(d).length > 0 || questionsAndAnswers(d).length > 0);
  const columns: ReadonlyArray<Column<BoardDecision> | false> = [
    {
      header: "Job",
      cell: (d) => (
        <span className="font-medium">
          <JobLink woNo={d.woNo}>{d.woNo}</JobLink>
        </span>
      ),
      sort: (d) => d.woNo,
    },
    withStatus && {
      header: "Status",
      manyLines: true,
      className: "min-w-26",
      cell: (d) => <BoardDecisionStatusBadge status={d.status} wrap />,
      sort: (d) => statuses[d.status][0],
    },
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
          <OneLine text={orderText({ ...d, orderNo: d.salesOrderNo })} className="max-w-36">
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
    decisions.some((d) => coverText(d) !== "") && {
      header: "Already covered",
      priority: 1,
      cell: (d) => (
        <span className="text-warning-ink font-medium tabular">{coverText(d) || "—"}</span>
      ),
    },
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
    decided && {
      header: "Decision",
      // What the list is read for: the sheets, their size and who from, never cut short.
      manyLines: true,
      className: "min-w-48 min-[1440px]:min-w-56 min-[1800px]:min-w-52",
      cell: (d) => (
        <span className="font-medium" data-testid={`decision-${d.woNo}`}>
          <DecisionText decision={d} />
        </span>
      ),
      sort: (d) => decisionText(d),
    },
    decided && {
      header: "Decided",
      priority: 2,
      manyLines: true,
      className: "min-[1440px]:min-w-34",
      cell: (d) =>
        d.decidedAt === null ? <OneLine /> : <ByAt name={d.decidedByName} at={d.decidedAt} lines />,
      sort: (d) => d.decidedAt?.getTime(),
    },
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
    noted && {
      header: "Notes and questions",
      // Why a job came back is what it is read for: in full, on as many lines as it takes.
      manyLines: true,
      className: "min-w-40 min-[1360px]:min-w-44",
      cell: (d) =>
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
    withStatus &&
      decisions.some((d) => d.status === "processed" || d.status === "cancelled") && {
        header: "Outcome",
        manyLines: decided,
        priority: 1,
        cell: (d) => <Outcome decision={d} />,
      },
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
          columns={columns.filter((column) => !!column)}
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
          className={faceOf(main, d)[0].length > 12 ? twoLineButton : undefined}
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
            {rest.map((action) => {
              if (action === "print") return null;
              const [label, Icon] = faceOf(action, d);
              return (
                <DropdownMenuItem
                  key={action}
                  variant={action === "cancel" ? "destructive" : "default"}
                  onSelect={() => acting.act(action, d)}
                >
                  <Icon />
                  {label}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </span>
  );
}

interface AskProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function AnswerBoardDecisionDialog({
  decision: d,
  ...dialog
}: AskProps & { readonly decision: BoardDecision }) {
  return (
    <NoteDialog
      {...dialog}
      title={`Answer and send job ${d.woNo} for a board decision again?`}
      description={
        d.returnNote ? `${d.returnedByName ?? "The decider"} asked: “${d.returnNote}”` : undefined
      }
      noteLabel="Answer"
      confirmLabel="Send again"
      atom={sendForBoardDecisionAtom}
      payload={(note) => ({ woNo: d.woNo, ...(note ? { note } : {}) })}
      success={`Job ${d.woNo} sent for a board decision again`}
    />
  );
}

export function SendForBoardDecisionDialog({
  woNo,
  ...dialog
}: AskProps & { readonly woNo: number }) {
  return (
    <NoteDialog
      {...dialog}
      title={`Send job ${woNo} for a board decision?`}
      description="Whoever decides board sourcing chooses stock sheets or an order, and from which supplier. It then comes back to the office to raise the PO or print the job sheet."
      noteLabel="Note for the decider"
      confirmLabel="Send for decision"
      atom={sendForBoardDecisionAtom}
      payload={(note) => ({ woNo, ...(note ? { note } : {}) })}
      success={`Job ${woNo} sent for a board decision`}
    />
  );
}

function NoteDialog<P>({
  open,
  onOpenChange,
  title,
  description,
  noteLabel,
  required = false,
  confirmLabel,
  destructive = false,
  atom,
  payload,
  success,
}: AskProps & {
  readonly title: string;
  readonly description?: ReactNode;
  readonly noteLabel: string;
  readonly required?: boolean;
  readonly confirmLabel: string;
  readonly destructive?: boolean;
  readonly atom: Parameters<typeof useSave<P, unknown, unknown>>[0];
  readonly payload: (note: string) => P;
  readonly success: string;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  const save = useSave(atom, boardDecisionKeys, describeFailure);
  const close = (next: boolean) => {
    if (save.busy) return;
    save.refuse(null);
    if (!next) setNote("");
    onOpenChange(next);
  };
  const submit = async () => {
    const text = note.trim();
    if (required && text === "") return save.refuse(`Enter the ${noteLabel.toLowerCase()}.`);
    if (!(await save.run(payload(text)))) return;
    toast.success(success);
    setNote("");
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <FieldBox
          id={`${id}-note`}
          label={
            <>
              {noteLabel}
              {required ? "" : " (optional)"}
            </>
          }
          className="gap-1.5"
        >
          <Textarea
            id={`${id}-note`}
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
          />
        </FieldBox>
        <Refusal message={save.error} />
        <DialogButtons
          onCancel={() => close(false)}
          locked={save.busy}
          cancel="Back"
          save={confirmLabel}
          destructive={destructive}
          busy={save.busy}
          onSave={submit}
        />
      </DialogContent>
    </Dialog>
  );
}

export function JobBoardDecisions({
  woNo,
  canSend = false,
}: {
  readonly woNo: number;
  /** The job still needs board, and the user may send it for a decision. */
  readonly canSend?: boolean;
}) {
  const result = useAtomValue(jobBoardDecisionsAtom(woNo));
  const decisions = AsyncResult.isSuccess(result) ? result.value.toReversed() : [];
  const acting = useDecisionActing(decisions);
  const latest = decisions[0];
  if (!latest) return null;
  return (
    <Panel
      title="Board decision"
      description="Where this job's board comes from: stock sheets on hand, or board ordered for it"
      contentClassName="grid gap-5"
      action={
        <div className="flex flex-wrap gap-1">
          {canSend && latest.status === "processed" && (
            <AskButton woNo={latest.woNo} variant="ghost" className="h-7 text-xs">
              Ask for another decision
            </AskButton>
          )}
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

/** Asks for a decision; also for a processed one that no longer holds (the sheets are spoiled, say). */
function AskButton({
  woNo,
  ...button
}: { readonly woNo: number } & Omit<ComponentProps<typeof Button>, "size" | "onClick">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" {...button} onClick={() => setOpen(true)} />
      <SendForBoardDecisionDialog woNo={woNo} open={open} onOpenChange={setOpen} />
    </>
  );
}

/**
 * "Send for board decision" on a job's page, while it has no decision waiting on someone and none
 * processed: after that the board is to issue or on its way, not to decide.
 */
export function SendForBoardDecisionButton({ woNo }: { readonly woNo: number }) {
  const result = useAtomValue(jobBoardDecisionsAtom(woNo));
  if (!AsyncResult.isSuccess(result)) return null;
  if (result.value.some((d) => d.status !== "cancelled")) return null;
  return (
    <AskButton woNo={woNo} variant="outline">
      <SplitIcon />
      Send for board decision
    </AskButton>
  );
}
