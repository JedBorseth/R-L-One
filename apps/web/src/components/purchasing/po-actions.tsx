import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Attachment,
  attachmentUrl,
  type GoodsReceiptSummary,
  type PurchaseOrder,
  type PurchaseOrderSendMethod,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, DownloadIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { drawingLabel } from "@/components/app/drawing-badge";
import { useDirtyDialog } from "@/components/confirm";
import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { attachmentsQuery } from "@/rpc/attachments";
import {
  cancelGoodsReceiptAtom,
  cancelPurchaseOrderAtom,
  purchasingKey,
  recordPurchaseOrderSentAtom,
  unlockPurchaseOrderAtom,
} from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { filesToSend, linesWithoutDrawing } from "./tooling-po";

/**
 * Actions on a whole purchase order or receipt: mark it sent, cancel it, cancel a goods
 * receipt booked by mistake.
 */

export const sendMethodLabels: Record<PurchaseOrderSendMethod, string> = {
  email: "Email",
  phone: "Phone",
  post: "Post",
  other: "Other",
};

function ErrorNote({ message }: { readonly message: string | null }) {
  if (!message) return null;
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

/**
 * What marking a PO sent needs of it: its page's order (the whole PO, so a tooling PO shows its
 * send check), or a row of "POs not sent".
 */
type SentOrder = PurchaseOrder | Pick<PurchaseOrder, "poNo" | "supplierName">;

/** Records that the PO went to the supplier: how, to whom, with a note. */
export function MarkSentDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: SentOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark PO {order.poNo} as sent</DialogTitle>
          <DialogDescription>
            Record how it went to {order.supplierName}. Your name and the time are kept with it.
          </DialogDescription>
        </DialogHeader>
        {open && <MarkSentForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function MarkSentForm({
  order,
  onDone,
}: {
  readonly order: SentOrder;
  readonly onDone: () => void;
}) {
  const ids = { method: useId(), to: useId(), note: useId() };
  const record = useAtomSet(recordPurchaseOrderSentAtom, { mode: "promiseExit" });
  const [method, setMethod] = useState<PurchaseOrderSendMethod>("email");
  const [sentTo, setSentTo] = useState("");
  const [note, setNote] = useState("");
  useDirtyDialog(sentTo.trim() !== "" || note.trim() !== "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const exit = await record({
      payload: {
        poNo: order.poNo,
        method,
        ...(sentTo.trim() ? { sentTo: sentTo.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`PO ${order.poNo} marked as sent`);
      onDone();
      return;
    }
    setError(describeExit(exit));
  };
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
        <Field>
          <FieldLabel htmlFor={ids.method}>Sent by</FieldLabel>
          <Select value={method} onValueChange={(v) => setMethod(v as PurchaseOrderSendMethod)}>
            <SelectTrigger id={ids.method} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(sendMethodLabels) as Array<PurchaseOrderSendMethod>).map((m) => (
                <SelectItem key={m} value={m}>
                  {sendMethodLabels[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.to}>To</FieldLabel>
          <Input
            id={ids.to}
            autoComplete="off"
            placeholder={method === "email" ? "Email address" : "Name or number"}
            value={sentTo}
            onChange={(e) => setSentTo(e.target.value)}
          />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={ids.note}>Note</FieldLabel>
        <Textarea id={ids.note} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {"type" in order && order.type === "tooling" && <ToolingSendCheck order={order} />}
      <ErrorNote message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Back
        </Button>
        <Button type="button" disabled={busy} onClick={submit}>
          {busy && <Loader2Icon className="animate-spin" />}
          Mark as sent
        </Button>
      </DialogFooter>
    </div>
  );
}

/** A warning for each die or plate line with no current, approved CAD or artwork. */
export function MissingDrawings({ order }: { readonly order: PurchaseOrder }) {
  const missing = linesWithoutDrawing(order);
  if (missing.length === 0) return null;
  return (
    <div
      role="alert"
      className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <div className="grid gap-0.5">
        {missing.map((l) => (
          <span key={l.id}>
            Line {l.lineNo} has no approved {l.tooling?.kind === "die" ? "CAD" : "artwork"}: a{" "}
            {l.tooling?.kind === "die" ? "die" : "plate set"} made from an old one is an expensive
            mistake. Approve the current one in Files for the maker first.
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Before a tooling PO goes to the maker (Trello card 114): a warning for each die or plate line
 * with no current, approved CAD or artwork, and the files that go with it (old revisions left
 * out), each to download and attach to the email. Sending records which went.
 */
function ToolingSendCheck({ order }: { readonly order: PurchaseOrder }) {
  const files = filesToSend(
    AsyncResult.getOrElse(
      useAtomValue(attachmentsQuery("purchaseOrder", String(order.poNo))),
      () => [] as ReadonlyArray<Attachment>,
    ),
  );
  return (
    <div className="grid gap-3">
      <MissingDrawings order={order} />
      <section className="grid gap-1" aria-label="Files that go with it">
        <span className="text-muted-foreground text-xs font-medium">
          Files that go with it (attach them to the email)
        </span>
        {files.length === 0 ? (
          <span className="text-muted-foreground text-sm">No files on this PO.</span>
        ) : (
          <ul className="grid gap-1 text-sm">
            {files.map((f) => (
              <li key={f.id} className="flex items-center gap-2">
                <a
                  href={attachmentUrl(f.id, { download: true })}
                  download={f.fileName}
                  className="inline-flex min-w-0 items-center gap-1.5 underline-offset-4 hover:underline"
                >
                  <DownloadIcon className="size-3.5 shrink-0" />
                  <span className="truncate">{f.fileName}</span>
                </a>
                {drawingLabel(f) && (
                  <span className="text-muted-foreground shrink-0 text-xs">{drawingLabel(f)}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Confirm, then cancel every line of a PO nothing has been received on. */
export function CancelPoDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: PurchaseOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const cancel = useAtomSet(cancelPurchaseOrderAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const exit = await cancel({ payload: { poNo: order.poNo }, reactivityKeys: [purchasingKey] });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`PO ${order.poNo} cancelled`);
      onOpenChange(false);
      return;
    }
    setError(describeExit(exit));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Cancel PO {order.poNo}?</DialogTitle>
          <DialogDescription>
            Every line is struck off the order and nothing more is expected from{" "}
            {order.supplierName}. Tell the supplier if the order has gone to them.
          </DialogDescription>
        </DialogHeader>
        <ErrorNote message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Keep PO
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            Cancel PO
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Unlock a printed PO so it can be changed (OrderlineBOX Unlock Printed PO, `PCKs016`). It
 * counts as not printed again until it is reprinted or sent.
 */
export function UnlockPoDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: PurchaseOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const unlock = useAtomSet(unlockPurchaseOrderAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const exit = await unlock({ payload: { poNo: order.poNo }, reactivityKeys: [purchasingKey] });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`PO ${order.poNo} unlocked`);
      onOpenChange(false);
      return;
    }
    setError(describeExit(exit));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Unlock PO {order.poNo}?</DialogTitle>
          <DialogDescription>
            It was printed for {order.supplierName}, so it is locked against changes. Unlock it to
            change it, then print it and send it again so the supplier has the new version.
          </DialogDescription>
        </DialogHeader>
        <ErrorNote message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Keep locked
          </Button>
          <Button type="button" disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            Unlock PO
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Whether the user may cancel a receipt: with `goods.receive` any, otherwise only one of goods the
 * supplier took straight to the customer.
 */
export function useCanCancelReceipt() {
  const { can, canCall } = useAccess();
  return (receipt: Pick<GoodsReceiptSummary, "cancelledAt" | "directToCustomer">) =>
    receipt.cancelledAt === null &&
    (can("goods.receive") || (receipt.directToCustomer && canCall("cancelGoodsReceipt")));
}

/** Confirm, with a reason, then cancel a goods receipt booked by mistake. */
export function CancelReceiptDialog({
  receipt: { grnNo, poNo, directToCustomer },
  open,
  onOpenChange,
}: {
  readonly receipt: Pick<GoodsReceiptSummary, "grnNo" | "poNo" | "directToCustomer">;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const cancel = useAtomSet(cancelGoodsReceiptAtom, { mode: "promiseExit" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const exit = await cancel({
      payload: { grnNo, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      reactivityKeys: [purchasingKey, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`GRN ${grnNo} cancelled`);
      onOpenChange(false);
      return;
    }
    setError(describeExit(exit));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel GRN {grnNo}?</DialogTitle>
          <DialogDescription>
            {directToCustomer ? (
              <>
                For goods the customer didn't get, or a receipt on the wrong PO. Its quantities come
                off PO {poNo}, which is expected again. It put nothing into stock, so no stock
                changes. The receipt is kept, marked cancelled.
              </>
            ) : (
              <>
                For a receipt booked by mistake. The stock it put away is taken back out, its
                quantities come off PO {poNo}, which is expected again, and any outwork step it
                completed is reopened. The receipt is kept, marked cancelled.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={id}>Reason</FieldLabel>
          <Input
            id={id}
            autoComplete="off"
            placeholder="e.g. Booked to the wrong PO"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <ErrorNote message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Keep receipt
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy || (directToCustomer && reason.trim() === "")}
            onClick={run}
          >
            {busy && <Loader2Icon className="animate-spin" />}
            Cancel receipt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
