import { useAtomValue } from "@effect/atom-react";
import type { ApprovalStatus, Quote, QuoteBreak, QuoteEvent } from "@rl-one/domain";
import {
  changeFrom,
  type EarlierPrices,
  earlierPriceAt,
  hasNoCost,
  type QuotingContext,
  quoteEngine,
  unitPriceText,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertTriangleIcon, CheckIcon, SendIcon, Undo2Icon, XIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/app/page";
import { cellWithNote } from "@/components/data-table/condensed";
import { formatBreakTotalIn } from "@/components/quotes/break-total";
import { TickBox } from "@/components/tick-box";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { useQuoteCurrency } from "@/lib/customer-currency";
import { dateTime, formatCadIn, formatInteger, formatMoney } from "@/lib/format";
import { inToast } from "@/lib/in-toast";
import { openedLater } from "@/lib/preloadable";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import {
  decideQuoteAtom,
  quoteWorkflowKeys,
  quotingSetupAtom,
  withdrawQuoteAtom,
} from "@/rpc/quote-workflow";
import { AlsoBilled } from "./also-billed";
import {
  eitherOf,
  lastApprovalEvent,
  lastSubmission,
  NO_APPROVER,
  Note,
  useWhoApproves,
  who,
} from "./approval";
import { AskedFor } from "./asked-for";
import { earlierPricesOf } from "./earlier-prices";
import { approvalKey } from "./editor/badges";
import { Warnings } from "./editor/result-panels";
import { useMinMarginPct } from "./list-prices";
import { NotesEditor, notesFilled } from "./notes-editor";
import { BreakTable, Callout, Hint, NoteField, Num } from "./parts";
import {
  type PriceAnswers,
  PriceAnswersTable,
  PriceApprovals,
  priceDecisions,
} from "./price-answers";
import { marginText, QuotePriceCautions } from "./price-cautions";
import { noted, savedWarnings } from "./quote-copy";
import { TakeBackDialog } from "./take-back-dialog";
import { useQuotingContext } from "./use-quoting";

const SubmitDialog = openedLater(() => import("./submit-dialog").then((m) => m.SubmitDialog));

/**
 * Approval state and actions on a quote: submit with a note (author), approve / send back /
 * reject with a note (approver), margins vs the minimum. OWNER: quote workflow web agent.
 * Each action shows only when the user may call its RPC; margins need costs and prices.
 */
export interface ApprovalBarProps {
  readonly quote: Quote;
  readonly onChanged: (quote: Quote) => void;
  /**
   * Runs before the quote is submitted (the editor saves unsaved changes here, so the
   * approver sees what is on screen). Resolves the quote to submit, or null to stop.
   */
  readonly beforeSubmit?: (() => Promise<Quote | null>) | undefined;
  /** Runs before an approver approves, so any edits they made are saved first. */
  readonly beforeApprove?: (() => Promise<Quote | null>) | undefined;
  /** Whether the person looking wrote, priced or submitted it (may withdraw it from approval). */
  readonly viewerMayWithdraw?: boolean | undefined;
  /** Whether the person looking is a named approver (their edits keep the approval). */
  readonly viewerIsApprover?: boolean | undefined;
}

export const APPROVAL_LABELS: Record<ApprovalStatus, { label: string; tone: Tone }> = {
  none: { label: "Needs approval", tone: "warning" },
  submitted: { label: "Waiting for approval", tone: "info" },
  approved: { label: "Approved", tone: "success" },
  changes: { label: "Changes asked", tone: "warning" },
  rejected: { label: "Rejected", tone: "critical" },
};

const unitPrice = (v: number | null) => (v === null ? "—" : unitPriceText(v));

const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)}%`);

export function ApprovalBar({
  quote,
  onChanged,
  beforeSubmit,
  beforeApprove,
  viewerMayWithdraw,
  viewerIsApprover,
}: ApprovalBarProps) {
  const access = useAccess();
  const status = quote.approvalStatus;
  // Nothing to show when the settings need no approval for this quote.
  if (!quote.needsApproval && (status === "none" || status === "submitted")) return null;
  // Nor for a rebuild that keeps its item's prices: whether it takes the quote's is asked when
  // it is applied, and the status menu submits it for that, or to send it.
  if (approvalKey(quote) === null) return null;
  const seeMargins = access.can("margins.view") && access.can("prices.view");

  // A quote converted by AI goes to approval once someone has checked it.
  const held = quote.aiUnreviewed;
  const isOpen = quote.status === "draft" || quote.status === "sent";
  const last = lastApprovalEvent(quote.events);
  const lastSubmit = lastSubmission(quote.events);
  const look = APPROVAL_LABELS[status];

  let title: string;
  let body: ReactNode = null;
  switch (status) {
    case "approved":
      title = `Approved by ${who(last?.action === "approved" ? last : undefined)}`;
      body = (
        <>
          {last?.action === "approved" && (
            <>
              <When event={last} />
              <Note text={last.note} />
            </>
          )}
          {quote.approvedWithoutCost && quote.costMissingWhy !== null && (
            <p className="text-warning-ink text-sm">
              Approved without knowing the margin: {quote.costMissingWhy}.
            </p>
          )}
          <PriceApprovals quote={quote} />
          {isOpen && !quote.canApprove && !viewerIsApprover && (
            <Hint>
              Ready for the customer. Changing its prices, pallet price or inputs sends it back for
              approval
              {quote.priceApprovals.some((a) => a.minUnitPrice !== null)
                ? ", unless a typed price stays at or above its minimum."
                : "."}
            </Hint>
          )}
        </>
      );
      break;
    case "submitted":
      title =
        last?.action === "approval_taken_back"
          ? `Approval taken back by ${who(last)}`
          : `Approval requested by ${who(lastSubmit)}`;
      body = (
        <>
          {last?.action === "approval_taken_back" && (
            <>
              <When event={last} />
              <Note text={last.note} strong tone="warning" />
            </>
          )}
          {lastSubmit && (
            <>
              <When event={lastSubmit} />
              <Note text={lastSubmit.note} strong />
            </>
          )}
          {!quote.canApprove && <WaitsWith />}
          {!quote.canApprove && (
            <Hint>
              Only an approver can change the quote until it is decided
              {viewerMayWithdraw ? ". Withdraw it to change it." : "."}
            </Hint>
          )}
        </>
      );
      break;
    case "changes":
      title = `Changes asked by ${who(last?.action === "changes" ? last : undefined)}`;
      body = (
        <>
          {last?.action === "changes" && <Note text={last.note} strong tone="warning" />}
          <Hint>Update the quote, save it, then submit it again.</Hint>
        </>
      );
      break;
    case "rejected":
      title = `Rejected by ${who(last?.action === "rejected" ? last : undefined)}`;
      body = last?.action === "rejected" && <Note text={last.note} strong tone="critical" />;
      break;
    default:
      title =
        last?.action === "edited_after_approval"
          ? "Changed after approval: needs approval again"
          : last?.action === "withdrawn"
            ? `Withdrawn from approval by ${who(last)}`
            : "Needs approval before it goes to the customer";
      body = (
        <Hint>
          {held
            ? "AI converted this quote: check it and mark it checked, then submit it for approval."
            : "Printing for the customer, marking it sent and converting it open up once it is approved."}
          {seeMargins && <LowMargins quote={quote} />}
        </Hint>
      );
  }

  // An approver decides rather than submits, except their own quote that a colleague sent back.
  const sentBack = status === "changes" || status === "rejected";
  const canSubmit =
    access.canCall("submitQuote") &&
    !held &&
    isOpen &&
    (!quote.canApprove || (sentBack && viewerMayWithdraw === true)) &&
    status !== "submitted" &&
    status !== "approved";
  const canWithdraw =
    access.canCall("withdrawQuote") &&
    isOpen &&
    status === "submitted" &&
    // An approver who didn't ask decides it instead: approve, send back or reject.
    viewerMayWithdraw === true;
  const canDecide = access.canCall("decideQuote") && quote.canApprove && !held;

  return (
    <section
      aria-label="Approval"
      className={cn(
        "bg-card text-card-foreground shadow-card rounded-xl border-l-4 p-4 sm:p-5",
        look.tone === "success" && "border-l-success",
        look.tone === "warning" && "border-l-warning",
        look.tone === "info" && "border-l-info",
        look.tone === "critical" && "border-l-critical",
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={look.tone}>{look.label}</StatusBadge>
            <h2 className="text-sm font-semibold">{title}</h2>
          </div>
          {body}
        </div>
        {canSubmit && (
          <SubmitButton
            quote={quote}
            again={sentBack}
            onChanged={onChanged}
            beforeSubmit={beforeSubmit}
          />
        )}
        {canWithdraw && <WithdrawButton quote={quote} onChanged={onChanged} />}
        {quote.canTakeBackApproval && access.canCall("takeBackQuoteApproval") && (
          <TakeBackButton quote={quote} onChanged={onChanged} />
        )}
      </div>
      {isOpen && canDecide && status !== "approved" && (
        <ApproverPanel
          quote={quote}
          onChanged={onChanged}
          beforeApprove={beforeApprove}
          seeMargins={seeMargins}
        />
      )}
      {seeMargins && (canDecide || viewerIsApprover) && status === "approved" && (
        <MarginTable quote={quote} compact />
      )}
    </section>
  );
}

/** That a margin under the minimum is why even a small quote needs approval. */
function LowMargins({ quote }: { readonly quote: Quote }) {
  const min = useMinMarginPct();
  const low = quote.breaks.filter(
    (b) => (b.total ?? 0) > 0 && b.marginPct !== null && b.marginPct < min,
  );
  if (low.length === 0) return null;
  return ` The margin is under the ${pct(min)} minimum at ${low
    .map((b) => `${formatInteger(b.quantity)} (${pct(b.marginPct)})`)
    .join(", ")}, so it needs approval whatever it is worth.`;
}

function When({ event }: { readonly event: QuoteEvent }) {
  return <Hint>{dateTime(event.createdAt)}</Hint>;
}

// ---------------------------------------------------------------------------------------
// Author: submit

function SubmitButton({
  quote,
  again,
  onChanged,
  beforeSubmit,
}: {
  readonly quote: Quote;
  readonly again: boolean;
  readonly onChanged: (quote: Quote) => void;
  readonly beforeSubmit?: (() => Promise<Quote | null>) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  // Save first, so the dialog shows (and the approver gets) the prices on screen.
  const start = async () => {
    if (beforeSubmit) {
      setSaving(true);
      const saved = await beforeSubmit();
      setSaving(false);
      if (!saved) return;
    }
    setOpen(true);
  };
  return (
    <>
      <Button className="shrink-0" disabled={saving} onClick={() => void start()}>
        <SendIcon />
        {saving ? "Saving…" : again ? "Submit again" : "Submit for approval"}
      </Button>
      <SubmitDialog
        quote={quote}
        open={open}
        onOpenChange={setOpen}
        onDone={onChanged}
        beforeSubmit={beforeSubmit}
      />
    </>
  );
}

/** Whoever asked, or anyone else reading it: who the quote is waiting for. */
function WaitsWith() {
  const approvers = useWhoApproves();
  if (approvers === undefined) return null;
  return (
    <p className="text-sm">
      {approvers.able.length === 0 ? (
        NO_APPROVER
      ) : (
        <>
          Waiting for <span className="font-medium">{eitherOf(approvers.able)}</span> to approve it.
        </>
      )}
    </p>
  );
}

/** Why the quote needs an approver, and the minimum margin it is held to. */
function WhyApproval({ quote }: { readonly quote: Quote }) {
  const setup = useAtomValue(quotingSetupAtom);
  if (!AsyncResult.isSuccess(setup)) return null;
  const { autoApproveUnder, minMarginPct } = setup.value.settings.approval;
  const priced = quote.breaks.filter((b) => (b.total ?? 0) > 0);
  const top = Math.max(0, ...priced.map((b) => b.total ?? 0));
  const low =
    minMarginPct > 0 && priced.some((b) => b.marginPct !== null && b.marginPct < minMarginPct);
  const why =
    quote.costMissingWhy !== null
      ? "its margin can't be worked out"
      : autoApproveUnder <= 0
        ? "every quote that an approver didn't price needs approval"
        : top >= autoApproveUnder
          ? `its largest price, ${formatMoney(top)}, isn't under the ${formatMoney(autoApproveUnder)} that goes through without approval`
          : low
            ? "a margin is under the minimum, whatever the quote is worth"
            : "it was sent for approval";
  return (
    <p className="text-sm">
      <span className="font-medium">Why it needs approval:</span> {why}.{" "}
      <span className="font-medium">Minimum margin:</span>{" "}
      {minMarginPct > 0 ? pct(minMarginPct) : "none set"}.
    </p>
  );
}

