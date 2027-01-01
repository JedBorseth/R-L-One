import { useAtomSet, useAtomValue } from "@effect/atom-react";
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
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertTriangleIcon, CheckIcon, SendIcon, Undo2Icon, XIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/app/page";
import { cellWithNote, condensedTable } from "@/components/data-table/condensed";
import { formatBreakTotalIn } from "@/components/quotes/break-total";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useQuoteCurrency } from "@/lib/customer-currency";
import { describeExit } from "@/lib/errors";
import { dateTime, formatCadIn, formatInteger, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  decideQuoteAtom,
  quoteWorkflowKeys,
  quotingSetupAtom,
  submitQuoteAtom,
  takeBackQuoteApprovalAtom,
  withdrawQuoteAtom,
} from "@/rpc/quote-workflow";
import { AlsoBilled } from "./also-billed";
import { type QuoteApprovers, useQuoteApprovers } from "./approvers";
import { AskedFor } from "./asked-for";
import { earlierPricesOf } from "./earlier-prices";
import { approvalKey } from "./editor/badges";
import { Warnings } from "./editor/result-panels";
import { NotesEditor, notesFilled } from "./notes-editor";
import {
  type PriceAnswers,
  PriceAnswersTable,
  PriceApprovals,
  priceDecisions,
} from "./price-answers";
import { marginText, QuotePriceCautions } from "./price-cautions";
import { marginTone } from "./price-table";
import { useQuotingContext } from "./use-quoting";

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

const APPROVAL_ACTIONS = new Set<QuoteEvent["action"]>([
  "submitted",
  "withdrawn",
  "approved",
  "changes",
  "rejected",
  "approval_taken_back",
  "edited_after_approval",
]);

const lastApprovalEvent = (events: ReadonlyArray<QuoteEvent>, action?: QuoteEvent["action"]) =>
  [...events]
    .filter((e) => (action ? e.action === action : APPROVAL_ACTIONS.has(e.action)))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)[0];

/** The last time the quote was submitted for approval. */
export const lastSubmission = (events: ReadonlyArray<QuoteEvent>) =>
  lastApprovalEvent(events, "submitted");

/**
 * Whether the quote is held for an approver other than the person looking. One still marked
 * submitted that no longer needs approval (the settings changed) is held for nobody.
 */
export const waitsForApprover = (
  quote: Pick<Quote, "approvalStatus" | "needsApproval" | "canApprove">,
) => quote.approvalStatus === "submitted" && quote.needsApproval && !quote.canApprove;

