import { useAtomSet } from "@effect/atom-react";
import {
  type DraftDespatch,
  type DraftDespatchLine,
  deliveryTimeText,
  tripLabel,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CircleSlashIcon, PackageCheckIcon, PrinterIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { ConfirmDraftDialog } from "@/components/despatch/confirm-draft-dialog";
import { draftLabel } from "@/components/despatch/model";
import { ShippingStopBadges } from "@/components/despatch/shipping-stops";
import { draftedRest } from "@/components/despatch/short-choice";
import { DetailList } from "@/components/detail-list";
import { ItemFlags } from "@/components/item-flags";
import { CustomerLink, DespatchLink, OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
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
import { date, dateTime, qty, text } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { cancelDraftDespatchAtom, despatchKey, draftDespatchAtom } from "@/rpc/despatch";

/**
 * A draft despatch note (OrderlineBOX PCKt027): print it for the warehouse to pick and load,
 * then confirm it (PCKt028) with what was actually loaded. Confirming makes the BOL, takes the
 * stock and raises the invoice; a draft not wanted is cancelled.
 */
export const Route = createFileRoute("/_staff/despatches/drafts/$draftNo")({
  component: DraftNotePage,
});

/** "#265 × 190 at A-12, #266 × 40": the pallets to pick a line from. */
const pickText = (l: DraftDespatchLine) =>
  l.picks
    .map(
      (p) => `#${p.palletId} × ${qty(p.quantity)}${p.locationCode ? ` at ${p.locationCode}` : ""}`,
    )
    .join(", ");

/** What the draft says of the rest of a line it ships short of; null when nobody has said. */
const restSaid = (l: DraftDespatchLine) => {
  const rest = l.outstanding > l.quantity ? draftedRest(l) : undefined;
  return rest === undefined ? null : rest === "closed" ? "Never ships" : "Will follow";
};

const lineColumns: ReadonlyArray<Column<DraftDespatchLine>> = [
  {
    header: "Order / line",
    sort: (l) => l.orderNo + l.lineNo / 1000,
    cell: (l) => (
      <OrderLink orderNo={l.orderNo}>
        {l.orderNo}/{l.lineNo}
      </OrderLink>
    ),
  },
  {
    header: "Call-off",
    cell: (l) =>
      l.callOffSeq === null
        ? "—"
        : `${l.callOffSeq}${l.callOffReference ? ` · ${l.callOffReference}` : ""}`,
  },
  { header: "Customer PO", sort: (l) => l.customerPo, cell: (l) => text(l.customerPo) },
  {
    header: "Item",
    sort: (l) => l.partNo,
    cell: (l) => (
      <span className="inline-flex items-center gap-1.5">
        <span className="font-mono text-xs">{l.partNo}</span>
        <ItemFlags ids={l.flagIds} />
      </span>
    ),
  },
  {
    header: "Description",
    priority: 2,
    className: "w-1/3",
    cell: (l) => <OneLine fill>{l.description}</OneLine>,
  },
  { header: "Due", sort: (l) => l.dueOn, cell: (l) => date(l.dueOn) },
  { header: "Quantity", sort: (l) => l.quantity, cell: (l) => qty(l.quantity), numeric: true },
  { header: "Pallets", cell: (l) => l.palletCount ?? "—", numeric: true },
  {
    header: "Pick from",
    cell: (l) => <OneLine>{pickText(l)}</OneLine>,
  },
  {
    header: "Outstanding",
    sort: (l) => l.outstanding,
    cell: (l) => qty(l.outstanding),
    numeric: true,
  },
  {
    header: "The rest",
    cell: (l) => restSaid(l) ?? "—",
  },
  {
    header: "In stock",
    sort: (l) => (l.dropShip ? null : l.inStock),
    cell: (l) =>
      l.dropShip ? (
        "—"
      ) : (
        <span className={l.inStock < l.quantity ? "text-warning-ink font-medium" : undefined}>
          {qty(l.inStock)}
        </span>
      ),
    numeric: true,
  },
  {
    header: "Supplied",
    cell: (l) =>
      l.dropShip ? (
        <span className="text-info-ink" title="Ships direct from the supplier">
          Direct from supplier
        </span>
      ) : (
        "From stock"
      ),
  },
  {
    header: "Order line",
    cell: (l) =>
      l.closed ? (
        <span className="text-critical-ink font-medium" title="Order line no longer open">
          No longer open
        </span>
      ) : (
        "Open"
      ),
  },
];

/** The columns for `lines`: call-offs, direct lines and closed ones only when there are any. */
const columnsFor = (lines: ReadonlyArray<DraftDespatchLine>) => {
  const empty = new Set<unknown>([
    ...(lines.some((l) => l.callOffSeq !== null) ? [] : ["Call-off"]),
    ...(lines.some((l) => restSaid(l) !== null) ? [] : ["The rest"]),
    ...(lines.some((l) => l.dropShip) ? [] : ["Supplied"]),
    ...(lines.some((l) => l.closed) ? [] : ["Order line"]),
  ]);
  return lineColumns.filter((column) => !empty.has(column.header));
};

function DraftNotePage() {
  const { draftNo } = Route.useParams();
  const no = recordNo(draftNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <Page title="Draft note">
        <ErrorMessage message={`"${draftNo}" is not a draft note number.`} />
      </Page>
    );
  }
  return <DraftView draftNo={no} />;
}

function DraftView({ draftNo }: { readonly draftNo: number }) {
  const { canCall } = useAccess();
  const mayConfirm = canCall("confirmDraftDespatch");
  const mayCancel = canCall("cancelDraftDespatch");
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const title = (
    <span className="flex flex-wrap items-center gap-2">
      Draft note <span className="font-mono">{draftLabel(draftNo)}</span>
    </span>
  );
  return (
    <QueryView atom={draftDespatchAtom(draftNo)} loading={<DetailPageSkeleton title={title} />}>
      {(d) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              Draft note <span className="font-mono">{draftLabel(d.draftNo)}</span>
              <StatusBadge kind="draftDespatch" status={d.status} />
            </span>
          }
          description="Prepared for picking and loading. No stock moves and nothing is invoiced until it is confirmed."
          actions={
            d.status === "open" && (
              <div className="flex flex-wrap gap-2">
                {mayCancel && (
                  <Button variant="outline" onClick={() => setCancelling(true)}>
                    <CircleSlashIcon />
                    Cancel draft
                  </Button>
                )}
                <Button variant="outline" asChild>
                  <Link
                    to="/despatches/drafts/$draftNo/print"
                    params={{ draftNo: String(d.draftNo) }}
                  >
                    <PrinterIcon />
                    Print draft note
                  </Link>
                </Button>
                {mayConfirm && (
                  <Button onClick={() => setConfirming(true)}>
                    <PackageCheckIcon />
                    Confirm shipment…
                  </Button>
                )}
              </div>
            )
          }
        >
          {mayConfirm && d.status === "open" && (
            <ConfirmDraftDialog draft={d} open={confirming} onOpenChange={setConfirming} />
          )}
          {mayCancel && d.status === "open" && (
            <CancelDraftDialog draft={d} open={cancelling} onOpenChange={setCancelling} />
          )}
          <Section title="Draft note">
            <DetailList
              items={[
                [
                  "Customer",
                  <span key="c">
                    <CustomerLink code={d.customerCode} /> {d.customerName}
                  </span>,
                ],
                ["To go", date(d.despatchDate)],
                ["Deliver to", d.deliverTo || "Account address"],
                ["Delivery window", deliveryTimeText(d) ?? "Any time"],
                ["Carrier", text(d.haulier)],
                ["Trip", d.tripNo === null ? "—" : tripLabel(d.tripNo)],
                ["Pallets", d.palletCount ?? "—"],
                ["Total quantity", qty(d.totalQuantity)],
                ["Narrative", text(d.narrative)],
                ...(d.driverNote ? [["Driver only (not printed)", d.driverNote] as const] : []),
                ...(d.status === "open" && (d.notifyBeforeShipping || d.invoiceBeforeShipping)
                  ? [
                      [
                        "Before it ships",
                        <span key="s" className="flex flex-wrap gap-1.5">
                          <ShippingStopBadges rules={d} />
                        </span>,
                      ] as const,
                    ]
                  : []),
                ["BOL", d.blind ? "Blind (no RL Packaging details)" : "Standard"],
                ...(d.despatchNo === null
                  ? []
                  : [
                      ["Confirmed as", <DespatchLink key="b" despatchNo={d.despatchNo} />] as const,
                    ]),
                ...(d.status === "cancelled"
                  ? [["Cancelled because", text(d.cancelReason)] as const]
                  : []),
                ["Drafted", `${dateTime(d.createdAt)}${d.createdBy ? ` by ${d.createdBy}` : ""}`],
                [
                  "Printed",
                  d.printedAt === null
                    ? "Not yet"
                    : `${dateTime(d.printedAt)}${d.printedBy ? ` by ${d.printedBy}` : ""}`,
                ],
              ]}
            />
          </Section>
          <Section title="Lines">
            <DataTable
              rows={d.lines}
              columns={columnsFor(d.lines)}
              rowKey={(l) => l.salesOrderLineId}
              empty="No lines."
            />
          </Section>
        </Page>
      )}
    </QueryView>
  );
}

function CancelDraftDialog({
  draft,
  open,
  onOpenChange,
}: {
  readonly draft: DraftDespatch;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const cancel = useAtomSet(cancelDraftDespatchAtom, { mode: "promiseExit" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!reason.trim()) {
      setError("Say why the draft is cancelled.");
      return;
    }
    setBusy(true);
    const exit = await cancel({
      payload: { draftNo: draft.draftNo, reason: reason.trim() },
      reactivityKeys: [despatchKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${draftLabel(draft.draftNo)} cancelled`);
      onOpenChange(false);
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel {draftLabel(draft.draftNo)}</DialogTitle>
          <DialogDescription>
            Nothing shipped on a draft, so cancelling moves no stock. Its lines can be drafted or
            shipped again.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="draft-cancel-reason">Reason</Label>
          <Textarea
            id="draft-cancel-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-critical-ink text-sm">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Back
          </Button>
          <Button variant="destructive" onClick={() => void submit()} disabled={busy}>
            Cancel draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
