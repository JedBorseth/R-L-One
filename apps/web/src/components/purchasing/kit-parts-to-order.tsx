import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  HOME_CURRENCY,
  IsoDate,
  type KitPartProposal,
  kitPartPriceEach,
  type PriceCurrency,
  type PurchaseOrder,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, Loader2Icon, PackageCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import {
  CustomerLink,
  JobLink,
  OrderRef,
  PartLink,
  PurchaseOrderLink,
} from "@/components/links";
import { describeFailure } from "@/components/production/status";
import { CutShort, FillText, fillColumn } from "@/components/purchasing/cells";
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
import { date, formatMoney, formatMoneyIn, moneyUnit, qty } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { kitsKey } from "@/rpc/kits";
import {
  kitPartProposalsAtom,
  purchasingKey,
  raiseKitPartPurchaseOrdersAtom,
} from "@/rpc/purchasing";
import { suppliersAtom } from "@/rpc/suppliers";
import { useBuyingRates } from "./new-po-dialog";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** What the buyer has made of one proposal. */
interface Draft {
  readonly ticked: boolean;
  readonly supplierCode: string;
  readonly quantity: string;
  /** The price the buyer typed; without one it follows the quantity and the supplier. */
  readonly price: string | undefined;
  readonly dueOn: string;
}

/**
 * The price each on the PO, in its supplier's currency: the unit cost with the part's set-up
 * spread over the quantity.
 */
const priceFor = (p: KitPartProposal, d: Draft, to: PriceCurrency) =>
  String(kitPartPriceEach(p, to, Number(d.quantity)) ?? "");

/** The part's buying terms, when it has any: "Min. order 1,500 · 5% overs · $50.00 set-up". */
const termsOf = (p: KitPartProposal) =>
  [
    ...(p.moq > 0 ? [`Min. order ${qty(p.moq)}`] : []),
    ...(p.oversPct > 0 ? [`${p.oversPct}% overs`] : []),
    ...(p.setupCost > 0 ? [`${formatMoney(p.setupCost)} set-up in the price`] : []),
  ].join(" · ");

const keyOf = (p: KitPartProposal) => `${p.kitWoNo}/${p.partId}`;

const draftOf = (p: KitPartProposal): Draft => ({
  ticked: false,
  supplierCode: p.supplierCode ?? "",
  quantity: String(p.quantity),
  price: undefined,
  dueOn: p.requiredBy,
});

/**
 * Bought-in components open kit jobs are short of (docs/departures.md, "Kits"). The
 * buyer checks each line and raises the POs; what arrives is held for the kit. Hidden while
 * there is nothing to order.
 */