const who = (e: QuoteEvent | undefined) => e?.createdByName ?? e?.createdBy ?? "someone";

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
          {last?.action === "approved" && <When event={last} />}
          {last?.action === "approved" && <Note text={last.note} />}
          {quote.approvedWithoutCost && quote.costMissingWhy !== null && (
            <p className="text-warning-ink text-sm">
              Approved without knowing the margin: {quote.costMissingWhy}.
            </p>
          )}
          <PriceApprovals quote={quote} />
          {isOpen && !quote.canApprove && !viewerIsApprover && (
            <p className="text-muted-foreground text-xs">
              Ready for the customer. Changing its prices, pallet price or inputs sends it back for
              approval
              {quote.priceApprovals.some((a) => a.minUnitPrice !== null)
                ? ", unless a typed price stays at or above its minimum."
                : "."}
            </p>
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
          {lastSubmit && <When event={lastSubmit} />}
          {lastSubmit && <Note text={lastSubmit.note} strong />}
          {!quote.canApprove && <WaitsWith />}
          {!quote.canApprove && (
            <p className="text-muted-foreground text-xs">
              Only an approver can change the quote until it is decided
              {viewerMayWithdraw ? ". Withdraw it to change it." : "."}
            </p>
          )}
        </>
      );
      break;
    case "changes":
      title = `Changes asked by ${who(last?.action === "changes" ? last : undefined)}`;
      body = (
        <>
          {last?.action === "changes" && <Note text={last.note} strong tone="warning" />}
          <p className="text-muted-foreground text-xs">
            Update the quote, save it, then submit it again.
          </p>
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
        <p className="text-muted-foreground text-xs">
          {held
            ? "AI converted this quote: check it and mark it checked, then submit it for approval."
            : "Printing for the customer, marking it sent and converting it open up once it is approved."}
          {seeMargins && <LowMargins quote={quote} />}
        </p>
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
  const setup = useAtomValue(quotingSetupAtom);
  const min = AsyncResult.isSuccess(setup) ? setup.value.settings.approval.minMarginPct : 0;
  const low = quote.breaks.filter(
    (b) => (b.total ?? 0) > 0 && b.marginPct !== null && b.marginPct < min,
  );
  if (low.length === 0) return null;
  return ` The margin is under the ${pct(min)} minimum at ${low
    .map((b) => `${formatInteger(b.quantity)} (${pct(b.marginPct)})`)
    .join(", ")}, so it needs approval whatever it is worth.`;
}

function When({ event }: { readonly event: QuoteEvent }) {
  return <p className="text-muted-foreground text-xs">{dateTime(event.createdAt)}</p>;
}

function Note({
  text,
  strong,
  tone,
}: {
  readonly text: string;
  readonly strong?: boolean;
  readonly tone?: "warning" | "critical";
}) {
  if (text.trim() === "") return null;
  return (
    <p
      className={cn(
        "rounded-md px-3 py-2 text-sm whitespace-pre-wrap break-words",
        tone === "warning"
          ? "bg-warning-soft text-warning-ink"
          : tone === "critical"
            ? "bg-critical-soft text-critical-ink"
            : "bg-muted",
        strong && "font-medium",
      )}
    >
      {text}
    </p>
  );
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
        onChanged={onChanged}
        beforeSubmit={beforeSubmit}
      />
    </>
  );
}

