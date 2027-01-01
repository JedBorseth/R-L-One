import { useAtomSet } from "@effect/atom-react";
import {
  IsoDate,
  isBeyondOverReceiptTolerance,
  isOverReceived,
  type PurchaseOrderBookLine,
  poLineItemCode,
  supplierPoRef,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { customerColumn } from "@/components/account-column";
import { SupplierFilter } from "@/components/account-filter";
import { NeedsRole } from "@/components/app/needs-role";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar } from "@/components/filters";
import { JobLink, OrderLink, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import type { PalletRow } from "@/components/production/pallet-quantities";
import { useGoodsReceived } from "@/components/purchasing/goods-received-toast";
import {
  IssueOnReceiptField,
  isBoardLine,
  useIssueOnReceipt,
} from "@/components/purchasing/issue-on-receipt";
import { LinePallets, takesPallets, typedPallets } from "@/components/purchasing/receipt-pallets";
import {
  ReceivingLocationField,
  takesLocation,
  useReceivingLocation,
} from "@/components/purchasing/receiving-location";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { isRoll } from "@/components/stock/roll-figures";
import { SheetPartLink } from "@/components/stock/sheet-part-link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { date, formatNumber, todayIso } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { describePartNo, purchaseUnit } from "@/lib/units";
import { outworkKeys } from "@/rpc/outwork";
import { purchasingKey } from "@/rpc/purchasing";
import { RlOneClient } from "@/rpc-client";

/**
 * Receive by supplier (OrderlineBOX `PCKt025` / `PCKt029`): a supplier's lines still to come,
 * across all its POs, with the job or sales order each is for. One delivery note that covers
 * lines of several POs is booked in one go: a GRN per PO, each with the delivery note number.
 */

const receiveSearch = searchParams({ supplier: string, from: day, to: day });

export const Route = createFileRoute("/_staff/goods-in/by-supplier")({
  validateSearch: receiveSearch,
  component: ReceiveBySupplierPage,
});

const toIsoDate = Schema.decodeUnknownSync(IsoDate);
const receiveSupplierDeliveryAtom = RlOneClient.mutation("receiveSupplierDelivery");

function ReceiveBySupplierPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const supplier = search.supplier ?? "";
  const canReceive = useAccess().can("goods.receive");

  return (
    <Page
      title="Receive by supplier"
      description="A supplier's lines still to come across all its purchase orders. Book one delivery note against lines of several orders at once."
    >
      <Section title="Lines due">
        <div className="space-y-4">
          {!canReceive && <NeedsRole what="Receiving goods" permission="goods.receive" />}
          <FilterBar frozen={false}>
            <SupplierFilter
              noneLabel="Choose a supplier"
              value={search.supplier}
              onChange={(supplier) => setSearch({ supplier })}
            />
            <DateFilter
              label="Due from"
              value={search.from}
              onChange={(from) => setSearch({ from })}
            />
            <DateFilter label="Due to" value={search.to} onChange={(to) => setSearch({ to })} />
            <PeriodFilter
              from={search.from}
              to={search.to}
              onChange={setSearch}
              onClear={() => setSearch({ from: undefined, to: undefined })}
            />
          </FilterBar>
          {supplier === "" ? (
            <p className="text-muted-foreground text-sm">
              Choose a supplier to see what it still has to deliver.
            </p>
          ) : (
            <SupplierLines supplierCode={supplier} from={search.from} to={search.to} />
          )}
        </div>
      </Section>
    </Page>
  );
}

function SupplierLines({
  supplierCode,
  from,
  to,
}: {
  readonly supplierCode: string;
  readonly from: string | undefined;
  readonly to: string | undefined;
}) {
  // Every line of the supplier's, so narrowing the due dates never drops one typed against.
  const atom = RlOneClient.query(
    "listPurchaseOrderLines",
    {
      supplierCode,
      outstandingOnly: true,
      limit: 500,
    },
    { reactivityKeys: [purchasingKey] },
  );
  return (
    <QueryView atom={atom}>
      {(rows) => (
        <DeliveryForm
          key={supplierCode}
          supplierCode={supplierCode}
          rows={rows}
          from={from}
          to={to}
        />
      )}
    </QueryView>
  );
}

/** What is typed against a line, with the line, in case somebody else closes it meanwhile. */
type Entry = {
  readonly quantity: string;
  readonly close: boolean;
  /** The pallet breakdown typed for it; null follows the item's pallet quantity. */
  readonly pallets: ReadonlyArray<PalletRow> | null;
  readonly row: PurchaseOrderBookLine;
};

