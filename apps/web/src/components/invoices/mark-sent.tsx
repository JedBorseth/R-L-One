import { useAtomSet } from "@effect/atom-react";
import type { InvoiceDetail, InvoiceSend, InvoiceSendMethod, InvoiceSummary } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, Loader2Icon, MailCheckIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { invoiceKey, invoicesKey, markInvoicesSentMutation } from "@/rpc/invoices";
import { sendMethodLabel, typeMeta } from "./invoice-meta";

/** An issued or posted document is one the customer can have been sent. */
export const canMarkSent = (invoice: Pick<InvoiceSummary, "status">) =>
  invoice.status === "issued" || invoice.status === "posted";

/** "Email to ap@example.com, with the signed BOL". */
export const sendText = (send: InvoiceSend) =>
  `${sendMethodLabel[send.method]}${send.sentTo ? ` to ${send.sentTo}` : ""}${send.withSignedBol ? ", with the signed BOL" : ""}`;

/** "Mark sent": how these went to their customers, and whether the signed BOL went too. */
export function MarkSentDialog({
  rows,
  open,
  onOpenChange,
  onDone,
}: {
  readonly rows: ReadonlyArray<InvoiceSummary>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <MarkSentBody rows={rows} onOpenChange={onOpenChange} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function MarkSentBody({
  rows,
  onOpenChange,
  onDone,
}: {
  readonly rows: ReadonlyArray<InvoiceSummary>;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone: (() => void) | undefined;
}) {
  const id = useId();
  const mark = useAtomSet(markInvoicesSentMutation, { mode: "promiseExit" });
  const [first] = rows;
  const only = rows.length === 1 ? first : undefined;
  const [method, setMethod] = useState<InvoiceSendMethod>("email");
  // Several go to several customers, so where each went is only asked about one.
  const [sentTo, setSentTo] = useState(only?.customerEmail ?? "");
  const [withSignedBol, setWithSignedBol] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const again = rows.filter((r) => r.lastSent !== null);
  const document = only
    ? `${typeMeta[only.type].label.toLowerCase()} ${only.invoiceNo}`
    : `${rows.length} documents`;

  const save = async () => {
    setBusy(true);
    setError(null);
    const exit = await mark({
      payload: {
        invoiceNos: rows.map((r) => r.invoiceNo),
        method,
        ...(only && sentTo.trim() !== "" ? { sentTo: sentTo.trim() } : {}),
        withSignedBol,
      },
      reactivityKeys: [invoicesKey, ...rows.map((r) => invoiceKey(r.invoiceNo))],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    toast.success(only ? `Marked ${document} sent` : `${document} marked sent`);
    onOpenChange(false);
    onDone?.();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Mark {document} sent?</DialogTitle>
        <DialogDescription>
          Records that {only ? "it" : "they"} went to the customer, today, by you. For what you sent
          yourself: an invoice emailed from RL One is marked by itself.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor={`${id}-method`}>Sent by</Label>
          <Select value={method} onValueChange={(v) => setMethod(v as InvoiceSendMethod)}>
            <SelectTrigger id={`${id}-method`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(sendMethodLabel).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {only && (
          <div className="grid gap-2">
            <Label htmlFor={`${id}-to`}>Sent to</Label>
            <Input
              id={`${id}-to`}
              value={sentTo}
              maxLength={200}
              onChange={(e) => setSentTo(e.target.value)}
              placeholder="Optional, e.g. an email address"
              autoComplete="off"
            />
          </div>
        )}
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${id}-bol`}
            checked={withSignedBol}
            onCheckedChange={(next) => setWithSignedBol(next === true)}
          />
          <Label htmlFor={`${id}-bol`} className="font-normal">
            The signed BOL went with {only ? "it" : "them"}
          </Label>
        </div>
        {again.length > 0 && (
          <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
            {only?.lastSent
              ? `Sent already on ${endOn(dateTime(only.lastSent.sentAt))} `
              : `Sent already: ${again.map((r) => r.invoiceNo).join(", ")}. `}
            Each time is kept.
          </p>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-md px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={() => void save()} disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Mark sent
        </Button>
      </DialogFooter>
    </>
  );
}

/** "Mark sent" on one issued or posted document. */
export function MarkSentButton({
  invoice,
  size = "default",
}: {
  readonly invoice: InvoiceDetail;
  readonly size?: "default" | "sm";
}) {
  const [open, setOpen] = useState(false);
  const { canCall } = useAccess();
  if (!canMarkSent(invoice) || !canCall("markInvoicesSent")) return null;
  return (
    <>
      <Button size={size} variant="outline" onClick={() => setOpen(true)}>
        <MailCheckIcon />
        Mark sent
      </Button>
      <MarkSentDialog rows={[invoice]} open={open} onOpenChange={setOpen} />
    </>
  );
}
