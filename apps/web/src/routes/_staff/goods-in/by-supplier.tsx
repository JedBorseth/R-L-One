import { useAtomSet } from "@effect/atom-react";
import {
  IsoDate,
  isBeyondOverReceiptTolerance,
  isOverReceived,
  type PurchaseOrderBookLine,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { DateFilter, FilterBar, SearchFilter } from "@/components/filters";
import { CustomerLink, OrderLink, PurchaseOrderLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { useGoodsReceived } from "@/components/purchasing/goods-received-toast";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { date, formatNumber, todayIso } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { outworkKeys } from "@/rpc/outwork";
import { purchasingKey } from "@/rpc/purchasing";
import { RlOneClient } from "@/rpc-client";

/**
 * Receive by supplier (OrderlineBOX `PCKt025` / `PCKt029`): a supplier's lines still to come,
 * across all its POs, with the job or sales order each is for. One delivery note that covers
 * lines of several POs is booked in one go: a GRN per PO, each with the delivery note number.
 */

const receiveSearch = searchParams({ supplier: string, from: string, to: string });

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

  return (
    <Page
      title="Receive by supplier"
      description="A supplier's lines still to come across all its purchase orders. Book one delivery note against lines of several orders at once."
    >
      <Section title="Lines due">
        <div className="space-y-4">
          <FilterBar frozen={false}>
            <SearchFilter
              label="Supplier code"
              className="grid w-36 gap-1.5"
              value={supplier}
              onChange={(v) => setSearch({ supplier: v.trim().toUpperCase() || undefined })}
            />
            <DateFilter
              label="Due from"
              value={search.from}
              onChange={(from) => setSearch({ from })}
            />
            <DateFilter label="Due to" value={search.to} onChange={(to) => setSearch({ to })} />
          </FilterBar>
          {supplier === "" ? (
            <p className="text-muted-foreground text-sm">
              Enter a supplier code to see what it still has to deliver.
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
  const atom = RlOneClient.query(
    "listPurchaseOrderLines",
    {
      supplierCode,
      outstandingOnly: true,
      ...(from ? { dueFrom: from as IsoDate } : {}),
      ...(to ? { dueTo: to as IsoDate } : {}),
      limit: 500,
    },
    { reactivityKeys: [purchasingKey] },
  );
  return (
    <QueryView atom={atom}>
      {(rows) =>
        rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {supplierCode} has nothing outstanding in this range.
          </p>
        ) : (
          <DeliveryForm key={supplierCode} supplierCode={supplierCode} rows={rows} />
        )
      }
    </QueryView>
  );
}

type Entry = { readonly quantity: string; readonly close: boolean };

function DeliveryForm({
  supplierCode,
  rows,
}: {
  readonly supplierCode: string;
  readonly rows: ReadonlyArray<PurchaseOrderBookLine>;
}) {
  const canReceive = useAccess().can("purchasing.edit");
  const goodsReceived = useGoodsReceived();
  const receive = useAtomSet(receiveSupplierDeliveryAtom, { mode: "promiseExit" });
  const [adviceNo, setAdviceNo] = useState("");
  const [receivedOn, setReceivedOn] = useState(todayIso());
  const [entries, setEntries] = useState<Record<number, Entry>>({});
  const [error, setError] = useState<string | null>(null);
  const [overs, setOvers] = useState<ReadonlyArray<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey, setKey] = useState(() => crypto.randomUUID());

  const set = (id: number, patch: Partial<Entry>) => {
    setError(null);
    setOvers(null);
    setEntries((prev) => ({
      ...prev,
      [id]: { quantity: "", close: false, ...prev[id], ...patch },
    }));
  };

  const book = async (confirmedOver: boolean) => {
    setError(null);
    const lines = [];
    const over: Array<string> = [];
    for (const row of rows) {
      const entry = entries[row.id];
      const quantity = Number(entry?.quantity ?? "");
      if (!entry || entry.quantity.trim() === "") continue;
      if (!Number.isFinite(quantity) || quantity <= 0) {
        setError(`PO ${row.poNo}/${row.lineNo}: enter a quantity above 0.`);
        return;
      }
      const total = row.receivedQty + quantity;
      const isOver = isOverReceived(row.quantity, total);
      if (isOver) {
        over.push(
          `PO ${row.poNo}/${row.lineNo}: ${formatNumber(total - row.quantity)} ${row.unitCode} over the order` +
            (isBeyondOverReceiptTolerance(row.quantity, total) ? ", beyond the usual 10%" : ""),
        );
      }
      lines.push({
        poLineId: row.id,
        quantity,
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
    } else {
      setError(
        describeCause(exit.cause, {
          unknown: () => "Something went wrong booking the delivery. Try again.",
        }),
      );
    }
  };

  const count = rows.filter((r) => (entries[r.id]?.quantity ?? "").trim() !== "").length;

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
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-muted-foreground text-xs">
            <tr className="border-b text-left">
              <th className="px-3 py-2 font-medium">PO / line</th>
              <th className="px-3 py-2 font-medium">Due</th>
              <th className="px-3 py-2 font-medium">Product</th>
              <th className="px-3 py-2 font-medium">Customer</th>
              <th className="px-3 py-2 font-medium">For</th>
              <th className="px-3 py-2 text-right font-medium">Ordered</th>
              <th className="px-3 py-2 text-right font-medium">Received</th>
              <th className="px-3 py-2 text-right font-medium">Outstanding</th>
              {canReceive && <th className="px-3 py-2 text-right font-medium">Receive</th>}
              {canReceive && <th className="px-3 py-2 text-center font-medium">Close</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b last:border-b-0">
                <td className="px-3 py-2 font-mono">
                  <PurchaseOrderLink poNo={row.poNo}>
                    {row.poNo}/{row.lineNo}
                  </PurchaseOrderLink>
                </td>
                <td className="px-3 py-2">{date(row.dueOn)}</td>
                <td className="max-w-xs truncate px-3 py-2">
                  {row.partNo ? (
                    <span className="font-mono text-[0.93em]">{row.partNo} </span>
                  ) : null}
                  <span className="text-muted-foreground">{row.description}</span>
                </td>
                <td className="px-3 py-2">
                  {row.customerCode ? <CustomerLink code={row.customerCode} /> : "—"}
                </td>
                <td className="px-3 py-2">
                  {row.linkedOrderNo !== null ? (
                    <OrderLink orderNo={row.linkedOrderNo}>
                      {row.linkedOrderNo}
                      {row.linkedOrderLineNo === null ? "" : `/${row.linkedOrderLineNo}`}
                    </OrderLink>
                  ) : row.worksOrderNo !== null ? (
                    `Job ${row.worksOrderNo}`
                  ) : (
                    "—"
                  )}
                  {row.customerPo ? (
                    <span className="text-muted-foreground"> · PO {row.customerPo}</span>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-right tabular">
                  {formatNumber(row.quantity)} <span className="text-xs">{row.unitCode}</span>
                </td>
                <td className="px-3 py-2 text-right tabular">{formatNumber(row.receivedQty)}</td>
                <td className="px-3 py-2 text-right tabular">{formatNumber(row.outstandingQty)}</td>
                {canReceive && (
                  <td className="px-3 py-1.5 text-right">
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      aria-label={`Quantity received for PO ${row.poNo} line ${row.lineNo}`}
                      value={entries[row.id]?.quantity ?? ""}
                      onChange={(e) => set(row.id, { quantity: e.target.value })}
                      className="ml-auto h-8 w-28 text-right tabular"
                    />
                  </td>
                )}
                {canReceive && (
                  <td className="px-3 py-1.5 text-center">
                    <Checkbox
                      aria-label={`Close PO ${row.poNo} line ${row.lineNo}`}
                      checked={entries[row.id]?.close ?? false}
                      onCheckedChange={(v) => set(row.id, { close: v === true })}
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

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
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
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