const isTyped = (entry: Entry | undefined) =>
  entry !== undefined && (entry.quantity.trim() !== "" || entry.close);

function DeliveryForm({
  supplierCode,
  rows: outstanding,
  from,
  to,
}: {
  readonly supplierCode: string;
  readonly rows: ReadonlyArray<PurchaseOrderBookLine>;
  readonly from: string | undefined;
  readonly to: string | undefined;
}) {
  const canReceive = useAccess().can("goods.receive");
  const goodsReceived = useGoodsReceived();
  const receive = useAtomSet(receiveSupplierDeliveryAtom, { mode: "promiseExit" });
  // Board bought for jobs can go to them in the same press; the choice is kept.
  const issuing = useIssueOnReceipt();
  const putIn = useReceivingLocation();
  const [adviceNo, setAdviceNo] = useState("");
  const [receivedOn, setReceivedOn] = useState(todayIso());
  const [entries, setEntries] = useState<Record<number, Entry>>({});
  const [error, setError] = useState<string | null>(null);
  const [overs, setOvers] = useState<ReadonlyArray<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey, setKey] = useState(() => crypto.randomUUID());

  const live = new Set(outstanding.map((r) => r.id));
  /** Typed against, but no longer outstanding: somebody else received, completed or cancelled it. */
  const closed = Object.values(entries)
    .filter((e) => isTyped(e) && !live.has(e.row.id))
    .map((e) => e.row);
  const rows = [
    ...outstanding.filter(
      (r) =>
        isTyped(entries[r.id]) ||
        ((!from || (r.dueOn !== null && r.dueOn >= from)) &&
          (!to || (r.dueOn !== null && r.dueOn <= to))),
    ),
    ...closed,
  ];

  const forJobs =
    issuing.allowed && outstanding.some((r) => isBoardLine(r.poType, r) && r.worksOrderNo !== null);
  /**
   * The lines "Receive all" fills: those shown with nothing typed. Not rolls, which are weighed,
   * nor dies and plates, which are checked as they are received on their own PO.
   */
  const fillable = rows.filter(
    (r) =>
      live.has(r.id) &&
      !isTyped(entries[r.id]) &&
      !isRoll(r) &&
      r.tooling === null &&
      r.outstandingQty > 0,
  );
  const receiveAll = () => {
    for (const row of fillable) set(row, { quantity: String(row.outstandingQty) });
  };

  const set = (row: PurchaseOrderBookLine, patch: Partial<Omit<Entry, "row">>) => {
    setError(null);
    setOvers(null);
    setEntries((prev) => ({
      ...prev,
      [row.id]: { quantity: "", close: false, pallets: null, ...prev[row.id], ...patch, row },
    }));
  };

  const book = async (confirmedOver: boolean) => {
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn)) {
      setError("Pick the date it arrived.");
      return;
    }
    if (receivedOn > todayIso()) {
      setError("Goods can't be received on a date still to come.");
      return;
    }
    const lines = [];
    const over: Array<string> = [];
    for (const row of rows) {
      const entry = entries[row.id];
      if (!entry || !isTyped(entry)) continue;
      if (!live.has(row.id)) {
        setError(
          `PO ${row.poNo}/${row.lineNo} has been closed by somebody else: clear its quantity to book the rest, or receive against it on the purchase order.`,
        );
        return;
      }
      if (entry.quantity.trim() === "") {
        setError(
          `PO ${row.poNo}/${row.lineNo}: nothing is received on it, so this delivery can't close it. Untick “Close” and choose Complete in the line's menu on the purchase order.`,
        );
        return;
      }
      const quantity = Number(entry.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        setError(`PO ${row.poNo}/${row.lineNo}: enter a quantity above 0.`);
        return;
      }
      let pallets: ReadonlyArray<{ readonly quantity: number }> | undefined;
      if (entry.pallets !== null && takesPallets(row.poType, row)) {
        const typed = typedPallets(quantity, entry.pallets);
        if ("problem" in typed) {
          setError(`PO ${row.poNo}/${row.lineNo}: ${typed.problem}`);
          return;
        }
        pallets = typed.pallets;
      }
      const total = row.receivedQty + quantity;
      const isOver = isOverReceived(row.quantity, total);
      if (isOver) {
        over.push(
          `PO ${row.poNo}/${row.lineNo}: ${formatNumber(total - row.quantity)} ${purchaseUnit(row)} over the order` +
            (isBeyondOverReceiptTolerance(row.quantity, total) ? ", beyond the usual 10%" : ""),
        );
      }
      lines.push({
        poLineId: row.id,
        quantity,
        ...(pallets ? { pallets } : {}),
        ...(putIn.code && takesLocation(row.poType, row) ? { locationCode: putIn.code } : {}),
        ...(entry.close ? { markComplete: true } : {}),
        ...(isOver ? { acceptOverReceipt: true } : {}),
      });
    }
    if (lines.length === 0) {
      setError("Enter the quantity received on at least one line.");
      return;
    }
    if (over.length > 0 && !confirmedOver) {
      setOvers(over);
      return;
    }
    setBusy(true);
    const exit = await receive({
      payload: {
        supplierCode,
        receivedOn: toIsoDate(receivedOn),
        idempotencyKey,
        lines,
        ...(adviceNo.trim() ? { supplierAdviceNo: adviceNo.trim() } : {}),
      },
      reactivityKeys: outworkKeys,
    });
    setBusy(false);
    setOvers(null);
    if (Exit.isSuccess(exit)) {
      goodsReceived(
        supplierCode,
        exit.value.map((g) => g.grnNo),
        `${lines.length} ${lines.length === 1 ? "line" : "lines"} on ${exit.value.length} ${exit.value.length === 1 ? "PO" : "POs"}`,
      );
      setEntries({});
      setAdviceNo("");
      setKey(crypto.randomUUID());
      if (!forJobs || !issuing.on) return;
      const sent = new Map(rows.map((r) => [r.id, r]));
      await issuing.issue(
        lines.flatMap(({ poLineId, quantity }) => {
          const row = sent.get(poLineId)!;
          return isBoardLine(row.poType, row) && row.worksOrderNo !== null
            ? [{ poLineId, woNo: row.worksOrderNo, partId: row.partId!, quantity }]
            : [];
        }),
        idempotencyKey,
      );
    } else {
      setError(
        describeCause(exit.cause, {
          unknown: () => "Something went wrong booking the delivery. Try again.",
        }),
      );
    }
  };

  const count = rows.filter((r) => (entries[r.id]?.quantity ?? "").trim() !== "").length;

  if (rows.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {supplierCode} has nothing outstanding{from || to ? " in this range" : ""}.
      </p>
    );
  }

  const columns: ReadonlyArray<Column<PurchaseOrderBookLine>> = [
    {
      header: "PO / line",
      cell: (row) => (
        <PurchaseOrderLink poNo={row.poNo}>
          {row.poNo}/{row.lineNo}
        </PurchaseOrderLink>
      ),
      sort: (row) => `${row.poNo}/${row.lineNo}`,
    },
    ...(rows.some((row) => poLineItemCode(row) !== null)
      ? [
          {
            header: "Supplier's PO",
            priority: 1 as const,
            cell: (row: PurchaseOrderBookLine) =>
              poLineItemCode(row) === null ? (
                "—"
              ) : (
                <span
                  className="text-muted-foreground font-mono"
                  data-whole=""
                  title="As on the load tag"
                >
                  {supplierPoRef(row.poNo, poLineItemCode(row))}
                </span>
              ),
          },
        ]
      : []),
    ...(closed.length > 0
      ? [
          {
            header: "Status",
            cell: (row: PurchaseOrderBookLine) =>
              live.has(row.id) ? (
                ""
              ) : (
                <span className="text-critical-ink" data-whole="">
                  Closed by somebody else
                </span>
              ),
          },
        ]
      : []),
    {
      header: "Due",
      // The last to go, where there is no room for the jobs as well.
      ...(forJobs ? { priority: 0 as const } : {}),
      cell: (row) => date(row.dueOn),
      sort: (row) => row.dueOn,
    },
    {
      header: "Part",
      priority: 1,
      cell: (row) => <SheetPartLink part={row} />,
      sort: (row) => row.partNo,
    },
    {
      header: "Product",
      className: fillColumn,
      cell: (row) => <OneLine fill text={describePartNo(row.description)} />,
      sort: (row) => row.description,
    },
    { ...customerColumn, priority: 2 },
    {
      header: "Sales order",
      priority: 1,
      cell: (row) =>
        row.linkedOrderNo === null ? (
          "—"
        ) : (
          <OrderLink orderNo={row.linkedOrderNo}>
            {row.linkedOrderNo}
            {row.linkedOrderLineNo === null ? "" : `/${row.linkedOrderLineNo}`}
          </OrderLink>
        ),
      sort: (row) => row.linkedOrderNo,
    },
    {
      header: "Customer PO",
      priority: 2,
      cell: (row) => <OneLine text={row.customerPo} className="max-w-32" />,
      sort: (row) => row.customerPo,
    },
    {
      header: "Job",
      // Whoever books board to its jobs sees which, on a tablet too: other columns make room.
      ...(forJobs ? {} : { priority: 2 as const }),
      cell: (row) => (row.worksOrderNo === null ? "—" : <JobLink woNo={row.worksOrderNo} />),
      sort: (row) => row.worksOrderNo,
    },
    {
      header: "Ordered",
      cell: (row) => (
        <>
          {formatNumber(row.quantity)} <span className="text-xs">{purchaseUnit(row)}</span>
        </>
      ),
      numeric: true,
      sort: (row) => row.quantity,
    },
    {
      header: "Received",
      priority: 1,
      cell: (row) => formatNumber(row.receivedQty),
      numeric: true,
      sort: (row) => row.receivedQty,
    },
    {
      header: "Outstanding",
      cell: (row) => formatNumber(row.outstandingQty),
      numeric: true,
      sort: (row) => row.outstandingQty,
    },
    ...(canReceive
      ? [
          {
            header: "Receive",
            numeric: true,
            cell: (row: PurchaseOrderBookLine) => (
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                aria-label={`Quantity received for PO ${row.poNo} line ${row.lineNo}`}
                value={entries[row.id]?.quantity ?? ""}
                onChange={(e) =>
                  set(row, {
                    quantity: e.target.value,
                    ...(e.target.value.trim() === "" ? { pallets: null } : {}),
                  })
                }
                className="ml-auto h-8 w-28 text-right tabular"
              />
            ),
          },
          ...(rows.some((row) => takesPallets(row.poType, row))
            ? [
                {
                  header: "Pallets",
                  cell: (row: PurchaseOrderBookLine) => (
                    <LinePallets
                      row={row}
                      quantity={Number(entries[row.id]?.quantity ?? "")}
                      rows={entries[row.id]?.pallets ?? null}
                      onChange={(pallets) => set(row, { pallets })}
                    />
                  ),
                },
              ]
            : []),
          {
            header: "Close",
            className: "text-center",
            cell: (row: PurchaseOrderBookLine) => (
              <Checkbox
                aria-label={`Close PO ${row.poNo} line ${row.lineNo}`}
                checked={entries[row.id]?.close ?? false}
                onCheckedChange={(v) => set(row, { close: v === true })}
              />
            ),
          },
        ]
      : []),
  ];

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void book(false);
      }}
    >
      {canReceive && (
        <div className="grid max-w-xl gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="delivery-note">Delivery note no.</Label>
            <Input
              id="delivery-note"
              autoComplete="off"
              value={adviceNo}
              onChange={(e) => setAdviceNo(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="received-on">Received on</Label>
            <Input
              id="received-on"
              type="date"
              max={todayIso()}
              value={receivedOn}
              onChange={(e) => setReceivedOn(e.target.value)}
            />
          </div>
          {rows.some((row) => takesLocation(row.poType, row)) && (
            <ReceivingLocationField
              id="delivery-put-in"
              location={putIn}
              withBoard={rows.some((row) => isBoardLine(row.poType, row))}
            />
          )}
        </div>
      )}
      {canReceive && forJobs && <IssueOnReceiptField id="delivery-issue" issuing={issuing} />}
      {canReceive && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || fillable.length === 0}
            title="Fills in what is outstanding on every line shown that is still blank. Rolls are weighed, and dies and plates checked, on their own PO."
            onClick={receiveAll}
          >
            Receive all
          </Button>
        </div>
      )}
      <DataTable rows={rows} columns={columns} rowKey={(row) => row.id} />

      {overs && (
        <div
          role="alert"
          className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <div className="flex items-start gap-2">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <div className="grid gap-1">
              <span className="font-medium">
                More than ordered: the line is flagged to ask the supplier for credit. Beyond the
                supplier's tolerance it is refused.
              </span>
              <ul className="list-disc pl-4">
                {overs.map((o) => (
                  <li key={o}>{o}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="button" size="sm" disabled={busy} onClick={() => void book(true)}>
              Receive the extra
            </Button>
          </div>
        </div>
      )}
      <Refusal message={error} />
      {canReceive && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-sm">
            {count === 0
              ? "Nothing to receive yet"
              : `${count} ${count === 1 ? "line" : "lines"} on this delivery`}
          </span>
          <Button type="submit" disabled={busy}>
            Book delivery
          </Button>
        </div>
      )}
    </form>
  );
}
