import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, PurchaseOrderBookLine } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, SearchIcon, Trash2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink, JobLink, PartLink, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { SupplierCell } from "@/components/purchasing/cells";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, date, qty, todayIso } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { purchaseLineText, purchaseUnit } from "@/lib/units";
import {
  cancelPurchaseOrderLinesAtom,
  purchasingKey,
  staleBoardOrderLinesAtom,
} from "@/rpc/purchasing";

/**
 * Delete Board Orders (OrderlineBOX `PCKs003`): old board orders nothing needs any more, for a
 * range of customers, ordered before a date. RL One never deletes a PO line: they are
 * cancelled together, each by the rules a single line is cancelled by, and stay on record.
 * Only lines with nothing received and no live job or sales order are listed.
 */

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

const deleteSearch = searchParams({ before: day, from: string, to: string });

export const Route = createFileRoute("/_staff/purchasing/delete-board-orders")({
  validateSearch: deleteSearch,
  component: DeleteBoardOrdersPage,
});

const columns: ReadonlyArray<Column<PurchaseOrderBookLine>> = [
  { header: "Ordered", cell: (l) => date(l.orderDate), sort: (l) => l.orderDate },
  {
    header: "PO / line",
    cell: (l) => (
      <PurchaseOrderLink poNo={l.poNo}>
        {l.poNo}/{l.lineNo}
      </PurchaseOrderLink>
    ),
    sort: (l) => `${l.poNo}/${l.lineNo}`,
  },
  {
    header: "Supplier",
    cell: (l) => <SupplierCell code={l.supplierCode} name={l.supplierName} />,
    sort: (l) => l.supplierName,
  },
  {
    header: "Board",
    cell: (l) => (
      <OneLine text={l.partNo}>
        {l.partId !== null && <PartLink partId={l.partId}>{l.partNo}</PartLink>}
      </OneLine>
    ),
    sort: (l) => l.partNo,
  },
  {
    header: "Description",
    className: fillColumn,
    cell: (l) => <OneLine fill text={purchaseLineText(l)} />,
    sort: purchaseLineText,
  },
  {
    header: "Still to come",
    cell: (l) => `${qty(l.outstandingQty)} ${purchaseUnit(l)}`,
    numeric: true,
    sort: (l) => l.outstandingQty,
  },
  {
    header: "For",
    cell: (l) => (l.customerCode ? <CustomerLink code={l.customerCode} /> : "Stock"),
    sort: (l) => l.customerCode,
  },
  {
    header: "Job",
    priority: 1,
    cell: (l) => (l.worksOrderNo === null ? "—" : <JobLink woNo={l.worksOrderNo} />),
    sort: (l) => l.worksOrderNo,
  },
];

function DeleteBoardOrdersPage() {
  const search = Route.useSearch();
  const before = isDate(search.before) ? search.before : null;
  return (
    <Page>
      <PageHeader
        title="Delete board orders"
        description="Clear out old board orders nothing needs any more: lines still open with nothing received, for no live job or sales order. They are cancelled, and kept on record."
      />
      <Panel title="Which orders">
        <RangeForm search={search} />
      </Panel>
      {before && (
        <ClientOnly fallback={<Skeleton className="h-40 rounded-xl" />}>
          <StaleLines
            before={before}
            {...(search.from ? { from: search.from } : {})}
            {...(search.to ? { to: search.to } : {})}
          />
        </ClientOnly>
      )}
    </Page>
  );
}