export function KitPartsToOrder() {
  const result = useAtomValue(kitPartProposalsAtom);
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).filter(
    (s) => !s.inactive,
  );
  const raise = useAtomSet(raiseKitPartPurchaseOrdersAtom, { mode: "promiseExit" });
  const buyingRates = useBuyingRates();
  /** The currency of the supplier a line goes to; the proposal's own rate for its own supplier. */
  const currencyOf = (p: KitPartProposal, supplierCode: string): PriceCurrency => {
    const code = suppliers.find((s) => s.code === supplierCode)?.currencyCode ?? p.currencyCode;
    return code === p.currencyCode ? p : buyingRates(code);
  };
  const canRaise = useAccess().canCall("raiseKitPartPurchaseOrders");
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [raised, setRaised] = useState<ReadonlyArray<PurchaseOrder>>([]);

  if (AsyncResult.isFailure(result)) {
    return (
      <Panel title="Bought-in parts for kits">
        <p role="alert" className="text-critical-ink text-sm">
          Couldn't load the parts to order for kits. Reload the page.
        </p>
      </Panel>
    );
  }
  const proposals = AsyncResult.getOrElse(result, () => []);
  if (proposals.length === 0 && raised.length === 0) return null;

  const draft = (p: KitPartProposal) => drafts.get(keyOf(p)) ?? draftOf(p);
  const setDraft = (p: KitPartProposal, patch: Partial<Draft>) =>
    setDrafts((m) => new Map(m).set(keyOf(p), { ...(m.get(keyOf(p)) ?? draftOf(p)), ...patch }));
  const ticked = proposals.filter((p) => draft(p).ticked);

  const submit = async () => {
    setError(null);
    const lines = [];
    for (const p of ticked) {
      const d = draft(p);
      const what = `${p.partNo} on job ${p.kitWoNo}`;
      const quantity = Number(d.quantity);
      const price = Number(d.price);
      // An untouched price is left to the server, which converts it at the PO's own rate.
      const priced = d.price === undefined && p.unitCost !== null;
      if (d.supplierCode === "") return setError(`Choose a supplier for ${what}.`);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return setError(`Enter how many to order of ${what}.`);
      }
      if (!priced && (!d.price?.trim() || !Number.isFinite(price) || price < 0)) {
        return setError(`Enter a price for ${what}.`);
      }
      lines.push({
        kitWoNo: p.kitWoNo,
        partId: p.partId,
        supplierCode: d.supplierCode,
        quantity,
        ...(priced ? {} : { price }),
        ...(d.dueOn ? { dueOn: toIsoDate(d.dueOn) } : {}),
      });
    }
    setBusy(true);
    const exit = await raise({ payload: { lines }, reactivityKeys: [purchasingKey, kitsKey] });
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

  /** A line's name in the labels of its boxes. */
  const what = (p: KitPartProposal) => `${p.partNo} on job ${p.kitWoNo}`;
  const columns: ReadonlyArray<Column<KitPartProposal>> = [
    {
      header: <span className="sr-only">Order</span>,
      className: "w-8",
      cell: (p) => (
        <Checkbox
          checked={draft(p).ticked}
          aria-label={`Order ${what(p)}`}
          onCheckedChange={(v) => setDraft(p, { ticked: v === true })}
        />
      ),
    },
    {
      header: "Part",
      cell: (p) => (
        <CutShort text={p.partNo} className="max-w-36">
          <PartLink partId={p.partId}>{p.partNo}</PartLink>
        </CutShort>
      ),
      sort: (p) => p.partNo,
    },
    {
      header: "Description",
      priority: 1,
      className: fillColumn,
      cell: (p) => <FillText text={p.description} />,
      sort: (p) => p.description,
    },
    {
      header: "Kit job",
      cell: (p) => <JobLink woNo={p.kitWoNo}>{p.kitWoNo}</JobLink>,
      sort: (p) => p.kitWoNo,
    },
    {
      header: "For order",
      priority: 1,
      cell: (p) =>
        p.salesOrderNo === null ? (
          "—"
        ) : (
          <CutShort text={orderText({ ...p, orderNo: p.salesOrderNo })}>
            <OrderRef
              link
              customerPo={p.customerPo}
              orderNo={p.salesOrderNo}
              lineNo={p.lineNo}
            />
          </CutShort>
        ),
      sort: (p) => p.salesOrderNo,
    },
    {
      header: "Customer",
      priority: 2,
      cell: (p) => (
        <CutShort
          text={p.customerCode && `${p.customerCode} ${p.customerName ?? ""}`}
          className="max-w-40"
        >
          {p.customerCode && (
            <CustomerLink code={p.customerCode}>{p.customerName ?? p.customerCode}</CustomerLink>
          )}
        </CutShort>
      ),
      sort: (p) => p.customerName ?? p.customerCode,
    },
    { header: "Kits", priority: 3, cell: (p) => qty(p.kitQuantity), numeric: true },
    {
      header: "Needs",
      priority: 1,
      cell: (p) => qty(p.requiredQty),
      numeric: true,
      sort: (p) => p.requiredQty,
    },
    {
      header: "Wanted",
      priority: 1,
      cell: (p) => date(p.requiredBy),
      sort: (p) => p.requiredBy,
    },
    ...(proposals.some((p) => termsOf(p))
      ? [
          {
            header: "Buying terms",
            priority: 2 as const,
            cell: (p: KitPartProposal) => <CutShort text={termsOf(p)} className="max-w-xs" />,
          },
        ]
      : []),
    {
      header: "Supplier",
      cell: (p) => (
        <Select
          value={draft(p).supplierCode}
          onValueChange={(supplierCode) => setDraft(p, { supplierCode })}
        >
          <SelectTrigger aria-label={`Supplier for ${what(p)}`} className="w-40 2xl:w-52">
            <SelectValue placeholder="Choose a supplier" />
          </SelectTrigger>
          <SelectContent>
            {suppliers.map((s) => (
              <SelectItem key={s.code} value={s.code}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ),
    },
    {
      header: "Quantity",
      cell: (p) => (
        <Input
          type="number"
          min={0}
          step="any"
          aria-label={`Quantity of ${what(p)}`}
          className="w-24 tabular"
          value={draft(p).quantity}
          onChange={(e) => setDraft(p, { quantity: e.target.value })}
        />
      ),
    },
    {
      header: "$ each",
      cell: (p) => {
        const d = draft(p);
        const currency = currencyOf(p, d.supplierCode);
        return (
          <span className="flex items-center gap-1.5">
            <Input
              type="number"
              min={0}
              step="any"
              aria-label={`Price of ${what(p)}`}
              placeholder="No price"
              className="w-24 tabular"
              value={d.price ?? priceFor(p, d, currency)}
              onChange={(e) => setDraft(p, { price: e.target.value })}
            />
            {currency.currencyCode !== HOME_CURRENCY && (
              <span className="text-muted-foreground text-xs">
                {moneyUnit(currency.currencyCode)}
              </span>
            )}
          </span>
        );
      },
    },
    {
      header: "Due",
      cell: (p) => (
        <Input
          type="date"
          aria-label={`Due date of ${what(p)}`}
          className="w-36"
          value={draft(p).dueOn}
          onChange={(e) => setDraft(p, { dueOn: e.target.value })}
        />
      ),
    },
  ];

  return (
    <Panel
      title="Bought-in parts for kits"
      description="Kit components that are bought rather than made, less what is in stock or on order for the kit. What arrives is held for the kit."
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
              <PurchaseOrderLink poNo={po.poNo}>PO {po.poNo}</PurchaseOrderLink> ({po.supplierName},{" "}
              {po.totalValue === null
                ? "value not shown"
                : formatMoneyIn(po.totalValue, po.currencyCode)}
              )
            </span>
          ))}
        </div>
      )}
      {proposals.length > 0 && (
        <>
          <DataTable
            rows={proposals}
            columns={columns}
            rowKey={keyOf}
            rowProps={(p) => (draft(p).ticked ? { className: "bg-muted" } : {})}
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
                Order kit parts
              </Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
