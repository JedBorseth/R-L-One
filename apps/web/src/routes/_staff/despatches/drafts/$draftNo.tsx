import {
  type DraftDespatch,
  type DraftDespatchLine,
  deliveryTimeText,
  tripLabel,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CircleSlashIcon, PackageCheckIcon, PrinterIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { callOffText, draftLabel } from "@/components/despatch/model";
import { ShippingStopBadges } from "@/components/despatch/shipping-stops";
import { draftedRest } from "@/components/despatch/short-choice";
import { DetailList } from "@/components/detail-list";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { ItemFlags } from "@/components/item-flags";
import { CustomerLink, DespatchLink, OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { StatusBadge } from "@/components/status-badge";
import { stockErrors } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { date, dateTime, qty, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { useSave } from "@/lib/use-save";
import { cancelDraftDespatchAtom, despatchKey, draftDespatchAtom } from "@/rpc/despatch";

const ConfirmDraftDialog = openedLater(() =>
  import("@/components/despatch/confirm-draft-dialog").then((m) => m.ConfirmDraftDialog),
);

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
    cell: (l) => (l.callOffSeq === null ? "—" : callOffText(l)),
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
  const has = new Map<unknown, (l: DraftDespatchLine) => boolean>([
    ["Call-off", (l) => l.callOffSeq !== null],
    ["The rest", (l) => restSaid(l) !== null],
    ["Supplied", (l) => l.dropShip],
    ["Order line", (l) => l.closed],
  ]);
  return lineColumns.filter(({ header }) => !has.has(header) || lines.some(has.get(header)!));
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

const signed = (at: Date, by: string | null) => `${dateTime(at)}${by ? ` by ${by}` : ""}`;

function DraftView({ draftNo }: { readonly draftNo: number }) {
  const { canCall } = useAccess();
  const mayConfirm = canCall("confirmDraftDespatch");
  const mayCancel = canCall("cancelDraftDespatch");
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const title = (status?: ReactNode) => (
    <span className="flex flex-wrap items-center gap-2">
      Draft note <span className="font-mono">{draftLabel(draftNo)}</span>
      {status}
    </span>
  );
  return (
    <QueryView atom={draftDespatchAtom(draftNo)} loading={<DetailPageSkeleton title={title()} />}>
      {(d) => {
        const open = d.status === "open";
        return (
          <Page
            title={title(<StatusBadge kind="draftDespatch" status={d.status} />)}
            description="Prepared for picking and loading. No stock moves and nothing is invoiced until it is confirmed."
            actions={
              open && (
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
            {mayConfirm && open && (
              <ConfirmDraftDialog draft={d} open={confirming} onOpenChange={setConfirming} />
            )}
            {mayCancel && open && (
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
                  !!d.driverNote && ["Driver only (not printed)", d.driverNote],
                  open &&
                    (d.notifyBeforeShipping || d.invoiceBeforeShipping) && [
                      "Before it ships",
                      <span key="s" className="flex flex-wrap gap-1.5">
                        <ShippingStopBadges rules={d} />
                      </span>,
                    ],
                  ["BOL", d.blind ? "Blind (no RL Packaging details)" : "Standard"],
                  d.despatchNo !== null && [
                    "Confirmed as",
                    <DespatchLink key="b" despatchNo={d.despatchNo} />,
                  ],
                  d.status === "cancelled" && ["Cancelled because", text(d.cancelReason)],
                  ["Drafted", signed(d.createdAt, d.createdBy)],
                  ["Printed", d.printedAt === null ? "Not yet" : signed(d.printedAt, d.printedBy)],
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
        );
      }}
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
  const cancel = useSave(cancelDraftDespatchAtom, [despatchKey], stockErrors);
  const [reason, setReason] = useState("");
  const submit = async () => {
    if (!reason.trim()) return cancel.refuse("Say why the draft is cancelled.");
    if (!(await cancel.run({ draftNo: draft.draftNo, reason: reason.trim() }))) return;
    toast.success(`${draftLabel(draft.draftNo)} cancelled`);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !cancel.busy && onOpenChange(next)}>
      <DialogContent>
        <DialogHead title={<>Cancel {draftLabel(draft.draftNo)}</>}>
          Nothing shipped on a draft, so cancelling moves no stock. Its lines can be drafted or
          shipped again.
        </DialogHead>
        <Labelled id="draft-cancel-reason" label="Reason">
          <Textarea
            id="draft-cancel-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Labelled>
        <Refusal message={cancel.error} plain />
        <DialogButtons
          quiet
          onCancel={() => onOpenChange(false)}
          locked={cancel.busy}
          cancel="Back"
          save="Cancel draft"
          destructive
          disabled={cancel.busy}
          onSave={submit}
        />
      </DialogContent>
    </Dialog>
  );
}
