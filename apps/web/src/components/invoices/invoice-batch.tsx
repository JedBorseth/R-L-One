import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type InvoiceSummary, periodName } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  BookCheckIcon,
  MailCheckIcon,
  MailIcon,
  PrinterIcon,
  RefreshCwIcon,
  SendIcon,
  XIcon,
} from "lucide-react";
import { type ComponentType, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { useMayEmail } from "@/components/email/email-access";
import { Labelled } from "@/components/field-box";
import { ClosedDateNote, inClosedPeriod, NoPeriodNote } from "@/components/finance/closed-date";
import { downloadInvoiceExport } from "@/components/finance/invoice-export";
import { SetupGaps } from "@/components/finance/setup-gaps";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import type { ErrorOverrides } from "@/lib/errors";
import { formatDate, formatInteger, todayIso } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { useSave } from "@/lib/use-save";
import {
  accountingCalendarAtom,
  calendarKey,
  exportInvoiceLinesLookup,
  periodLabel,
} from "@/rpc/finance";
import {
  invoicesKey,
  invoiceTaxCodesAtom,
  issueInvoicesMutation,
  markInvoicesPostedMutation,
} from "@/rpc/invoices";
import { useMarkCorrected } from "./changed-since-export";
import { isDay } from "./document-form";
import { EmailInvoiceBatch, isEmailable } from "./email-invoice";
import { canMarkSent, isHeld } from "./invoice-meta";
import {
  BatchTaxWarning,
  DeliveryWarning,
  DepositsNotIssued,
  FreightOthersPayNote,
  LeftOutForSignedBol,
  NotDeliveredNote,
  TermsMissing,
  WarningText,
  waitsForSignedBol,
} from "./invoice-notes";
import { formatBatchValue } from "./invoice-table";
import { numbersOnCodes } from "./tax-codes";

const MarkSentDialog = openedLater(() => import("./mark-sent").then((m) => m.MarkSentDialog));

/** Sentences accounting can act on, for a failed issue or posting batch. */
const batchErrors: ErrorOverrides = {
  InvalidState: (e) => `${e.message}. Nothing in the batch was changed; refresh and try again.`,
  NotFound: (e) => `Invoice ${e.key} no longer exists. Nothing in the batch was changed.`,
  unknown: () =>
    "The server could not update the batch. Nothing was changed; try again in a moment.",
};

type Action = "issue" | "post";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A floating bar for the selected rows (Linear-style): what can be done with them as a batch. */
export function InvoiceBatchBar({
  selected,
  onDone,
}: {
  readonly selected: ReadonlyArray<InvoiceSummary>;
  readonly onDone: () => void;
}) {
  const [doing, setDoing] = useState<Action | "email" | "send" | null>(null);
  const mayEmail = useMayEmail("invoice");
  const { can, canCall } = useAccess();
  const toIssue = selected.filter((r) => r.status === "pending");
  const toPost = selected.filter((r) => r.status === "issued");
  const toEmail = selected.filter(isEmailable);
  const toSend = selected.filter(canMarkSent);
  const changed = selected.filter((r) => r.changedSinceExport);
  const { busy, corrected } = useMarkCorrected();
  if (selected.length === 0) return null;
  const button = (
    Icon: ComponentType,
    text: string,
    rows: ReadonlyArray<InvoiceSummary>,
    onClick: () => unknown,
    disabled = rows.length === 0,
  ) => (
    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void onClick()}>
      <Icon />
      {text}
      {rows.length > 0 && rows.length !== selected.length && (
        <span className="text-muted-foreground tabular">({rows.length})</span>
      )}
    </Button>
  );

  return (
    <>
      <div
        role="toolbar"
        aria-label="Selected invoices"
        className="bg-popover text-popover-foreground shadow-lg ring-border animate-in fade-in-0 slide-in-from-bottom-2 fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-xl p-1.5 pl-3 ring-1 md:left-[calc(50%+var(--sidebar-width,0px)/2)]"
      >
        <span className="text-sm font-medium tabular whitespace-nowrap">
          {plural(selected.length, "selected", "selected")}
        </span>
        <span className="text-muted-foreground ml-1 hidden text-sm whitespace-nowrap tabular sm:inline">
          · {formatBatchValue(selected)}
        </span>
        <Separator orientation="vertical" className="mx-2 h-5" />
        {canCall("issueInvoices") && button(SendIcon, "Issue", toIssue, () => setDoing("issue"))}
        {canCall("markInvoicesPosted") &&
          button(BookCheckIcon, "Mark posted", toPost, () => setDoing("post"))}
        {mayEmail && button(MailIcon, "Email", toEmail, () => setDoing("email"))}
        {canCall("markInvoicesSent") &&
          button(MailCheckIcon, "Mark sent", toSend, () => setDoing("send"))}
        {changed.length > 0 &&
          canCall("markInvoicesExported") &&
          button(
            RefreshCwIcon,
            "Corrected in QuickBooks",
            changed,
            async () => {
              if (await corrected(changed.map((r) => r.invoiceNo))) onDone();
            },
            busy,
          )}
        {can("prices.view") && (
          <Button size="sm" variant="ghost" asChild>
            <Link to="/invoices/print" search={{ nos: selected.map((r) => r.invoiceNo).join(",") }}>
              <PrinterIcon />
              Print
            </Link>
          </Button>
        )}
        <Separator orientation="vertical" className="mx-1 h-5" />
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          onClick={onDone}
          aria-label="Clear selection"
        >
          <XIcon />
        </Button>
      </div>
      <MarkSentDialog
        rows={toSend}
        open={doing === "send"}
        onOpenChange={(open) => setDoing(open ? "send" : null)}
        onDone={onDone}
      />
      <ConfirmBatchDialog
        action={doing === "issue" || doing === "post" ? doing : null}
        rows={doing === "post" ? toPost : toIssue}
        onClose={() => setDoing(null)}
        onDone={onDone}
      />
      {doing === "email" && (
        <EmailInvoiceBatch
          invoices={toEmail}
          onClose={(finished) => {
            setDoing(null);
            if (finished) onDone();
          }}
        />
      )}
    </>
  );
}

