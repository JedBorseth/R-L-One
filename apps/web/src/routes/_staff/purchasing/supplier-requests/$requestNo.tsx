import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  CompanySettings,
  IsoDate,
  PurchaseOrderSendMethod,
  SupplierRequest,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  BanIcon,
  ClipboardCopyIcon,
  Loader2Icon,
  MailCheckIcon,
  PencilIcon,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import {
  AddressBlock,
  DocumentSkeleton,
  FactList,
  Letterhead,
  PrintButton,
  PrintNotice,
  PrintSheet,
  PrintShell,
  SectionHeading,
} from "@/components/print/print-page";
import { sendMethodLabels } from "@/components/purchasing/po-actions";
import { SupplierDetails } from "@/components/purchasing/po-document";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate, formatNumber, todayIso } from "@/lib/format";
import { companySettingsAtom } from "@/rpc/invoices";
import {
  cancelSupplierRequestAtom,
  recordSupplierRequestReplyAtom,
  recordSupplierRequestSentAtom,
  supplierRequestAtom,
  supplierRequestsKey,
  updateSupplierRequestAtom,
} from "@/rpc/purchasing";

/**
 * One supplier quote request (OrderlineBOX `PCKp023`): the request as the supplier gets it,
 * ready to print, save as PDF or copy into an email; marking it sent; and the supplier's
 * prices once they reply. RL One sends no email itself.
 */
export const Route = createFileRoute("/_staff/purchasing/supplier-requests/$requestNo")({
  component: SupplierRequestPage,
});

function BackToRequests() {
  return (
    <Link
      to="/purchasing/supplier-requests"
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Quote requests
    </Link>
  );
}

