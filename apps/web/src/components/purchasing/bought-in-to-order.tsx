import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoughtInLineToOrder,
  type ConfirmedBoughtInLine,
  IsoDate,
  type PurchaseOrder,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, Loader2Icon, PackageCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, Panel, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink, OrderRef, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { date, formatMoney, formatMoneyIn, qty } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { cadTwin } from "@/lib/price-twin";
import { perWord } from "@/lib/units";
import { salesOrdersKey } from "@/rpc/orders";
import { purchasingKey } from "@/rpc/purchasing";
import { boughtInLinesToOrderAtom, raiseBoughtInPurchaseOrdersAtom } from "@/rpc/queues";
import { suppliersAtom } from "@/rpc/suppliers";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** What the buyer has made of one order line. */
interface Draft {
  readonly ticked: boolean;
  readonly supplierCode: string;
  readonly quantity: string;
  readonly price: string;
  /** The unit the price is per: the supplier's price on file's, else each. */
  readonly unitCode: string;
  readonly dueOn: string;
}

/** The order line's draft with the supplier's price on file, when it has one. */
const withSupplier = (line: BoughtInLineToOrder, supplierCode: string) => {
  const onFile = line.suppliers.find((s) => s.supplierCode === supplierCode);
  return {
    supplierCode,
    price: onFile?.price == null ? "" : String(onFile.price),
    unitCode: onFile?.unitCode ?? "EAC",
  };
};

const draftOf = (line: BoughtInLineToOrder): Draft => ({
  ticked: false,
  quantity: String(line.toOrderQty),
  dueOn: line.dueOn,
  // The cheapest supplier with a price on file comes first.
  ...withSupplier(line, line.suppliers[0]?.supplierCode ?? ""),
});

/**
 * Order lines for bought-in products with something left to order (docs/quote-to-invoice-gaps.md
 * 3.8). Each starts with the cheapest supplier that has a price on file for the item and that
 * price; the buyer ticks the lines and raises back-to-back POs, one per supplier and order.
 * Hidden while there is nothing to order.
 */
export function BoughtInLinesToOrder() {
  if (!useAccess().canCall("listBoughtInLinesToOrder")) return null;
  return <BoughtInLinesList />;
}