/**
 * The hand-off step one invoice waits for, on its page and in its side sheet: Issue, or Mark
 * posted once it is issued. The same dialog as for a batch asks first.
 */
export function HandOffButton({
  invoice,
  size = "default",
}: {
  readonly invoice: InvoiceSummary;
  readonly size?: "default" | "sm";
}) {
  const [action, setAction] = useState<Action | null>(null);
  const { canCall } = useAccess();
  const next: Action | null =
    invoice.status === "pending" && !waitsForSignedBol(invoice) && canCall("issueInvoices")
      ? "issue"
      : invoice.status === "issued" && canCall("markInvoicesPosted")
        ? "post"
        : null;
  return (
    <>
      {next && (
        // Keyed, so focus never passes from one step's button to the next one's.
        <Button key={next} size={size} variant="outline" onClick={() => setAction(next)}>
          {next === "issue" ? <SendIcon /> : <BookCheckIcon />}
          {next === "issue" ? "Issue" : "Mark posted"}
        </Button>
      )}
      <ConfirmBatchDialog
        action={action}
        rows={action ? [invoice] : []}
        onClose={() => setAction(null)}
        onDone={() => setAction(null)}
      />
    </>
  );
}

function ConfirmBatchDialog({
  action,
  rows: chosen,
  onClose,
  onDone,
}: {
  readonly action: Action | null;
  readonly rows: ReadonlyArray<InvoiceSummary>;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  // One that can't be issued yet would refuse the whole batch, so it is left out and named.
  const post = action === "post";
  const issuing = action === "issue";
  const waiting = issuing ? chosen.filter(waitsForSignedBol) : [];
  const rows = waiting.length === 0 ? chosen : chosen.filter((r) => !waitsForSignedBol(r));
  const issue = useSave(issueInvoicesMutation, [invoicesKey], batchErrors);
  const markPosted = useSave(markInvoicesPostedMutation, [invoicesKey, calendarKey], batchErrors);
  const { busy, error, refuse } = post ? markPosted : issue;
  const exportLines = useAtomSet(exportInvoiceLinesLookup, { mode: "promiseExit" });
  const calendar = AsyncResult.getOrElse(useAtomValue(accountingCalendarAtom), () => null);
  const current = calendar?.current ?? null;
  // OrderlineBOX 'Only Update Where Period Matches': ticked to start with when every document
  // in the batch is in the current period, so it never refuses a batch nobody ticked it for.
  const allInPeriod =
    current !== null &&
    rows.every((r) => r.periodYearNo === current.yearNo && r.periodNo === current.periodNo);
  const [periodChoice, setPeriodChoice] = useState<boolean | null>(null);
  const periodOnly = periodChoice ?? allInPeriod;
  const matchPeriod = current !== null && periodOnly;
  // The export file (PCKs013) for the batch, saved once it is posted.
  const [withFile, setWithFile] = useState(true);
  const [postingRef, setPostingRef] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [withoutPo, setWithoutPo] = useState("");
  // Their own dates are in a closed month, which takes nothing more: issued today instead.
  const late =
    issuing && invoiceDate === "" ? rows.filter((r) => inClosedPeriod(current, r.invoiceDate)) : [];
  const newDate = current !== null && current.startsOn > todayIso() ? current.startsOn : todayIso();
  const held = issuing ? rows.filter(isHeld) : [];
  const poMissing = issuing ? rows.filter((r) => r.poMissing) : [];
  const blocked = held.length > 0 || (poMissing.length > 0 && withoutPo.trim() === "");

  const reset = () => {
    setWithoutPo("");
    setPostingRef("");
    setInvoiceDate("");
    setPeriodChoice(null);
    onClose();
  };
  const close = () => {
    if (busy) return;
    refuse(null);
    reset();
  };

  const confirm = async () => {
    const invoiceNos = rows.map((r) => r.invoiceNo);
    const saved = post
      ? await markPosted.run({
          invoiceNos,
          postingRef: postingRef.trim(),
          ...(matchPeriod ? { currentPeriodOnly: true } : {}),
        })
      : await issue.run({
          invoiceNos,
          ...(isDay(invoiceDate) ? { invoiceDate } : {}),
          ...(poMissing.length > 0 ? { withoutPoReason: withoutPo.trim() } : {}),
        });
    if (!saved) return;
    if (post && withFile) {
      const file = await exportLines({ payload: { invoiceNos } });
      if (Exit.isSuccess(file)) {
        downloadInvoiceExport(
          `invoices-posted-${postingRef.trim() || invoiceNos[0]}.csv`,
          file.value,
        );
      } else {
        toast.error(
          "Posted, but the export file could not be made: download it from Invoice export.",
        );
      }
    }
    toast.success(
      `${plural(rows.length, "document")} ${post ? "marked posted to QuickBooks" : "issued"}`,
    );
    reset();
    onDone();
  };

  const corrected = rows.filter((r) => r.changedSinceExport);
  const shown = rows.slice(0, 6);
  return (
    <Dialog open={action !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHead
          title={
            post
              ? `Mark ${plural(rows.length, "document")} posted to QuickBooks?`
              : `Issue ${plural(rows.length, "document")}?`
          }
        >
          {post
            ? "Record that accounting has posted these to QuickBooks. They leave the posting queue. One posted by mistake can be put back from its page, with a reason."
            : "Record that accounting has issued these. They go to the QuickBooks posting queue; from now on a change needs an amendment with a reason, or a credit note."}
        </DialogHead>

        <div className="bg-muted/40 divide-border/70 divide-y rounded-lg border text-sm">
          {shown.map((r) => (
            <div key={r.invoiceNo} className="flex items-center gap-3 px-3 py-2">
              <Code>{r.invoiceNo}</Code>
              <span className="text-muted-foreground min-w-0 flex-1 truncate">
                {r.customerName}
              </span>
              <span className="tabular">{formatBatchValue([r])}</span>
            </div>
          ))}
          {rows.length > shown.length && (
            <div className="text-muted-foreground px-3 py-2">
              and {formatInteger(rows.length - shown.length)} more
            </div>
          )}
          <div className="flex items-center justify-between px-3 py-2 font-medium">
            <span>Total</span>
            <span className="tabular">{formatBatchValue(rows)}</span>
          </div>
        </div>

        <LeftOutForSignedBol rows={waiting} />
        {late.length > 0 && current !== null && (
          <WarningText role="status" aria-label="Dated in a closed month">
            {late.length === 1
              ? `Invoice ${late[0]?.invoiceNo} is dated ${formatDate(late[0]?.invoiceDate ?? null)}, in a closed month, so it is`
              : `Invoices ${late.map((r) => r.invoiceNo).join(", ")} are dated in a closed month, so they are`}{" "}
            issued dated {formatDate(newDate)} instead, and {late.length === 1 ? "counts" : "count"}{" "}
            in {newDate <= current.endsOn ? periodName(current) : "the period of that day"}. The due
            date follows.
          </WarningText>
        )}
        {issuing && (
          <>
            <BatchTaxWarning rows={rows} />
            <DepositsNotIssued rows={rows} />
            <TermsMissing rows={rows} />
            {rows.some((r) => r.taxTotal !== 0) && <BatchSetupGaps />}
          </>
        )}
        {held.length > 0 && (
          <p
            role="alert"
            className="bg-critical-soft text-critical-ink rounded-md px-3 py-2 text-sm"
          >
            {held.length === 1
              ? `Invoice ${held[0]?.invoiceNo} is`
              : `Invoices ${held.map((r) => r.invoiceNo).join(", ")} are`}{" "}
            on hold for a price dispute. Clear the hold on the invoice or its order
            {rows.length > held.length && ", or leave it out of the batch,"} before issuing.
          </p>
        )}
        {poMissing.length > 0 && (
          <Labelled id="issue-without-po" label="Why issue without the customer's PO?">
            <Textarea
              id="issue-without-po"
              rows={2}
              maxLength={500}
              value={withoutPo}
              onChange={(e) => setWithoutPo(e.target.value)}
              placeholder="e.g. They confirmed by phone that none is needed"
            />
            <p className="text-muted-foreground text-xs">
              {poMissing.length === 1
                ? `${poMissing[0]?.customerName} asks for a PO on every order, and invoice ${poMissing[0]?.invoiceNo} has none.`
                : `Invoices ${poMissing.map((r) => r.invoiceNo).join(", ")} have no PO, and their customers ask for one on every order.`}{" "}
              Add it with Edit instead if you have it. The reason is kept on the invoice.
            </p>
          </Labelled>
        )}
        <DeliveryWarning rows={rows} />
        {issuing && (
          <>
            <NotDeliveredNote rows={rows} />
            <FreightOthersPayNote rows={rows} />
            {rows.some((r) => r.emailInvoices) && (
              <p className="text-muted-foreground text-sm">Issuing doesn't email anything.</p>
            )}
          </>
        )}
        {post && corrected.length > 0 && (
          <WarningText>
            Corrected since accounting was given {corrected.length === 1 ? "it" : "them"}:{" "}
            {corrected.map((r) => r.invoiceNo).join(", ")}. Check QuickBooks has the new amounts.
          </WarningText>
        )}

        {!post && (
          <Labelled id="issue-invoice-date" label="Invoice date">
            <Input
              id="issue-invoice-date"
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
            <ClosedDateNote date={invoiceDate} />
            <NoPeriodNote
              dates={
                invoiceDate !== ""
                  ? [invoiceDate]
                  : rows.map((r) => (late.includes(r) ? newDate : (r.invoiceDate ?? todayIso())))
              }
            />
            <p className="text-muted-foreground text-xs">
              Leave blank to keep each one's own date (a shipment invoice is dated the day it
              shipped).
            </p>
          </Labelled>
        )}

        {post && current !== null && (
          <div className="flex items-start gap-2 text-sm">
            <Checkbox
              id="posting-period-only"
              checked={periodOnly}
              onCheckedChange={(next) => setPeriodChoice(next === true)}
            />
            <Label htmlFor="posting-period-only" className="grid gap-0.5 font-normal">
              <span>
                Only where the period matches ({periodLabel(current.yearNo, current.periodNo)})
              </span>
              {matchPeriod &&
                rows.some(
                  (r) => r.periodYearNo !== current.yearNo || r.periodNo !== current.periodNo,
                ) && (
                  <span className="text-warning-ink text-xs">
                    Some of these were issued in another period: untick to post them as well.
                  </span>
                )}
            </Label>
          </div>
        )}
        {post && (
          <div className="flex items-center gap-2 text-sm">
            <Checkbox
              id="posting-export-file"
              checked={withFile}
              onCheckedChange={(next) => setWithFile(next === true)}
            />
            <Label htmlFor="posting-export-file" className="font-normal">
              Download the export file (CSV of the invoice lines)
            </Label>
          </div>
        )}
        {post && (
          <Labelled id="posting-ref" label="QuickBooks reference">
            <Input
              id="posting-ref"
              value={postingRef}
              onChange={(e) => setPostingRef(e.target.value)}
              placeholder="Optional, e.g. the QuickBooks batch or journal number"
              autoComplete="off"
            />
          </Labelled>
        )}

        <Refusal message={error} />

        <DialogButtons
          onCancel={close}
          locked={busy}
          save={post ? "Mark posted" : "Issue"}
          busy={busy}
          disabled={rows.length === 0 || blocked}
          onSave={confirm}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Taxed invoices about to be issued with no GST number to print, on the company or a tax code. */
function BatchSetupGaps() {
  const codes = AsyncResult.getOrElse(useAtomValue(invoiceTaxCodesAtom), () => null);
  return codes === null ? null : <SetupGaps show={["gst"]} gstPrinted={numbersOnCodes(codes)} />;
}
