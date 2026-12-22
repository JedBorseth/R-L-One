import { useAtomSet } from "@effect/atom-react";
import {
  type DraftDespatch,
  type DraftDespatchLine,
  type IsoDate,
  tripLabel,
} from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, CircleSlashIcon, PackageCheckIcon, PrinterIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { draftLabel } from "@/components/despatch/model";
import { DetailList } from "@/components/detail-list";
import { CustomerLink, DespatchLink, OrderLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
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
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { date, dateTime, qty, text, todayIso } from "@/lib/format";
import {
  cancelDraftDespatchAtom,
  confirmDraftDespatchAtom,
  despatchKey,
  draftDespatchAtom,
} from "@/rpc/despatch";
import { stockKey } from "@/rpc/stock";

/**
 * A draft despatch note (OrderlineBOX PCKt027): print it for the warehouse to pick and load,
 * then confirm it (PCKt028) with what was actually loaded. Confirming makes the BOL, takes the
 * stock and raises the invoice; a draft not wanted is cancelled.
 */
export const Route = createFileRoute("/_staff/despatches/drafts/$draftNo")({
  component: DraftNotePage,
});

const lineColumns: ReadonlyArray<Column<DraftDespatchLine>> = [
  {
    header: "Order / line",
    cell: (l) => (
      <span className="flex flex-col">
        <OrderLink orderNo={l.orderNo}>
          {l.orderNo}/{l.lineNo}
        </OrderLink>
        {l.callOffSeq !== null && (
          <span className="text-muted-foreground text-xs">Call-off {l.callOffSeq}</span>
        )}
      </span>
    ),
  },
  { header: "Customer PO", cell: (l) => text(l.customerPo) },
  { header: "Item", cell: (l) => <span className="font-mono text-xs">{l.partNo}</span> },
  {
    header: "Description",
    cell: (l) => (
      <span className="flex max-w-xs flex-col">
        <span className="truncate">{l.description}</span>
        {l.dropShip && (
          <span className="text-info-ink text-xs">Ships direct from the supplier</span>
        )}
        {l.closed && <span className="text-critical-ink text-xs">Order line no longer open</span>}
      </span>
    ),
  },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Pallets", cell: (l) => l.palletCount ?? "—", numeric: true },
  { header: "Outstanding", cell: (l) => qty(l.outstanding), numeric: true },
  {
    header: "In stock",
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
];

function DraftNotePage() {
  const { draftNo } = Route.useParams();
  const no = Number(draftNo);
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
                ["Haulier", text(d.haulier)],
                ["Trip", d.tripNo === null ? "—" : tripLabel(d.tripNo)],
                ["Pallets", d.palletCount ?? "—"],
                ["Total quantity", qty(d.totalQuantity)],
                ["Narrative", text(d.narrative)],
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
              columns={lineColumns}
              rowKey={(l) => l.salesOrderLineId}
              empty="No lines."
            />
          </Section>
        </Page>
      )}
    </QueryView>
  );
}

interface PickedLine {
  readonly include: boolean;
  readonly quantity: number | undefined;
  readonly pallets: number | undefined;
}

/**
 * Confirm the draft with what was loaded (PCKt028): quantities and pallets as picked, lines
 * left behind unticked. The server makes the despatch with every check a new despatch gets
 * (stock, over/under allowance, credit stop) and raises its invoice.
 */