function BoughtInLinesList() {
  const result = useAtomValue(boughtInLinesToOrderAtom);
  const { buying } = useCadRates();
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).filter(
    (s) => !s.inactive,
  );
  const raise = useAtomSet(raiseBoughtInPurchaseOrdersAtom, { mode: "promiseExit" });
  const canRaise = useAccess().canCall("raiseBoughtInPurchaseOrders");
  const [drafts, setDrafts] = useState<ReadonlyMap<number, Draft>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [raised, setRaised] = useState<ReadonlyArray<PurchaseOrder>>([]);

  if (AsyncResult.isFailure(result)) {
    return (
      <Panel title="Bought-in order lines">
        <p role="alert" className="text-critical-ink text-sm">
          Couldn't load the bought-in order lines to order. Reload the page.
        </p>
      </Panel>
    );
  }
  const lines = AsyncResult.getOrElse(result, () => []);
  if (lines.length === 0 && raised.length === 0) return null;

  const draft = (l: BoughtInLineToOrder) => drafts.get(l.salesOrderLineId) ?? draftOf(l);
  const setDraft = (l: BoughtInLineToOrder, patch: Partial<Draft>) =>
    setDrafts((m) =>
      new Map(m).set(l.salesOrderLineId, {
        ...(m.get(l.salesOrderLineId) ?? draftOf(l)),
        ...patch,
      }),
    );
  const ticked = lines.filter((l) => draft(l).ticked);

  const submit = async () => {
    setError(null);
    const confirmed: Array<ConfirmedBoughtInLine> = [];
    for (const l of ticked) {
      const d = draft(l);
      const what = `${l.partNo} on ${orderText(l)}`;
      const quantity = Number(d.quantity);
      const price = Number(d.price);
      if (d.supplierCode === "") return setError(`Choose a supplier for ${what}.`);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return setError(`Enter how many to order of ${what}.`);
      }
      if (d.price.trim() === "" || !Number.isFinite(price) || price < 0) {
        return setError(`Enter a price for ${what}.`);
      }
      confirmed.push({
        salesOrderLineId: l.salesOrderLineId,
        supplierCode: d.supplierCode as ConfirmedBoughtInLine["supplierCode"],
        quantity,
        price,
        unitCode: d.unitCode,
        ...(d.dueOn ? { dueOn: toIsoDate(d.dueOn) } : {}),
      });
    }
    setBusy(true);
    const exit = await raise({
      payload: { lines: confirmed },
      reactivityKeys: [purchasingKey, salesOrdersKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      const nos = exit.value.map((po) => po.poNo).join(", ");
      toast.success(`${exit.value.length === 1 ? "PO" : "POs"} ${nos} raised`);
      setRaised(exit.value);
      setDrafts(new Map());
    } else {
      setError(describeFailure(exit));
    }
  };

  /** The currency of the supplier a line is ordered from, which its price is in. */
  const currencyOf = (l: BoughtInLineToOrder) => {
    const code = draft(l).supplierCode;
    return buying(
      l.suppliers.find((s) => s.supplierCode === code) ?? suppliers.find((s) => s.code === code),
    );
  };
  /** A line's name in the labels of its boxes. */
  const what = (l: BoughtInLineToOrder) => `${l.partNo} on ${orderText(l)}`;
  const columns: ReadonlyArray<Column<BoughtInLineToOrder>> = [
    {
      header: <span className="sr-only">Order</span>,
      className: "w-8",
      cell: (l) => (
        <Checkbox
          checked={draft(l).ticked}
          aria-label={`Order ${what(l)}`}
          onCheckedChange={(v) => setDraft(l, { ticked: v === true })}
        />
      ),
    },
    {
      header: "Part",
      cell: (l) => (
        <OneLine text={l.partNo} className="max-w-36">
          <Code>{l.partNo}</Code>
        </OneLine>
      ),
      sort: (l) => l.partNo,
    },
    {
      header: "Description",
      priority: 1,
      className: fillColumn,
      cell: (l) => <OneLine fill text={l.description} />,
      sort: (l) => l.description,
    },
    ...(lines.some((l) => l.boughtInType === "supplier_despatch")
      ? [
          {
            header: "Ships",
            priority: 1 as const,
            cell: (l: BoughtInLineToOrder) =>
              l.boughtInType === "supplier_despatch" ? (
                <StatusBadge tone="neutral">Supplier ships</StatusBadge>
              ) : (
                "To stock"
              ),
          },
        ]
      : []),
    {
      header: "For order",
      cell: (l) => (
        <OneLine text={orderText(l)} className="max-w-36 2xl:max-w-48">
          <OrderRef link customerPo={l.customerPo} orderNo={l.orderNo} lineNo={l.lineNo} />
        </OneLine>
      ),
      sort: (l) => l.orderNo,
    },
    {
      header: "Customer",
      priority: 1,
      cell: (l) => (
        <OneLine text={`${l.customerCode} ${l.customerName}`} className="max-w-40">
          <CustomerLink code={l.customerCode}>{l.customerName}</CustomerLink>
        </OneLine>
      ),
      sort: (l) => l.customerName,
    },
    {
      header: "Order qty",
      priority: 2,
      cell: (l) => qty(l.quantity),
      numeric: true,
      sort: (l) => l.quantity,
    },
    ...(lines.some((l) => l.orderedQty > 0)
      ? [
          {
            header: "On order",
            priority: 2 as const,
            cell: (l: BoughtInLineToOrder) => qty(l.orderedQty),
            numeric: true,
          },
        ]
      : []),
    ...(lines.some((l) => l.freeStock > 0)
      ? [
          {
            header: "Free in stock",
            priority: 2 as const,
            cell: (l: BoughtInLineToOrder) => qty(l.freeStock),
            numeric: true,
          },
        ]
      : []),
    {
      header: "To order",
      priority: 1,
      cell: (l) => qty(l.toOrderQty),
      numeric: true,
      sort: (l) => l.toOrderQty,
    },
    {
      header: "Order due",
      priority: 1,
      cell: (l) => date(l.dueOn),
      sort: (l) => l.dueOn,
    },
    ...(lines.some((l) => l.suppliers.length === 0)
      ? [
          {
            header: "Price on file",
            priority: 1 as const,
            cell: (l: BoughtInLineToOrder) =>
              l.suppliers.length === 0 ? (
                <span className="text-warning-ink" title="No supplier price on file for this item">
                  None
                </span>
              ) : (
                "Yes"
              ),
          },
        ]
      : []),
    {
      header: "Supplier",
      cell: (l) => {
        const priced = new Set(l.suppliers.map((s) => s.supplierCode));
        const others = suppliers.filter((s) => !priced.has(s.code));
        return (
          <Select
            value={draft(l).supplierCode}
            onValueChange={(code) => setDraft(l, withSupplier(l, code))}
          >
            <SelectTrigger aria-label={`Supplier for ${what(l)}`} className="w-40 2xl:w-52">
              <SelectValue placeholder="Choose a supplier" />
            </SelectTrigger>
            <SelectContent>
              {l.suppliers.map((s) => (
                <SelectItem key={s.supplierCode} value={s.supplierCode}>
                  {s.supplierName}
                  {s.price === null
                    ? ""
                    : ` · ${formatMoneyIn(s.price, s)} / ${perWord(s.unitCode)}`}
                </SelectItem>
              ))}
              {others.map((s) => (
                <SelectItem key={s.code} value={s.code}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      },
    },
    {
      header: "Quantity",
      cell: (l) => (
        <Input
          type="number"
          min={0}
          step="any"
          aria-label={`Quantity of ${what(l)}`}
          className="w-24 tabular"
          value={draft(l).quantity}
          onChange={(e) => setDraft(l, { quantity: e.target.value })}
        />
      ),
    },
    {
      header: "Price",
      cell: (l) => (
        <span className="grid gap-1">
          <span className="flex items-center gap-1.5">
            <PriceInput
              twin={cadTwin(currencyOf(l))}
              stacked
              type="number"
              min={0}
              step="any"
              aria-label={`Price of ${what(l)}`}
              placeholder="No price"
              className="w-24 tabular"
              value={draft(l).price}
              onChange={(e) => setDraft(l, { price: e.target.value })}
            />
            <span className="text-muted-foreground text-xs">/ {perWord(draft(l).unitCode)}</span>
          </span>
          {/* Here, not under Price on file: a narrow screen leaves that column out. */}
          {l.quotedCostEach !== null && (
            <span className="text-muted-foreground text-xs">
              Quoted on {formatMoney(l.quotedCostEach)} each
            </span>
          )}
        </span>
      ),
    },
    {
      header: "Due",
      cell: (l) => (
        <Input
          type="date"
          aria-label={`Due date of ${what(l)}`}
          className="w-36"
          value={draft(l).dueOn}
          onChange={(e) => setDraft(l, { dueOn: e.target.value })}
        />
      ),
    },
  ];

  return (
    <section id="bought-in" aria-label="Bought-in order lines" className="scroll-mt-20">
      <Panel
        title="Bought-in order lines"
        description="Order lines for products bought from a supplier, less what is already on order or shipped. Each starts with the cheapest supplier price on file for the item. What arrives goes to stock for the order."
        contentClassName="grid gap-4"
      >
        {raised.length > 0 && (
          <div
            role="status"
            className="bg-success-soft text-success-ink flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-4 py-3 text-sm"
          >
            <PackageCheckIcon className="size-4 shrink-0" />
            <span>Raised:</span>
            {raised.map((po) => (
              <span key={po.poNo}>
                <PurchaseOrderLink poNo={po.poNo}>PO {po.poNo}</PurchaseOrderLink> (
                {po.supplierName},{" "}
                {po.totalValue === null
                  ? "value not shown"
                  : formatMoneyIn(po.totalValue, buying(po))}
                )
              </span>
            ))}
          </div>
        )}
        {lines.length > 0 && (
          <>
            <DataTable
              rows={lines}
              columns={columns}
              rowKey={(l) => l.salesOrderLineId}
              rowProps={(l) => (draft(l).ticked ? { className: "bg-muted" } : {})}
            />
            {error && (
              <div
                role="alert"
                className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
              >
                <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {canRaise && (
              <div className="flex justify-end">
                <Button onClick={submit} disabled={busy || ticked.length === 0}>
                  {busy && <Loader2Icon className="animate-spin" />}
                  Order bought-in lines
                </Button>
              </div>
            )}
          </>
        )}
      </Panel>
    </section>
  );
}