// ---------------------------------------------------------------------------------------
// Whoever wrote, priced or submitted it: withdraw

function WithdrawButton({
  quote,
  onChanged,
}: {
  readonly quote: Quote;
  readonly onChanged: (quote: Quote) => void;
}) {
  const withdraw = useSave(
    withdrawQuoteAtom,
    quoteWorkflowKeys(quote.quoteNo),
    inToast("Couldn't withdraw the quote"),
  );
  const go = async () => {
    const saved = await withdraw.run({ quoteNo: quote.quoteNo });
    if (!saved) return;
    toast.success(`Quote ${quote.reference} withdrawn from approval`);
    onChanged(saved.value);
  };
  return (
    <Button
      variant="outline"
      className="shrink-0"
      disabled={withdraw.busy}
      onClick={() => void go()}
      title="Take it back out of approval to change it"
    >
      <Undo2Icon />
      {withdraw.busy ? "Withdrawing…" : "Withdraw"}
    </Button>
  );
}

// ---------------------------------------------------------------------------------------
// Approver: take back an approval

function TakeBackButton({
  quote,
  onChanged,
}: {
  readonly quote: Quote;
  readonly onChanged: (quote: Quote) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="shrink-0" onClick={() => setOpen(true)}>
        <Undo2Icon />
        Take back approval
      </Button>
      <TakeBackDialog quote={quote} open={open} onOpenChange={setOpen} onDone={onChanged} />
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Approver: decide

/** The board the quote is on, as its engine names it; null for staff who don't see the inputs. */
const boardOf = (quote: Quote, ctx: QuotingContext): string | null => {
  if (quote.inputs === null) return null;
  try {
    const engine = quoteEngine(quote.quoteType);
    return engine.describe(engine.normalize(quote.inputs, ctx), ctx).boardLabel;
  } catch {
    // Inputs saved by an older version of the type: the calculator says what is wrong.
    return null;
  }
};

type Decision = "approved" | "changes" | "rejected";

function ApproverPanel({
  quote,
  onChanged,
  beforeApprove,
  seeMargins,
}: {
  readonly quote: Quote;
  readonly onChanged: (quote: Quote) => void;
  readonly beforeApprove?: (() => Promise<Quote | null>) | undefined;
  /** Whether the approver may see costs and margins (the margin table). */
  readonly seeMargins: boolean;
}) {
  const decide = useSave(
    decideQuoteAtom,
    quoteWorkflowKeys(quote.quoteNo),
    inToast("Couldn't record the decision"),
  );
  const [comment, setComment] = useState("");
  const [answers, setAnswers] = useState<PriceAnswers>({});
  const [pending, setPending] = useState<Decision | null>(null);
  const [missing, setMissing] = useState(false);
  const [acceptNoCost, setAcceptNoCost] = useState(false);
  const [unticked, setUnticked] = useState(false);
  const commentBox = useRef<HTMLTextAreaElement>(null);
  const acceptBox = useRef<HTMLButtonElement>(null);
  const ctx = useQuotingContext();
  const submitted = quote.approvalStatus === "submitted";
  const warnings = savedWarnings(quote.results);

  const act = async (decision: Decision) => {
    const note = comment.trim();
    if (decision !== "approved" && note === "") {
      setMissing(true);
      commentBox.current?.focus();
      return;
    }
    setMissing(false);
    if (decision === "approved" && quote.costMissingWhy !== null && !acceptNoCost) {
      setUnticked(true);
      acceptBox.current?.focus();
      return;
    }
    const each = decision === "approved" ? priceDecisions(quote, answers) : { prices: [] };
    if (each.prices === undefined) {
      toast.error("Couldn't record the decision", { description: each.problem });
      return;
    }
    setPending(decision);
    if (decision === "approved" && beforeApprove && !(await beforeApprove())) {
      setPending(null);
      return;
    }
    const saved = await decide.run({
      quoteNo: quote.quoteNo,
      decision,
      ...noted(note),
      ...(each.prices.length === 0 ? {} : { prices: each.prices }),
      ...(decision === "approved" && acceptNoCost ? { acceptNoCost: true } : {}),
    });
    setPending(null);
    if (!saved) return;
    setComment("");
    setAnswers({});
    toast.success(
      decision === "approved"
        ? "Approved: it can go to the customer now"
        : decision === "changes"
          ? "Sent back with your comments"
          : "Quote rejected",
    );
    onChanged(saved.value);
  };

  return (
    <div className="mt-4 space-y-4 border-t pt-4">
      {seeMargins && <WhyApproval quote={quote} />}
      {quote.costMissingWhy !== null && (
        <Callout
          as="div"
          tone="critical"
          role="alert"
          aria-label="Cost missing"
          className="grid gap-2"
        >
          <p className="flex items-start gap-2">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              <b>The margin can't be worked out:</b> {quote.costMissingWhy}. The cost and price
              below are short of it. Price the board and save, or send it back.
            </span>
          </p>
          <TickBox
            ref={acceptBox}
            className="items-start gap-2"
            boxClassName="bg-background mt-0.5"
            labelClassName="font-medium"
            checked={acceptNoCost}
            aria-invalid={unticked || undefined}
            onChange={(on) => {
              setAcceptNoCost(on);
              setUnticked(false);
            }}
            label="Approve it anyway: I know its margin isn't known"
          />
          {unticked && <p className="text-xs">Tick this to approve the quote without that cost.</p>}
        </Callout>
      )}
      {seeMargins && <MarginTable quote={quote} />}
      <AlsoBilled quote={quote} />
      <QuotePriceCautions quote={quote} />
      <AskedFor asked={quote.asked} board={boardOf(quote, ctx)} />
      {warnings.length > 0 && (
        <div role="note" aria-label="Warnings on the quote" className="space-y-1">
          <h3 className="text-xs font-semibold">Warnings on the quote</h3>
          <Warnings warnings={warnings} />
        </div>
      )}
      {quote.breaks.length > 0 && (
        <details className="group rounded-md border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">
            Answer each price
            <span className="text-muted-foreground font-normal">
              {" "}
              · Approve approves them all unless you say otherwise here
            </span>
          </summary>
          <div className="space-y-2 pt-2">
            <PriceAnswersTable quote={quote} answers={answers} onChange={setAnswers} />
            <Hint>
              A price not approved comes off the customer's quote. With a minimum, the price can be
              typed down to it without asking again.
            </Hint>
          </div>
        </details>
      )}
      <details className="group rounded-md border px-3 py-2" open={notesFilled(quote.notesDoc)}>
        <summary className="cursor-pointer text-sm font-medium">
          Customer requirements
          {!notesFilled(quote.notesDoc) && (
            <span className="text-muted-foreground font-normal"> · none written</span>
          )}
        </summary>
        <div className="pt-2">
          <NotesEditor value={quote.notesDoc} onChange={() => {}} readOnly />
        </div>
      </details>
      <NoteField
        ref={commentBox}
        label={<>Comment {submitted ? "(needed to send back or reject)" : "(optional)"}</>}
        rows={2}
        value={comment}
        aria-invalid={missing || undefined}
        onType={(text) => {
          setComment(text);
          setMissing(false);
        }}
        placeholder="e.g. Bring the 1,000 break up to the minimum margin and confirm the board grade"
      >
        {missing && (
          <p className="text-critical-ink text-xs">
            Write what needs to change, or why it's rejected.
          </p>
        )}
      </NoteField>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void act("approved")} disabled={pending !== null}>
          <CheckIcon />
          {pending === "approved" ? "Approving…" : "Approve"}
        </Button>
        {submitted && (
          <>
            <Button
              variant="outline"
              onClick={() => void act("changes")}
              disabled={pending !== null}
            >
              <Undo2Icon />
              {pending === "changes" ? "Sending…" : "Send back with comments"}
            </Button>
            <Button
              variant="destructive"
              onClick={() => void act("rejected")}
              disabled={pending !== null}
            >
              <XIcon />
              {pending === "rejected" ? "Rejecting…" : "Reject"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** How a requote's price differs from the one the customer has, under the price. */
function PriceChange({
  earlier,
  of,
}: {
  readonly earlier: EarlierPrices | null;
  readonly of: QuoteBreak;
}) {
  const was = earlierPriceAt(earlier, of.quantity);
  const change = was === null || of.unitPrice === null ? null : changeFrom(was, of.unitPrice);
  if (was === null || change === null) return null;
  return (
    <span
      className={cn(
        "text-xs",
        (of.unitPrice ?? 0) < was ? "text-warning-ink font-medium" : "text-muted-foreground",
      )}
    >
      {change}
    </span>
  );
}

/** Each break's cost, price and margin, against the minimum margin in the settings. */
function MarginTable({ quote, compact }: { readonly quote: Quote; readonly compact?: boolean }) {
  const minMargin = useMinMarginPct();
  const currency = useQuoteCurrency(quote);
  const breaks = quote.breaks;
  if (breaks.length === 0) {
    return <p className="text-muted-foreground mt-3 text-sm">No price breaks yet.</p>;
  }
  const below = (b: QuoteBreak) =>
    b.unitPrice !== null && b.unitCost !== null && b.unitPrice < b.unitCost;
  const low = (b: QuoteBreak) => minMargin > 0 && b.marginPct !== null && b.marginPct < minMargin;
  const unknown = quote.costMissingWhy !== null || quote.costMissing;
  const earlier = earlierPricesOf(quote);
  const belowCost = breaks.filter(below);
  const lowMargin = breaks.filter(low);

  return (
    <div className={cn("space-y-2", compact && "mt-3")}>
      <BreakTable
        className="min-w-[480px]"
        heads={[
          "Quantity",
          "Cost / pc",
          earlier?.reference,
          "Price / pc",
          "Total cost",
          "Total price",
          "Margin",
        ]}
      >
        {breaks.map((b) => (
          <tr
            key={b.seq}
            className={cn("border-t", (below(b) || low(b)) && "bg-critical-soft text-critical-ink")}
          >
            <Num>{formatInteger(b.quantity)}</Num>
            <Num>{unitPrice(b.unitCost)}</Num>
            {earlier && (
              <Num className="text-muted-foreground">
                {formatCadIn(earlierPriceAt(earlier, b.quantity), currency, unitPriceText)}
              </Num>
            )}
            <Num>
              <span className={cn(cellWithNote, "justify-end")}>
                {formatCadIn(b.unitPrice, currency, unitPriceText)}
                {b.priceOverride && (
                  <span className="text-muted-foreground text-xs">typed price</span>
                )}
                <PriceChange earlier={earlier} of={b} />
              </span>
            </Num>
            <Num>{formatMoney(b.unitCost === null ? null : b.unitCost * b.quantity)}</Num>
            <Num>{formatBreakTotalIn(b, currency)}</Num>
            <Num className="font-semibold">
              {unknown && b.marginPct === null ? "not known" : marginText(b)}
            </Num>
          </tr>
        ))}
      </BreakTable>
      {belowCost.length > 0 || lowMargin.length > 0 ? (
        <Callout as="div" tone="critical" role="alert" className="flex gap-2">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
          <div>
            {belowCost.length > 0 && (
              <p>
                Priced below cost at {belowCost.map((b) => formatInteger(b.quantity)).join(", ")}.
              </p>
            )}
            {lowMargin.length > 0 && (
              <p>
                Margin under the {pct(minMargin)} minimum at{" "}
                {lowMargin
                  .map((b) => `${formatInteger(b.quantity)} (${pct(b.marginPct)})`)
                  .join(", ")}
                .
              </p>
            )}
          </div>
        </Callout>
      ) : (
        minMargin > 0 &&
        !unknown &&
        !breaks.some(hasNoCost) && (
          <p className="text-success-ink text-xs">
            Every break is at or above the {pct(minMargin)} minimum margin.
          </p>
        )
      )}
    </div>
  );
}