function RangeForm({ search }: { readonly search: ReturnType<typeof deleteSearch> }) {
  const navigate = Route.useNavigate();
  const id = useId();
  const [before, setBefore] = useState(search.before ?? addDays(todayIso(), -90));
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  return (
    <form
      className="grid gap-4 sm:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!isDate(before)) return;
        void navigate({
          search: {
            before,
            ...(from.trim() ? { from: from.trim().toUpperCase() } : {}),
            ...(to.trim() ? { to: to.trim().toUpperCase() } : {}),
          },
          replace: true,
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-from`}>Customer from</Label>
        <Input id={`${id}-from`} value={from} onChange={(e) => setFrom(e.target.value)} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-to`}>Customer to</Label>
        <Input id={`${id}-to`} value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-before`}>Ordered before</Label>
        <Input
          id={`${id}-before`}
          type="date"
          value={before}
          onChange={(e) => setBefore(e.target.value)}
        />
      </div>
      <div className="flex items-end justify-end">
        <Button type="submit" disabled={!isDate(before)}>
          <SearchIcon />
          Find orders
        </Button>
      </div>
    </form>
  );
}

function StaleLines({
  before,
  from,
  to,
}: {
  readonly before: string;
  readonly from?: string;
  readonly to?: string;
}) {
  const result = useAtomValue(
    staleBoardOrderLinesAtom({
      orderedBefore: before as IsoDate,
      ...(from ? { customerFrom: from } : {}),
      ...(to ? { customerTo: to } : {}),
    }),
  );
  const { canCall } = useAccess();
  const [confirming, setConfirming] = useState(false);
  if (AsyncResult.isFailure(result)) {
    return (
      <Panel>
        <EmptyMessage
          icon={Trash2Icon}
          title="Couldn't find the orders"
          description="Check the range and try again."
        />
      </Panel>
    );
  }
  if (!AsyncResult.isSuccess(result)) return <Skeleton className="h-40 rounded-xl" />;
  const lines = result.value;
  // Delete takes every line found, so it waits for the last page.
  const loadingMore = result.waiting;
  const canCancel = lines.length > 0 && canCall("cancelPurchaseOrderLines");
  return (
    <Panel
      title="Board orders to delete"
      description={`${lines.length} ${lines.length === 1 ? "line" : "lines"} ordered before ${date(before)}${loadingMore ? " so far, loading more…" : ""}`}
      action={
        canCancel && (
          <Button variant="destructive" disabled={loadingMore} onClick={() => setConfirming(true)}>
            <Trash2Icon />
            Delete {lines.length} {lines.length === 1 ? "line" : "lines"}
          </Button>
        )
      }
    >
      <DataTable
        rows={lines}
        columns={columns}
        rowKey={(l) => l.id}
        empty="No old board orders in this range: nothing to delete."
      />
      {canCancel && <ConfirmDialog lines={lines} open={confirming} onOpenChange={setConfirming} />}
    </Panel>
  );
}

/** The most lines the server cancels in one call. */
const CANCEL_AT_ONCE = 500;

function ConfirmDialog({
  lines,
  open,
  onOpenChange,
}: {
  readonly lines: ReadonlyArray<PurchaseOrderBookLine>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const cancel = useAtomSet(cancelPurchaseOrderLinesAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const ids = lines.map((l) => l.id);
    let deleted = 0;
    for (let i = 0; i < ids.length; i += CANCEL_AT_ONCE) {
      const [first, ...rest] = ids.slice(i, i + CANCEL_AT_ONCE);
      if (first === undefined) break;
      const exit = await cancel({
        payload: { ids: [first, ...rest] },
        reactivityKeys: [purchasingKey],
      });
      if (Exit.isFailure(exit)) {
        setBusy(false);
        setError(describeExit(exit));
        return;
      }
      deleted += exit.value.cancelled;
    }
    setBusy(false);
    toast.success(`${deleted} board order ${deleted === 1 ? "line" : "lines"} deleted`);
    onOpenChange(false);
  };
  const poCount = new Set(lines.map((l) => l.poNo)).size;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete {lines.length} board order lines?</DialogTitle>
          <DialogDescription>
            The lines on {poCount} {poCount === 1 ? "PO" : "POs"} are cancelled: nothing more is
            expected from the suppliers. They stay on record.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p
            role="alert"
            className="bg-critical-soft text-critical-ink rounded-lg px-3 py-2 text-sm"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Keep them
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            Delete lines
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