function SupplierRequestPage() {
  const { requestNo } = Route.useParams();
  const no = Number(requestNo);
  const title = `Quote request ${requestNo}`;
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title={title} back={<BackToRequests />}>
        <PrintNotice title="Not found" reasons={[`"${requestNo}" is not a request number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={<BackToRequests />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <RequestView requestNo={no} />
    </ClientOnly>
  );
}

/** The request as plain text, to paste into an email. */
const requestText = (r: SupplierRequest, company: CompanySettings | null) =>
  [
    `Request for quotation ${r.requestNo}`,
    "",
    `Please quote for: ${r.specNo ? `${r.specNo} ` : ""}${r.description}`,
    ...r.breaks.map((b) => `- ${formatNumber(b.quantity)} ${b.unitCode}`),
    ...(r.replyBy ? ["", `Please reply by ${formatDate(r.replyBy)}.`] : []),
    ...(r.notes ? ["", r.notes] : []),
    "",
    company?.name ?? "",
  ].join("\n");

function RequestView({ requestNo }: { readonly requestNo: number }) {
  const result = useAtomValue(supplierRequestAtom(requestNo));
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const { canCall } = useAccess();
  const [dialog, setDialog] = useState<"sent" | "edit" | "cancel" | null>(null);
  const title = `Quote request ${requestNo}`;
  const back = <BackToRequests />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Not found" reasons={[`Quote request ${requestNo} was not found.`]} />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const request = result.value;
  const open = request.status === "draft" || request.status === "sent";
  const close = () => setDialog(null);
  return (
    <PrintShell
      title={title}
      back={back}
      actions={
        request.status !== "cancelled" && (
          <>
            {request.status === "draft" && canCall("updateSupplierRequest") && (
              <Button variant="outline" onClick={() => setDialog("edit")}>
                <PencilIcon />
                Edit
              </Button>
            )}
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(requestText(request, company));
                  toast.success("Request copied: paste it into an email");
                } catch {
                  toast.error("Couldn't copy: your browser blocked the clipboard");
                }
              }}
            >
              <ClipboardCopyIcon />
              Copy text
            </Button>
            {open && canCall("recordSupplierRequestSent") && (
              <Button variant="outline" onClick={() => setDialog("sent")}>
                <MailCheckIcon />
                {request.sentAt ? "Mark as sent again" : "Mark as sent"}
              </Button>
            )}
            <PrintButton printOnOpen={false} />
          </>
        )
      }
    >
      <RequestStatus request={request} onCancel={() => setDialog("cancel")} />
      <SupplierDetails supplierCode={request.supplierCode}>
        {(supplier) => (
          <RequestDocument
            request={request}
            company={company}
            supplierAddress={
              supplier && {
                name: supplier.name,
                lines: supplier.addressLines,
                city: supplier.city,
                region: supplier.region,
                postcode: supplier.postcode,
                country: supplier.country,
                phone: supplier.phone,
              }
            }
          />
        )}
      </SupplierDetails>
      {dialog === "sent" && <MarkSentDialog request={request} onClose={close} />}
      {dialog === "edit" && <EditDialog request={request} onClose={close} />}
      {dialog === "cancel" && <CancelDialog request={request} onClose={close} />}
    </PrintShell>
  );
}

function RequestDocument({
  request,
  company,
  supplierAddress,
}: {
  readonly request: SupplierRequest;
  readonly company: CompanySettings | null;
  readonly supplierAddress: Parameters<typeof AddressBlock>[0]["address"];
}) {
  const from = {
    name: company?.name || "RL Packaging",
    lines: company?.addressLines ?? [],
    city: company?.city ?? "",
    region: company?.region ?? "",
    postcode: company?.postcode ?? "",
    country: company?.country ?? "CA",
    phone: company?.phone ?? "",
  };
  return (
    <PrintSheet
      label={`Quote request ${request.requestNo}`}
      className="space-y-4 text-[12px]"
      onePage
    >
      <Letterhead
        title="Request for quotation"
        from={
          <div className="text-muted-foreground text-[11px] leading-tight">
            <AddressBlock address={from} />
            {company?.email && <div>{company.email}</div>}
          </div>
        }
      >
        <FactList
          className="text-[12px]"
          facts={[
            ["Request no.", <span className="font-mono">{request.requestNo}</span>],
            ["Date", formatDate((request.sentAt ?? request.createdAt).toISOString().slice(0, 10))],
            ["Account", request.supplierCode],
            ...(request.replyBy ? [["Reply by", formatDate(request.replyBy)] as const] : []),
            ...(request.createdByName ? [["Buyer", request.createdByName] as const] : []),
          ]}
        />
      </Letterhead>
      <div>
        <SectionHeading>To</SectionHeading>
        <AddressBlock address={supplierAddress} empty={request.supplierName} />
        {request.supplierEmail && (
          <div className="text-muted-foreground">{request.supplierEmail}</div>
        )}
      </div>
      <div>
        <SectionHeading>Please quote for</SectionHeading>
        <p className="font-medium">
          {request.specNo && <span className="font-mono">{request.specNo} </span>}
          {request.description}
        </p>
      </div>
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-foreground border-b-2 text-[11px] tracking-[0.04em] uppercase">
            <th className="py-1 pr-2 font-semibold">#</th>
            <th className="py-1 pr-2 text-right font-semibold">Quantity</th>
            <th className="w-48 py-1 text-right font-semibold">Your price</th>
          </tr>
        </thead>
        <tbody>
          {request.breaks.map((b) => (
            <tr key={b.seq} className="border-foreground/20 border-b">
              <td className="py-3 pr-2 font-mono">{b.seq}</td>
              <td className="py-3 pr-2 text-right tabular">
                {formatNumber(b.quantity)} {b.unitCode}
              </td>
              <td className="py-3 text-right">______________ / {b.unitCode}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {request.notes && (
        <div>
          <SectionHeading>Notes</SectionHeading>
          <p className="whitespace-pre-line">{request.notes}</p>
        </div>
      )}
      <p className="text-muted-foreground border-foreground/30 border-t pt-2 text-[11px]">
        Please quote request {request.requestNo} with your prices
        {request.replyBy ? ` by ${formatDate(request.replyBy)}` : ""}.
      </p>
    </PrintSheet>
  );
}

/** Where the request stands, and the supplier's reply (screen only). */
function RequestStatus({
  request,
  onCancel,
}: {
  readonly request: SupplierRequest;
  readonly onCancel: () => void;
}) {
  const { canCall } = useAccess();
  const canReply = request.status !== "cancelled" && canCall("recordSupplierRequestReply");
  const canCancel = request.status !== "cancelled" && canCall("cancelSupplierRequest");
  return (
    <div className="print:hidden">
      <Panel
        title={
          <span className="flex items-center gap-2">
            Request <StatusBadge status={request.status} />
          </span>
        }
        description={
          request.sentAt
            ? `Sent ${dateTime(request.sentAt)}${request.sentMethod ? ` by ${sendMethodLabels[request.sentMethod].toLowerCase()}` : ""}${request.sentTo ? ` to ${request.sentTo}` : ""}${request.sentByName ? ` (${request.sentByName})` : ""}`
            : "Not sent yet"
        }
        action={
          canCancel && (
            <Button variant="outline" size="sm" onClick={onCancel}>
              <BanIcon />
              Cancel request
            </Button>
          )
        }
      >
        {canReply ? (
          <ReplyForm request={request} />
        ) : request.repliedOn ? (
          <ReplySummary request={request} />
        ) : null}
      </Panel>
    </div>
  );
}

function ReplySummary({ request }: { readonly request: SupplierRequest }) {
  return (
    <p className="text-sm">
      Replied {request.repliedOn && formatDate(request.repliedOn)}
      {request.replyNote ? `: ${request.replyNote}` : ""}
    </p>
  );
}

function ReplyForm({ request }: { readonly request: SupplierRequest }) {
  const id = useId();
  const reply = useAtomSet(recordSupplierRequestReplyAtom, { mode: "promiseExit" });
  const [prices, setPrices] = useState<Record<number, string>>(() =>
    Object.fromEntries(request.breaks.map((b) => [b.seq, b.price === null ? "" : String(b.price)])),
  );
  const [repliedOn, setRepliedOn] = useState(request.repliedOn ?? todayIso());
  const [note, setNote] = useState(request.replyNote);
  const [busy, setBusy] = useState(false);
  const entered = request.breaks
    .map((b) => ({ seq: b.seq, price: Number(prices[b.seq] ?? "") }))
    .filter((p, i) => (prices[request.breaks[i]!.seq] ?? "").trim() !== "" && p.price >= 0);
  return (
    <form
      aria-label="Supplier's reply"
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (entered.length === 0) {
          toast.error("Enter the price for at least one quantity");
          return;
        }
        setBusy(true);
        const exit = await reply({
          payload: {
            requestNo: request.requestNo,
            prices: entered,
            repliedOn: repliedOn as IsoDate,
            ...(note.trim() ? { note: note.trim() } : {}),
          },
          reactivityKeys: [supplierRequestsKey],
        });
        setBusy(false);
        if (Exit.isSuccess(exit)) {
          toast.success("Reply saved");
          return;
        }
        toast.error("Couldn't save the reply", { description: describeExit(exit) });
      }}
    >
      <div className="text-sm font-medium">
        {request.repliedOn ? "The supplier's prices" : "Enter the supplier's prices"}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {request.breaks.map((b) => (
          <div key={b.seq} className="grid gap-1.5">
            <Label htmlFor={`${id}-${b.seq}`}>
              Price at {formatNumber(b.quantity)} ({b.unitCode})
            </Label>
            <Input
              id={`${id}-${b.seq}`}
              inputMode="decimal"
              value={prices[b.seq] ?? ""}
              onChange={(e) => setPrices((p) => ({ ...p, [b.seq]: e.target.value }))}
            />
          </div>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-on`}>Replied on</Label>
          <Input
            id={`${id}-on`}
            type="date"
            value={repliedOn}
            onChange={(e) => setRepliedOn(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-note`}>Note</Label>
          <Input id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save reply
        </Button>
      </div>
    </form>
  );
}

function DialogShell({
  title,
  description,
  onClose,
  children,
}: {
  readonly title: string;
  readonly description: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function MarkSentDialog({
  request,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly onClose: () => void;
}) {
  const id = useId();
  const mark = useAtomSet(recordSupplierRequestSentAtom, { mode: "promiseExit" });
  const [method, setMethod] = useState<PurchaseOrderSendMethod>("email");
  const [sentTo, setSentTo] = useState(request.supplierEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogShell
      title={`Mark request ${request.requestNo} as sent`}
      description={`Record how it went to ${request.supplierName}.`}
      onClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const exit = await mark({
            payload: {
              requestNo: request.requestNo,
              method,
              ...(sentTo.trim() ? { sentTo: sentTo.trim() } : {}),
            },
            reactivityKeys: [supplierRequestsKey],
          });
          setBusy(false);
          if (Exit.isSuccess(exit)) {
            toast.success(`Request ${request.requestNo} marked sent`);
            onClose();
            return;
          }
          setError(describeExit(exit));
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-method`}>How</Label>
          <Select value={method} onValueChange={(v) => setMethod(v as PurchaseOrderSendMethod)}>
            <SelectTrigger id={`${id}-method`} className="w-full">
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
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-to`}>To</Label>
          <Input id={`${id}-to`} value={sentTo} onChange={(e) => setSentTo(e.target.value)} />
        </div>
        {error && (
          <p
            role="alert"
            className="bg-critical-soft text-critical-ink rounded-lg px-3 py-2 text-sm"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2Icon className="animate-spin" />}
            Mark as sent
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

function EditDialog({
  request,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly onClose: () => void;
}) {
  const id = useId();
  const update = useAtomSet(updateSupplierRequestAtom, { mode: "promiseExit" });
  const [description, setDescription] = useState(request.description);
  const [quantities, setQuantities] = useState(
    request.breaks.map((b) => String(b.quantity)).join(", "),
  );
  const [replyBy, setReplyBy] = useState(request.replyBy ?? "");
  const [notes, setNotes] = useState(request.notes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const breaks = quantities
    .split(/[\s,/]+/)
    .map((q) => Number(q.replace(/[^\d.]/g, "")))
    .filter((q) => Number.isFinite(q) && q > 0);
  return (
    <DialogShell
      title={`Edit request ${request.requestNo}`}
      description="A request can be changed until it is sent."
      onClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!description.trim()) return setError("Say what is to be priced.");
          if (breaks.length === 0 || breaks.length > 8) {
            return setError("Enter between one and eight quantities.");
          }
          setBusy(true);
          const unit = request.breaks[0]?.unitCode ?? "EAC";
          const exit = await update({
            payload: {
              requestNo: request.requestNo,
              description: description.trim(),
              notes: notes.trim(),
              replyBy: replyBy ? (replyBy as IsoDate) : null,
              breaks: breaks.map((quantity) => ({ quantity, unitCode: unit })),
            },
            reactivityKeys: [supplierRequestsKey],
          });
          setBusy(false);
          if (Exit.isSuccess(exit)) {
            toast.success("Request saved");
            onClose();
            return;
          }
          setError(describeExit(exit));
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-description`}>Description</Label>
          <Input
            id={`${id}-description`}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-quantities`}>Quantities</Label>
            <Input
              id={`${id}-quantities`}
              value={quantities}
              onChange={(e) => setQuantities(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-reply`}>Reply by</Label>
            <Input
              id={`${id}-reply`}
              type="date"
              value={replyBy}
              onChange={(e) => setReplyBy(e.target.value)}
            />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-notes`}>Notes for the supplier</Label>
          <Textarea
            id={`${id}-notes`}
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        {error && (
          <p
            role="alert"
            className="bg-critical-soft text-critical-ink rounded-lg px-3 py-2 text-sm"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2Icon className="animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

function CancelDialog({
  request,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly onClose: () => void;
}) {
  const cancel = useAtomSet(cancelSupplierRequestAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  return (
    <DialogShell
      title={`Cancel request ${request.requestNo}?`}
      description="It is kept, marked cancelled. Tell the supplier if it has gone to them."
      onClose={onClose}
    >
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Keep request
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const exit = await cancel({
              payload: { requestNo: request.requestNo },
              reactivityKeys: [supplierRequestsKey],
            });
            setBusy(false);
            if (Exit.isSuccess(exit)) {
              toast.success(`Request ${request.requestNo} cancelled`);
              onClose();
              return;
            }
            toast.error("Couldn't cancel it", { description: describeExit(exit) });
          }}
        >
          Cancel request
        </Button>
      </DialogFooter>
    </DialogShell>
  );
}
