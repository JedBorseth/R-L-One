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
  IsoDate,
  otherComponentName,
} from "@rl-one/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import {
  CircleAlertIcon,
  ClipboardListIcon,
  HistoryIcon,
  InfoIcon,
  LightbulbIcon,
  Loader2Icon,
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
import { CustomerLink, JobLink, OrderRef, PurchaseOrderLink, SpecLink } from "@/components/links";
import { OrderJobSheetPanel } from "@/components/orders/line-jobs";
import { describeFailure } from "@/components/production/status";
import { withMillScoresLabel } from "@/components/purchasing/mill-scores";
import {
  badPriceText,
  dayPassedText,
  isBadPrice,
  manyTimesText,
} from "@/components/purchasing/order-checks";
import {
  ChosenStockSheet,
  type StockBoardJob,
  StockBoardPicker,
  type StockSheetUse,
} from "@/components/purchasing/stock-board-picker";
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
import {
  date,
  dateTime,
  formatMoney,
  formatMoneyIn,
  formatNumber,
  moneyUnit,
  qty,
} from "@/lib/format";
import { describePartNo, sheetSizeText } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  boardDecisionKeys,
  boardDecisionOptionsAtom,
  cancelBoardDecisionAtom,
  decideBoardSourcingAtom,
  jobBoardDecisionsAtom,
  processBoardDecisionAtom,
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

export function BoardDecisionStatusBadge({ status }: { readonly status: BoardDecisionStatus }) {
  return <StatusBadge tone={statusTone[status]}>{statusText[status]}</StatusBadge>;
}

/**
 * The decision in words, the sheet size first: "Stock sheets: 175 of 48 × 96 in, 4 up
 * (ECT 32 C-48x96)", "Order 350 sheets of 37.625 × 46 in, 2 up, from …".
 */
