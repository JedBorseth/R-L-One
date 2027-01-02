import type { ConfirmedBoughtInLine, PriceCurrency, PurchaseOrder } from "@rl-one/domain";
import { IsoDate } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Loader2Icon, PackageCheckIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import type { Save } from "@/lib/use-save";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** What the buyer has made of one line. */
export interface BuyDraft {
  readonly ticked: boolean;
  readonly supplierCode: string;
  readonly quantity: string;
  /** Undefined for a price on file nobody has typed over: the server works it out for the PO. */
  readonly price: string | undefined;
  readonly dueOn: string;
}

type Asked = Pick<ConfirmedBoughtInLine, "supplierCode" | "quantity" | "price" | "dueOn">;

/** The POs just raised, each with its link and what it comes to. */
export function RaisedOrders({
  orders,
  worth,
}: {
  readonly orders: ReadonlyArray<PurchaseOrder>;
  readonly worth: (po: PurchaseOrder) => string;
}) {
  if (orders.length === 0) return null;
  return (
    <div
      role="status"
      className="bg-success-soft text-success-ink flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-4 py-3 text-sm"
    >
      <PackageCheckIcon className="size-4 shrink-0" />
      <span>Raised:</span>
      {orders.map((po) => (
        <span key={po.poNo}>
          <PurchaseOrderLink poNo={po.poNo}>PO {po.poNo}</PurchaseOrderLink> ({po.supplierName},{" "}
          {worth(po)})
        </span>
      ))}
    </div>
  );
}

/**
 * A list of bought-in things to order: the buyer checks each line, ticks it and raises the POs.
 * Hidden while there is nothing to order.
 */
export function LinesToBuy<
  L extends { readonly partNo: string; readonly description: string },
  D extends BuyDraft,
  P,