/** Submits a quote for approval with a note; the caller has saved it. */
export function SubmitDialog({
  quote,
  open,
  onOpenChange,
  onChanged,
  beforeSubmit,
}: {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onChanged: (quote: Quote) => void;
  readonly beforeSubmit?: (() => Promise<Quote | null>) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Submit quote {quote.reference} for approval</DialogTitle>
          <DialogDescription>
            {quote.needsApproval
              ? "An approver checks the prices and margins, then approves it or sends it back with comments. You're notified of the answer."
              : "This quote needs no approval. Submitted, it waits on Needs my approval and can't go to the customer until you or another approver approves it, or you withdraw it."}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <SubmitForm
            quote={quote}
            onClose={() => onOpenChange(false)}
            onChanged={onChanged}
            beforeSubmit={beforeSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SubmitForm({
  quote,
  onClose,
  onChanged,
  beforeSubmit,
}: {
  readonly quote: Quote;
  readonly onClose: () => void;
  readonly onChanged: (quote: Quote) => void;
  readonly beforeSubmit?: (() => Promise<Quote | null>) | undefined;
}) {
  const submit = useAtomSet(submitQuoteAtom, { mode: "promiseExit" });
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const noteId = useId();
  const currency = useQuoteCurrency(quote);
  const access = useAccess();
  const seeMargins = access.can("margins.view") && access.can("prices.view");
  const setup = useAtomValue(quotingSetupAtom);
  const minMargin = AsyncResult.isSuccess(setup) ? setup.value.settings.approval.minMarginPct : 0;
  const last = lastApprovalEvent(quote.events);
  const answered = last?.action === "changes" || last?.action === "rejected" ? last : null;
  const noBreaks = quote.breaks.length === 0;
  const noCustomer = quote.customerCode === null;

  const go = async () => {
    setPending(true);
    // Anything changed since the dialog opened is saved too (a no-op when nothing did).
    if (beforeSubmit && !(await beforeSubmit())) {
      setPending(false);
      return;
    }
    const exit = await submit({
      payload: { quoteNo: quote.quoteNo, ...(note.trim() === "" ? {} : { note: note.trim() }) },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      const q = exit.value;
      toast.success(
        q.approvalStatus === "approved"
          ? "Auto-approved: under the approval limit"
          : `Quote ${quote.reference} submitted for approval`,
      );
      onChanged(q);
      onClose();
      return;
    }
    toast.error("Couldn't submit the quote", { description: describeExit(exit) ?? undefined });
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      {answered !== null && (
        <div
          role="note"
          className="bg-warning-soft text-warning-ink grid gap-1 rounded-md px-3 py-2 text-sm"
        >
          <p className="font-medium">
            {answered.action === "rejected" ? "Rejected" : "Sent back"} by {who(answered)}. Check
            that this is done before it goes again:
          </p>
          <Note text={answered.note} strong tone="warning" />
        </div>
      )}
      {noCustomer && (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          Pick a customer on the quote before submitting it for approval.
        </p>
      )}
      {noBreaks ? (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          This quote has no prices yet. Add a quantity and save it first.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className={cn("w-full text-sm", condensedTable)}>
            <thead className="text-muted-foreground bg-muted/50 text-xs">
              <tr>
                <th className="px-3 py-2 text-right font-medium">Quantity</th>
                <th className="px-3 py-2 text-right font-medium">Unit price</th>
                <th className="px-3 py-2 text-right font-medium">Total</th>
                {seeMargins && <th className="px-3 py-2 text-right font-medium">Margin</th>}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {quote.breaks.map((b) => (
                <tr key={b.seq} className="border-t">
                  <td className="px-3 py-1.5 text-right">{formatInteger(b.quantity)}</td>
                  <td className="px-3 py-1.5 text-right">
                    {formatCadIn(b.unitPrice, currency, unitPriceText)}
                  </td>
                  <td className="px-3 py-1.5 text-right">{formatBreakTotalIn(b, currency)}</td>
                  {seeMargins && (
                    <td
                      className={cn(
                        "px-3 py-1.5 text-right font-medium",
                        hasNoCost(b)
                          ? "text-warning-ink"
                          : b.marginPct !== null && marginTone(b.marginPct, minMargin),
                      )}
                    >
                      {marginText(b)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {quote.costMissingWhy !== null && (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          The margin can't be worked out: {quote.costMissingWhy}. The approver sees this and has to
          accept it.
        </p>
      )}
      <QuotePriceCautions quote={quote} />
      {!notesFilled(quote.notesDoc) && (
        <p className="text-muted-foreground text-sm">
          The customer requirements page is empty; the approver will see that.
        </p>
      )}
      <GoesTo />
      <div className="grid gap-2">
        <Label htmlFor={noteId}>Note to the approver</Label>
        <Textarea
          id={noteId}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Target price, competitor, rush, anything unusual…"
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || noBreaks || noCustomer}>
          {pending ? "Submitting…" : "Submit for approval"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Who can answer a quote now; undefined until known, or when no approver is named. */
function useWhoApproves() {
  const setup = useAtomValue(quotingSetupAtom);
  const named = AsyncResult.isSuccess(setup) ? setup.value.settings.approval.approvers : [];
  const approvers = useQuoteApprovers(named);
  return named.length === 0 ? undefined : approvers;
}

const eitherOf = (people: QuoteApprovers["able"]) =>
  new Intl.ListFormat("en", { type: "disjunction" }).format(
    people.map((person) => person.name || person.email),
  );

/** Whoever asked, or anyone else reading it: who the quote is waiting for. */
function WaitsWith() {
  const approvers = useWhoApproves();
  if (approvers === undefined) return null;
  return (
    <p className="text-sm">
      {approvers.able.length === 0 ? (
        "Nobody in RL One can approve quotes at the moment. Ask an admin to give someone the Quoting or Manager role."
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

/** Who the quote goes to, by name: they are notified as it is submitted. */
function GoesTo() {
  const approvers = useWhoApproves();
  if (approvers === undefined) return null;
  if (approvers.able.length === 0) {
    return (
      <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
        Nobody in RL One can approve quotes at the moment. Ask an admin to give someone the Quoting
        or Manager role.
      </p>
    );
  }
  return (
    <p className="text-sm">
      Goes to <span className="font-medium">{eitherOf(approvers.able)}</span>. They're notified now,
      and each working morning while it waits.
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
  const withdraw = useAtomSet(withdrawQuoteAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const go = async () => {
    setPending(true);
    const exit = await withdraw({
      payload: { quoteNo: quote.quoteNo },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Quote ${quote.reference} withdrawn from approval`);
      onChanged(exit.value);
      return;
    }
    toast.error("Couldn't withdraw the quote", { description: describeExit(exit) ?? undefined });
  };
  return (
    <Button
      variant="outline"
      className="shrink-0"
      disabled={pending}
      onClick={() => void go()}
      title="Take it back out of approval to change it"
    >
      <Undo2Icon />
      {pending ? "Withdrawing…" : "Withdraw"}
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
      <TakeBackDialog quote={quote} open={open} onOpenChange={setOpen} onChanged={onChanged} />
    </>
  );
}

/** Takes an approval back, with why; the quote waits for approval again. */
export function TakeBackDialog({
  quote,
  open,
  onOpenChange,
  onChanged,
}: {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onChanged: (quote: Quote) => void;
}) {
  const takeBack = useAtomSet(takeBackQuoteApprovalAtom, { mode: "promiseExit" });
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const noteId = useId();
  const go = async () => {
    setPending(true);
    const exit = await takeBack({
      payload: { quoteNo: quote.quoteNo, ...(note.trim() === "" ? {} : { note: note.trim() }) },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Quote ${quote.reference} is waiting for approval again`);
      onOpenChange(false);
      setNote("");
      onChanged(exit.value);
      return;
    }
    toast.error("Couldn't take the approval back", {
      description: describeExit(exit) ?? undefined,
    });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Take back approval of quote {quote.reference}</DialogTitle>
          <DialogDescription>
            It waits for approval again, and can't go to the customer until then.
            {quote.status === "sent" && " The customer already has the prices sent."} Its author is
            told.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor={noteId}>
              Why <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Textarea id={noteId} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Take back approval"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------
// Approver: decide

/** What the engine warned of when the quote was saved; none for staff who don't see the results. */
const savedWarnings = (results: unknown): ReadonlyArray<string> => {
  const warnings = (results as { readonly warnings?: unknown } | null)?.warnings;
  return Array.isArray(warnings) ? warnings.filter((w) => typeof w === "string") : [];
};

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
  const decide = useAtomSet(decideQuoteAtom, { mode: "promiseExit" });
  const [comment, setComment] = useState("");
  const [answers, setAnswers] = useState<PriceAnswers>({});
  const [pending, setPending] = useState<null | "approved" | "changes" | "rejected">(null);
  const [missing, setMissing] = useState(false);
  const [acceptNoCost, setAcceptNoCost] = useState(false);
  const [unticked, setUnticked] = useState(false);
  const commentId = useId();
  const acceptId = useId();
  const ctx = useQuotingContext();
  const submitted = quote.approvalStatus === "submitted";
  const warnings = savedWarnings(quote.results);

  const act = async (decision: "approved" | "changes" | "rejected") => {
    const note = comment.trim();
    if (decision !== "approved" && note === "") {
      setMissing(true);
      document.getElementById(commentId)?.focus();
      return;
    }
    setMissing(false);
    if (decision === "approved" && quote.costMissingWhy !== null && !acceptNoCost) {
      setUnticked(true);
      document.getElementById(acceptId)?.focus();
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
    const exit = await decide({
      payload: {
        quoteNo: quote.quoteNo,
        decision,
        ...(note === "" ? {} : { note }),
        ...(each.prices.length === 0 ? {} : { prices: each.prices }),
        ...(decision === "approved" && acceptNoCost ? { acceptNoCost: true } : {}),
      },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(null);
    if (Exit.isSuccess(exit)) {
      setComment("");
      setAnswers({});
      toast.success(
        decision === "approved"
          ? "Approved: it can go to the customer now"
          : decision === "changes"
            ? "Sent back with your comments"
            : "Quote rejected",
      );
      onChanged(exit.value);
      return;
    }
    toast.error("Couldn't record the decision", { description: describeExit(exit) ?? undefined });
  };

  return (
    <div className="mt-4 space-y-4 border-t pt-4">
      {seeMargins && <WhyApproval quote={quote} />}
      {quote.costMissingWhy !== null && (
        <div
          role="alert"
          aria-label="Cost missing"
          className="bg-critical-soft text-critical-ink grid gap-2 rounded-md px-3 py-2 text-sm"
        >
          <p className="flex items-start gap-2">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              <b>The margin can't be worked out:</b> {quote.costMissingWhy}. The cost and price
              below are short of it. Price the board and save, or send it back.
            </span>
          </p>
          <div className="flex items-start gap-2">
            <Checkbox
              id={acceptId}
              className="bg-background mt-0.5"
              checked={acceptNoCost}
              aria-invalid={unticked || undefined}
              onCheckedChange={(v) => {
                setAcceptNoCost(v === true);
                setUnticked(false);
              }}
            />
            <Label htmlFor={acceptId} className="font-medium">
              Approve it anyway: I know its margin isn't known
            </Label>
          </div>
          {unticked && <p className="text-xs">Tick this to approve the quote without that cost.</p>}
        </div>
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
            <p className="text-muted-foreground text-xs">
              A price not approved comes off the customer's quote. With a minimum, the price can be
              typed down to it without asking again.
            </p>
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
      <div className="grid gap-2">
        <Label htmlFor={commentId}>
          Comment {submitted ? "(needed to send back or reject)" : "(optional)"}
        </Label>
        <Textarea
          id={commentId}
          rows={2}
          value={comment}
          aria-invalid={missing || undefined}
          onChange={(e) => {
            setComment(e.target.value);
            if (missing) setMissing(false);
          }}
          placeholder="e.g. Bring the 1,000 break up to the minimum margin and confirm the board grade"
        />
        {missing && (
          <p className="text-critical-ink text-xs">
            Write what needs to change, or why it's rejected.
          </p>
        )}
      </div>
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
  const setup = useAtomValue(quotingSetupAtom);
  const minMargin = AsyncResult.isSuccess(setup) ? setup.value.settings.approval.minMarginPct : 0;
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
  const bad = (b: QuoteBreak) => below(b) || low(b);

  return (
    <div className={cn("space-y-2", compact && "mt-3")}>
      <div className="overflow-x-auto rounded-md border">
        <table className={cn("w-full min-w-[480px] text-sm", condensedTable)}>
          <thead className="text-muted-foreground bg-muted/50 text-xs">
            <tr>
              <th className="px-3 py-2 text-right font-medium">Quantity</th>
              <th className="px-3 py-2 text-right font-medium">Cost / pc</th>
              {earlier && <th className="px-3 py-2 text-right font-medium">{earlier.reference}</th>}
              <th className="px-3 py-2 text-right font-medium">Price / pc</th>
              <th className="px-3 py-2 text-right font-medium">Total cost</th>
              <th className="px-3 py-2 text-right font-medium">Total price</th>
              <th className="px-3 py-2 text-right font-medium">Margin</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {breaks.map((b) => (
              <tr
                key={b.seq}
                className={cn("border-t", bad(b) && "bg-critical-soft text-critical-ink")}
              >
                <td className="px-3 py-1.5 text-right">{formatInteger(b.quantity)}</td>
                <td className="px-3 py-1.5 text-right">{unitPrice(b.unitCost)}</td>
                {earlier && (
                  <td className="text-muted-foreground px-3 py-1.5 text-right">
                    {formatCadIn(earlierPriceAt(earlier, b.quantity), currency, unitPriceText)}
                  </td>
                )}
                <td className="px-3 py-1.5 text-right">
                  <span className={cn(cellWithNote, "items-end compact:justify-end")}>
                    {formatCadIn(b.unitPrice, currency, unitPriceText)}
                    {b.priceOverride && (
                      <span className="text-muted-foreground text-xs">typed price</span>
                    )}
                    <PriceChange earlier={earlier} of={b} />
                  </span>
                </td>
                <td className="px-3 py-1.5 text-right">
                  {formatMoney(b.unitCost === null ? null : b.unitCost * b.quantity)}
                </td>
                <td className="px-3 py-1.5 text-right">{formatBreakTotalIn(b, currency)}</td>
                <td className="px-3 py-1.5 text-right font-semibold">
                  {unknown && b.marginPct === null ? "not known" : marginText(b)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {belowCost.length > 0 || lowMargin.length > 0 ? (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex gap-2 rounded-md px-3 py-2 text-sm"
        >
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
        </div>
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