export const decisionText = (d: BoardDecision): string => {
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
    }${d.dueOn ? `, due ${date(d.dueOn)}` : ""}${d.pricePerMsf !== null ? ` at ${formatMoney(d.pricePerMsf)}/MSF` : ""}${others}`;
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
        <span className="text-warning-ink font-medium">Reprint needed</span>
        <span className="text-muted-foreground block">{d.jobSheetVoidNote}</span>
      </>
    );
  }
  return (
    <>
      Not printed yet
      {d.status === "awaiting_decision" && (
        <span className="text-muted-foreground"> · not needed to decide the board</span>
      )}
    </>
  );
}

/**
 * "Board needed by" and "Customer due", side by side, the same on Board decisions and Board to
 * order: when the job's board is needed (marked an estimate when nothing is planned and the
 * order gave no board date), and the customer's due date from the order.
 */
export function BoardDates({
  neededBy,
  estimated,
  customerDueOn,
}: {
  readonly neededBy: string;
  readonly estimated: boolean;
  readonly customerDueOn: string;
}) {
  return (
    <>
      <span data-testid="board-needed-by">
        Board needed by {date(neededBy)}
        {estimated && (
          <span
            className="text-muted-foreground"
            title="Nothing is planned for the job yet: worked out from the customer's due date, less the board lead days on Setup › Production calendar."
          >
            {" "}
            (estimate)
          </span>
        )}
      </span>
      <span data-testid="customer-due">Customer due {date(customerDueOn)}</span>
    </>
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

/**
 * One decision with what the signed-in user can do next: decide or send back (the decider),
 * raise the PO or print the job sheet (purchasing), send again or cancel (the office).
 */
export function BoardDecisionCard({
  decision: d,
  showJob = true,
  onDecide,
}: {
  readonly decision: BoardDecision;
  /** Off on the job's own page. */
  readonly showJob?: boolean;
  /**
   * Opens the decision above the list: the card leaves its list as soon as somebody else
   * decides, and a dialog of its own would go with it.
   */
  readonly onDecide?: (() => void) | undefined;
}) {
  const { user, canCall } = useAccess();
  const navigate = useNavigate();
  const [deciding, setDeciding] = useState(false);
  const [returning, setReturning] = useState(false);
  const [resending, setResending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [viewingSheet, setViewingSheet] = useState(false);
  const [showHistory, setShowHistory] = useState(!showJob);
  const [busy, setBusy] = useState(false);
  const process = useAtomSet(processBoardDecisionAtom, { mode: "promiseExit" });
  const returnIt = useAtomSet(returnBoardDecisionAtom, { mode: "promiseExit" });
  const cancel = useAtomSet(cancelBoardDecisionAtom, { mode: "promiseExit" });

  const canDecide = canCall("decideBoardSourcing");
  const canProcess = canCall("processBoardDecision");
  const office = canSendForBoardDecision(user.permissions);
  const open =
    d.status === "awaiting_decision" || d.status === "decided" || d.status === "returned";
  const cover = coverText(d);
  // Read as production's when allowed, else as the order's.
  const sheetOfOrder = canCall("getJobSheet") ? null : d.salesOrderNo;
  const seesSheet =
    canCall("getJobSheet") || (d.salesOrderNo !== null && canCall("getOrderJobSheet"));

  const onProcess = async () => {
    setBusy(true);
    const exit = await process({ payload: { id: d.id }, reactivityKeys: boardDecisionKeys });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      toast.error("Couldn't process the board decision", { description: describeFailure(exit) });
      return;
    }
    const po = exit.value.purchaseOrder;
    const others = exit.value.otherOrders.map((o) => o.poNo).join(", ");
    const rest = others
      ? { description: `Board PO ${others} raised for the job's other components` }
      : undefined;
    if (po) {
      toast.success(`Board PO ${po.poNo} raised for job ${d.woNo}`, rest);
    } else {
      toast.success(`Job ${d.woNo} is on stock sheets: print its job sheet`, rest);
      void navigate({ to: "/production/$woNo/print", params: { woNo: String(d.woNo) } });
    }
  };

  return (
    <article
      className="grid gap-3"
      aria-label={`Board decision for job ${d.woNo}`}
      data-testid={`board-decision-${d.woNo}`}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {showJob && (
          <span className="font-semibold">
            Job <JobLink woNo={d.woNo}>{d.woNo}</JobLink>
          </span>
        )}
        <BoardDecisionStatusBadge status={d.status} />
        {showJob && d.salesOrderNo !== null && (
          <OrderRef customerPo={d.customerPo} orderNo={d.salesOrderNo} lineNo={d.lineNo} />
        )}
        {showJob && d.customerCode && (
          <CustomerLink code={d.customerCode}>{d.customerName ?? d.customerCode}</CustomerLink>
        )}
        {showJob && (
          <span className="text-muted-foreground text-sm">
            {d.specNo ? (
              <>
                Item <SpecLink specNo={d.specNo} /> ·{" "}
              </>
            ) : null}
            {d.description}
          </span>
        )}
      </div>
      {showJob && (
        <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm tabular">
          <span>{qty(d.jobQuantity)} off</span>
          <BoardDates
            neededBy={d.boardRequiredOn}
            estimated={d.boardRequiredEstimated}
            customerDueOn={d.customerDueOn}
          />
          {d.grade && (
            <span>
              <Code>{d.grade}</Code>
            </span>
          )}
          {cover && <span className="text-warning-ink font-medium">Already {cover}</span>}
        </div>
      )}

      <dl className="grid gap-1.5 text-sm sm:grid-cols-[9rem_1fr]">
        <dt className="text-muted-foreground">Sent</dt>
        <dd>
          {d.sentByName ?? "—"} · {dateTime(d.sentAt)}
          {d.sendNote && (
            <span className="text-muted-foreground block whitespace-pre-wrap">“{d.sendNote}”</span>
          )}
        </dd>
        {showJob && (
          <>
            <dt className="text-muted-foreground">Job sheet (docket)</dt>
            <dd data-testid={`job-sheet-${d.woNo}`}>
              <JobSheetState decision={d} />
            </dd>
          </>
        )}
        {d.choice !== null && (
          <>
            <dt className="text-muted-foreground">Decision</dt>
            <dd>
              <span className="font-medium" data-testid={`decision-${d.woNo}`}>
                {decisionText(d)}
              </span>
              <span className="text-muted-foreground block">
                {d.decidedByName ?? "—"} · {dateTime(d.decidedAt)}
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
                {d.returnedByName ?? "—"} · {dateTime(d.returnedAt)}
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
        {d.status === "processed" && (
          <>
            <dt className="text-muted-foreground">Processed</dt>
            <dd>
              {d.poNo !== null ? (
                <>
                  Board <PurchaseOrderLink poNo={d.poNo}>PO {d.poNo}</PurchaseOrderLink>
                </>
              ) : (
                "Job sheet with the stock sheet"
              )}
              <span className="text-muted-foreground">
                {" "}
                · {d.processedByName ?? "—"} · {dateTime(d.processedAt)}
              </span>
            </dd>
          </>
        )}
        {d.status === "cancelled" && (
          <>
            <dt className="text-muted-foreground">Cancelled</dt>
            <dd>
              {d.cancelReason || "No reason given"}
              <span className="text-muted-foreground"> · {dateTime(d.cancelledAt)}</span>
            </dd>
          </>
        )}
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        {canDecide && (d.status === "awaiting_decision" || d.status === "decided") && (
          <>
            <Button size="sm" onClick={onDecide ?? (() => setDeciding(true))}>
              {d.status === "decided" ? "Change decision" : "Decide"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setReturning(true)}>
              <UndoIcon />
              Send back
            </Button>
          </>
        )}
        {canProcess && d.status === "decided" && (
          <Button size="sm" onClick={onProcess} disabled={busy}>
            {busy ? (
              <Loader2Icon className="animate-spin" />
            ) : d.choice === "order" ? (
              <ShoppingCartIcon />
            ) : (
              <PrinterIcon />
            )}
            {d.choice === "order" ? "Raise board PO" : "Process and print job sheet"}
          </Button>
        )}
        {d.status === "processed" && d.choice === "stock" && d.jobStatus !== "cancelled" && (
          <Button size="sm" variant="outline" asChild>
            <Link to="/production/$woNo/print" params={{ woNo: String(d.woNo) }}>
              <PrinterIcon />
              Print job sheet
            </Link>
          </Button>
        )}
        {showJob && seesSheet && (
          <Button size="sm" variant="outline" onClick={() => setViewingSheet(true)}>
            <ClipboardListIcon />
            View job sheet
          </Button>
        )}
        {office && d.status === "returned" && (
          <Button size="sm" onClick={() => setResending(true)}>
            <SendIcon />
            Send again
          </Button>
        )}
        {office && open && (
          <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}>
            <XIcon />
            Cancel decision
          </Button>
        )}
        {showJob && d.events.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            aria-expanded={showHistory}
            onClick={() => setShowHistory((v) => !v)}
          >
            <HistoryIcon />
            History
          </Button>
        )}
      </div>
      {showHistory && <BoardDecisionHistory decision={d} />}
      {showJob && seesSheet && (
        <OrderJobSheetPanel
          orderNo={sheetOfOrder}
          woNo={viewingSheet ? d.woNo : null}
          onOpenChange={setViewingSheet}
        />
      )}

      {deciding && (
        <DecideDialog decisionId={d.id} woNo={d.woNo} onClose={() => setDeciding(false)} />
      )}
      <NoteDialog
        open={returning}
        onOpenChange={setReturning}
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
      <AnswerBoardDecisionDialog decision={d} open={resending} onOpenChange={setResending} />
      <NoteDialog
        open={cancelling}
        onOpenChange={setCancelling}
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
    </article>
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
        {error && <ErrorLine message={error} />}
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

function ErrorLine({ message }: { readonly message: string }) {
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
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
  const fit = blanksOnSheet(p.blankW, p.blankL, sheet.sheetW, sheet.sheetL, p.rotate);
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
  const linePrice = price ?? listPrice;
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
          supplier: option,
          pricePerMsf: price ?? null,
          suppliers: p.suppliers,
          stockSheets: p.stockSheets,
        })
      : [];
  const covered = p.orderedSheets + p.heldSheets + p.issuedSheets;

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
      toast.success(`Board decided for job ${d.woNo}`, { description: decisionText(exit.value) });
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
          <BoardDates
            neededBy={p.requiredBy}
            estimated={p.requiredByEstimated}
            customerDueOn={p.customerDueOn}
          />
          <span>
            <Code>{p.grade}</Code>
          </span>
          {p.sheetDeckle16ths > 0 && (
            <span>
              Item's sheet {sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths)} ({p.numberUp} up):{" "}
              {qty(p.neededSheets)} sheets
            </span>
          )}
        </div>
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
        </div>
      ) : p.problem !== null ? (
        <ErrorLine message={p.problem} />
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
                      {s.byRule ? " (preferred supplier)" : s.preferred ? " (item's supplier)" : ""}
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
                <Input
                  id={`${id}-price`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  className="tabular"
                  placeholder={listPrice === null ? "No price" : String(listPrice)}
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
              ? ` · ${formatMoneyIn(value, option?.currencyCode ?? "CAD")}`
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
      {error && <ErrorLine message={error} />}
      <DialogFooter>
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
export function JobBoardDecisions({ woNo }: { readonly woNo: number }) {
  const result = useAtomValue(jobBoardDecisionsAtom(woNo));
  if (!AsyncResult.isSuccess(result) || result.value.length === 0) return null;
  const decisions = [...result.value].reverse();
  return (
    <Panel
      title="Board decision"
      description="Where this job's board comes from: stock sheets on hand, or board ordered for it"
      contentClassName="grid gap-5"
      action={
        <Button variant="ghost" size="sm" className="h-7 text-xs" asChild>
          <Link to="/board-decisions">All board decisions</Link>
        </Button>
      }
    >
      {decisions.map((d, i) => (
        <div key={d.id} className={cn(i > 0 && "border-t pt-4")}>
          <BoardDecisionCard decision={d} showJob={false} />
        </div>
      ))}
    </Panel>
  );
}

/** "Send for board decision" on a job's page, while it has no decision waiting on someone. */
export function SendForBoardDecisionButton({ woNo }: { readonly woNo: number }) {
  const [open, setOpen] = useState(false);
  const result = useAtomValue(jobBoardDecisionsAtom(woNo));
  if (!AsyncResult.isSuccess(result)) return null;
  const waiting = result.value.some(
    (d) => d.status === "awaiting_decision" || d.status === "decided" || d.status === "returned",
  );
  if (waiting) return null;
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