>({
  id,
  title,
  description,
  failed,
  result,
  save,
  canRaise,
  button,
  keyOf,
  nameOf,
  draftOf,
  lineOf,
  part,
  columns,
  price,
  currencyOf = (po) => po,
}: {
  /** Makes it a place on the page a link can go to. */
  readonly id?: string;
  readonly title: string;
  readonly description: string;
  readonly failed: string;
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<L>, unknown>;
  readonly save: Save<{ readonly lines: ReadonlyArray<P> }, ReadonlyArray<PurchaseOrder>>;
  readonly canRaise: boolean;
  readonly button: string;
  readonly keyOf: (line: L) => string | number;
  /** A line in the labels of its boxes and in refusals. */
  readonly nameOf: (line: L) => string;
  readonly draftOf: (line: L) => D;
  readonly lineOf: (line: L, draft: D, asked: Asked) => P;
  readonly part: (line: L) => ReactNode;
  /** The columns between the description and the quantity. */
  readonly columns: (
    lines: ReadonlyArray<L>,
    draft: (line: L) => D,
    change: (line: L, patch: Partial<D>) => void,
  ) => ReadonlyArray<Column<L> | false>;
  readonly price: {
    readonly header: string;
    readonly currency: (line: L, draft: D) => PriceCurrency;
    /** The price of a line nobody has typed one for. */
    readonly onFile?: (line: L, draft: D) => string;
    readonly around?: (box: ReactNode, line: L, draft: D) => ReactNode;
  };
  readonly currencyOf?: (po: PurchaseOrder) => PriceCurrency;
}) {
  const [drafts, setDrafts] = useState<ReadonlyMap<string | number, D>>(new Map());
  const [raised, setRaised] = useState<ReadonlyArray<PurchaseOrder>>([]);

  if (AsyncResult.isFailure(result)) {
    return (
      <Panel title={title}>
        <p role="alert" className="text-critical-ink text-sm">
          {failed}
        </p>
      </Panel>
    );
  }
  const lines = AsyncResult.getOrElse(result, () => []);
  if (lines.length === 0 && raised.length === 0) return null;

  const draft = (l: L) => drafts.get(keyOf(l)) ?? draftOf(l);
  const change = (l: L, patch: Partial<D>) =>
    setDrafts((m) => new Map(m).set(keyOf(l), { ...(m.get(keyOf(l)) ?? draftOf(l)), ...patch }));
  const type = (l: L, patch: Partial<BuyDraft>) => change(l, patch as Partial<D>);
  const ticked = lines.filter((l) => draft(l).ticked);

  const submit = async () => {
    const confirmed: Array<P> = [];
    for (const l of ticked) {
      const d = draft(l);
      const quantity = Number(d.quantity);
      const typed = Number(d.price);
      if (d.supplierCode === "") return save.refuse(`Choose a supplier for ${nameOf(l)}.`);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return save.refuse(`Enter how many to order of ${nameOf(l)}.`);
      }
      if (d.price !== undefined && (!d.price.trim() || !Number.isFinite(typed) || typed < 0)) {
        return save.refuse(`Enter a price for ${nameOf(l)}.`);
      }
      confirmed.push(
        lineOf(l, d, {
          supplierCode: d.supplierCode as Asked["supplierCode"],
          quantity,
          ...(d.price === undefined ? {} : { price: typed }),
          ...(d.dueOn ? { dueOn: toIsoDate(d.dueOn) } : {}),
        }),
      );
    }
    const saved = await save.run({ lines: confirmed });
    if (!saved) return;
    const nos = saved.value.map((po) => po.poNo).join(", ");
    toast.success(`${saved.value.length === 1 ? "PO" : "POs"} ${nos} raised`);
    setRaised(saved.value);
    setDrafts(new Map());
  };

  const all: ReadonlyArray<Column<L> | false> = [
    {
      header: <span className="sr-only">Order</span>,
      className: "w-8",
      cell: (l) => (
        <Checkbox
          checked={draft(l).ticked}
          aria-label={`Order ${nameOf(l)}`}
          onCheckedChange={(v) => type(l, { ticked: v === true })}
        />
      ),
    },
    {
      header: "Part",
      cell: (l) => (
        <OneLine text={l.partNo} className="max-w-36">
          {part(l)}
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
    ...columns(lines, draft, change),
    {
      header: "Quantity",
      cell: (l) => (
        <Input
          type="number"
          min={0}
          step="any"
          aria-label={`Quantity of ${nameOf(l)}`}
          className="w-24 tabular"
          value={draft(l).quantity}
          onChange={(e) => type(l, { quantity: e.target.value })}
        />
      ),
    },
    {
      header: price.header,
      cell: (l) => {
        const d = draft(l);
        const box = (
          <PriceInput
            twin={cadTwin(price.currency(l, d))}
            type="number"
            min={0}
            step="any"
            aria-label={`Price of ${nameOf(l)}`}
            placeholder="No price"
            className="w-24 tabular"
            value={d.price ?? price.onFile?.(l, d)}
            onChange={(e) => type(l, { price: e.target.value })}
          />
        );
        return price.around ? price.around(box, l, d) : box;
      },
    },
    {
      header: "Due",
      cell: (l) => (
        <Input
          type="date"
          aria-label={`Due date of ${nameOf(l)}`}
          className="w-36"
          value={draft(l).dueOn}
          onChange={(e) => type(l, { dueOn: e.target.value })}
        />
      ),
    },
  ];

  const panel = (
    <Panel title={title} description={description} contentClassName="grid gap-4">
      <RaisedOrders
        orders={raised}
        worth={(po) =>
          po.totalValue === null ? "value not shown" : formatMoneyIn(po.totalValue, currencyOf(po))
        }
      />
      {lines.length > 0 && (
        <>
          <DataTable
            // With an id, the section around it has the name.
            {...(id === undefined ? { label: title } : {})}
            rows={lines}
            columns={all.filter((column) => !!column)}
            rowKey={keyOf}
            rowProps={(l) => (draft(l).ticked ? { className: "bg-muted" } : {})}
          />
          <Refusal message={save.error} />
          {canRaise && (
            <div className="flex justify-end">
              <Button onClick={submit} disabled={save.busy || ticked.length === 0}>
                {save.busy && <Loader2Icon className="animate-spin" />}
                {button}
              </Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
  if (id === undefined) return panel;
  return (
    <section id={id} aria-label={title} className="scroll-mt-20">
      {panel}
    </section>
  );
}