function ConfirmDraftDialog({
  draft,
  open,
  onOpenChange,
}: {
  readonly draft: DraftDespatch;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const confirm = useAtomSet(confirmDraftDespatchAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const today = todayIso();
  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);
  const [lines, setLines] = useState<ReadonlyArray<PickedLine>>(() =>
    draft.lines.map((l) => ({
      include: !l.closed,
      quantity: l.quantity,
      pallets: l.palletCount ?? undefined,
    })),
  );
  const [despatchDate, setDespatchDate] = useState<string>(draft.despatchDate);
  const [dateConfirmed, setDateConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changed = lines.some(
    (l, i) =>
      !l.include ||
      l.quantity !== draft.lines[i]?.quantity ||
      (l.pallets ?? null) !== (draft.lines[i]?.palletCount ?? null),
  );

  const submit = async () => {
    setError(null);
    const picked = draft.lines.flatMap((line, i) => {
      const entry = lines[i];
      return entry?.include ? [{ line, entry }] : [];
    });
    if (picked.length === 0) {
      setError("Tick at least one line to ship, or cancel the draft.");
      return;
    }
    if (picked.some(({ entry }) => entry.quantity === undefined || entry.quantity <= 0)) {
      setError("Enter a quantity above 0 on every line ticked.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(despatchDate)) {
      setError("Pick the ship date.");
      return;
    }
    if (despatchDate !== today && !dateConfirmed) {
      setError("Tick “Use this date anyway” or set the ship date to today.");
      return;
    }
    setBusy(true);
    const exit = await confirm({
      payload: {
        draftNo: draft.draftNo,
        despatchDate: despatchDate as IsoDate,
        idempotencyKey,
        ...(changed
          ? {
              lines: picked.map(({ line, entry }) => ({
                salesOrderLineId: line.salesOrderLineId,
                quantity: entry.quantity ?? 0,
                ...(entry.pallets === undefined ? {} : { palletCount: entry.pallets }),
              })),
            }
          : {}),
      },
      reactivityKeys: [despatchKey, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`BOL ${exit.value.despatchNo} created from ${draftLabel(draft.draftNo)}`, {
        description: exit.value.invoiceNo
          ? `Invoice ${exit.value.invoiceNo} is waiting for accounting to issue.`
          : undefined,
      });
      onOpenChange(false);
      void navigate({
        to: "/despatches/$despatchNo",
        params: { despatchNo: String(exit.value.despatchNo) },
      });
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Confirm {draftLabel(draft.draftNo)}</DialogTitle>
          <DialogDescription>
            Enter what was loaded. This makes the BOL, takes the stock off its pallets and raises
            the invoice.
          </DialogDescription>
        </DialogHeader>
        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground text-xs">
              <tr className="[&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
                <th className="w-8" />
                <th className="text-left">Line</th>
                <th className="text-right">Drafted</th>
                <th className="w-28 text-right">Loaded</th>
                <th className="w-20 text-right">Pallets</th>
              </tr>
            </thead>
            <tbody>
              {draft.lines.map((line, i) => {
                const entry = lines[i];
                const ref = `${line.orderNo}/${line.lineNo}`;
                const update = (patch: Partial<PickedLine>) =>
                  setLines((prev) => prev.map((p, j) => (j === i ? { ...p, ...patch } : p)));
                return (
                  <tr key={line.salesOrderLineId} className="border-t [&>td]:px-3 [&>td]:py-2">
                    <td>
                      <Checkbox
                        checked={entry?.include ?? false}
                        disabled={line.closed}
                        onCheckedChange={(v) => update({ include: v === true })}
                        aria-label={`Ship line ${ref}`}
                      />
                    </td>
                    <td>
                      <span className="font-mono text-xs">{ref}</span>{" "}
                      <span className="font-mono text-xs">{line.partNo}</span>
                      <p className="text-muted-foreground max-w-56 truncate text-xs">
                        {line.closed ? "Order line no longer open" : line.description}
                      </p>
                    </td>
                    <td className="text-muted-foreground text-right tabular">
                      {qty(line.quantity)}
                    </td>
                    <td className="text-right">
                      <Input
                        type="number"
                        inputMode="decimal"
                        className="h-8 text-right tabular"
                        aria-label={`Quantity loaded for line ${ref}`}
                        min={0}
                        step="any"
                        disabled={!entry?.include}
                        value={entry?.quantity ?? ""}
                        onChange={(e) =>
                          update({
                            quantity: e.target.value === "" ? undefined : e.target.valueAsNumber,
                          })
                        }
                      />
                    </td>
                    <td className="text-right">
                      <Input
                        type="number"
                        inputMode="numeric"
                        className="h-8 text-right tabular"
                        aria-label={`Pallets for line ${ref}`}
                        min={0}
                        step={1}
                        placeholder="—"
                        disabled={!entry?.include}
                        value={entry?.pallets ?? ""}
                        onChange={(e) =>
                          update({
                            pallets: e.target.value === "" ? undefined : e.target.valueAsNumber,
                          })
                        }
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="grid gap-2 sm:w-56">
          <Label htmlFor="draft-despatch-date">Ship date</Label>
          <Input
            id="draft-despatch-date"
            type="date"
            value={despatchDate}
            onChange={(e) => {
              setDespatchDate(e.target.value);
              setDateConfirmed(false);
            }}
          />
        </div>
        {despatchDate !== today && despatchDate !== "" && (
          <Label className="bg-warning-soft text-warning-ink rounded-lg px-3.5 py-3 text-sm font-normal">
            <Checkbox
              checked={dateConfirmed}
              onCheckedChange={(v) => setDateConfirmed(v === true)}
            />
            The ship date is not today; the invoice takes the same date. Use {date(despatchDate)}{" "}
            anyway
          </Label>
        )}
        {changed && draft.palletGroups.length > 0 && (
          <p className="text-muted-foreground text-xs">
            The draft's pallet breakdown no longer matches what is loaded, so it is left off.
          </p>
        )}
        {error && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {error}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Back
          </Button>
          <Button onClick={() => void submit()} disabled={busy}>
            Ship and invoice
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
