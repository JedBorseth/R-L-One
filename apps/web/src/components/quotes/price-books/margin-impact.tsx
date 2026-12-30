import { useAtomValue } from "@effect/atom-react";
import type { PriceBookImpact, PriceImpactRow, QuotingRatesImpact } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";
import { EmptyMessage, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink, SpecLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { NumberInput } from "@/components/quotes/fields";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useSettled } from "@/hooks/use-settled";
import { formatDate, formatInteger, formatNumber, price } from "@/lib/format";
import type { priceBookImpactAtom } from "@/rpc/price-books";
import type { quotingRatesImpactAtom } from "@/rpc/quoting-setup";

const pct = (v: number) => `${formatNumber(Math.round(v * 10) / 10)}%`;

const columns: ReadonlyArray<Column<PriceImpactRow>> = [
  {
    header: "Item or quote",
    cell: (r) =>
      r.kind === "item" ? (
        <SpecLink specNo={r.key} />
      ) : (
        <Link
          to="/quotes/$quoteNo"
          params={{ quoteNo: r.key }}
          className="font-mono font-medium underline-offset-4 hover:underline"
        >
          Quote {r.label}
        </Link>
      ),
    sort: (r) => r.label,
  },
  { header: "Status", cell: (r) => <StatusBadge status={r.status} />, sort: (r) => r.status },
  {
    header: "Customer",
    cell: (r) => (
      <OneLine text={r.customerName}>
        {r.customerCode === null ? (
          r.customerName
        ) : (
          <CustomerLink code={r.customerCode}>{r.customerName}</CustomerLink>
        )}
      </OneLine>
    ),
    sort: (r) => r.customerName,
  },
  {
    header: "Description",
    cell: (r) => <OneLine className="max-w-64">{r.description}</OneLine>,
    sort: (r) => r.description,
    priority: 3,
  },
  {
    header: "Quantity",
    cell: (r) => formatInteger(r.quantity),
    sort: (r) => r.quantity,
    numeric: true,
    priority: 2,
  },
  {
    header: "Sells at (each)",
    cell: (r) => price(r.priceEach),
    sort: (r) => r.priceEach,
    numeric: true,
    priority: 1,
  },
  {
    header: "Cost (each)",
    cell: (r) => `${price(r.oldCostEach)} → ${price(r.newCostEach)}`,
    sort: (r) => r.newCostEach - r.oldCostEach,
    numeric: true,
    priority: 1,
  },
  {
    header: "Margin",
    cell: (r) => (
      <span className="font-medium">
        <span className="text-muted-foreground font-normal">{pct(r.oldMarginPct)} → </span>
        {pct(r.newMarginPct)}
      </span>
    ),
    sort: (r) => r.newMarginPct,
    numeric: true,
  },
];

/** What a change to a price book, or to a rate table, does to margins. */
type Impact = PriceBookImpact | QuotingRatesImpact;
type ImpactAtom =
  | ReturnType<typeof priceBookImpactAtom>
  | ReturnType<typeof quotingRatesImpactAtom>;

/**
 * "Affected by this price change" (docs/quoting.md, "What a price change does to margins"): the
 * items and open quotes whose margin it takes under a target, worst first. `query` asks for them
 * under a target of its own, or the one from Setup when it is given nothing.
 */
export function MarginImpact({
  query,
  description,
  of = "price",
}: {
  readonly query: (target?: { readonly targetMarginPct: number | null }) => ImpactAtom;
  readonly description: string;
  readonly of?: "price" | "rate";
}) {
  // Undefined: the target from Setup; null: every margin that falls.
  const [target, setTarget] = useState<number | null | undefined>(undefined);
  // Every item and open quote is costed twice for an answer, so not on each key typed.
  const settled = useSettled(target);
  const result: AsyncResult.AsyncResult<Impact, unknown> = useAtomValue<
    AsyncResult.AsyncResult<Impact, unknown>
  >(query(settled === undefined ? undefined : { targetMarginPct: settled }));
  const loaded = AsyncResult.isSuccess(result) ? result.value : undefined;
  return (
    <Panel title={`Affected by this ${of} change`} description={description}>
      <div className="mb-3 max-w-48">
        <NumberInput
          label="Margin under"
          value={target === undefined ? (loaded?.targetMarginPct ?? null) : target}
          onChange={setTarget}
          suffix="%"
          allowBlank
          min={0}
        />
      </div>
      {AsyncResult.builder(result)
        .onInitial(() => <Skeleton className="h-40 rounded-xl" />)
        .onFailure(() => (
          <EmptyMessage icon={CircleAlertIcon} title="Couldn't work out the margins" />
        ))
        .onSuccess((impact) => <Rows impact={impact} of={of} />)
        .render()}
    </Panel>
  );
}

function Rows({ impact, of }: { readonly impact: Impact; readonly of: "price" | "rate" }) {
  if (impact.effectiveDate === null) {
    return (
      <EmptyMessage title={`These ${of}s have never changed, so there is nothing to compare`} />
    );
  }
  return (
    <div className="grid gap-3">
      <DataTable
        label={`Affected by this ${of} change`}
        rows={impact.rows}
        columns={columns}
        rowKey={(r) => `${r.kind}:${r.key}`}
        empty={
          impact.targetMarginPct === null
            ? "No margin falls."
            : `No margin falls under ${pct(impact.targetMarginPct)}.`
        }
      />
      <p className="text-muted-foreground text-xs">
        {of === "price" ? "Prices" : "Rates"} of {formatDate(impact.effectiveDate)}. Checked{" "}
        {formatInteger(impact.itemsChecked)} items and {formatInteger(impact.quotesChecked)} open
        quotes at both {of}s; each shows its worst quantity. Empty the box to see every margin that
        falls.
        {impact.itemsNotCosted > 0 &&
          ` ${formatInteger(impact.itemsNotCosted)} items have no costing, so nothing says which ${of === "price" ? "board prices" : "rates"} they use: they are not in this list.`}
      </p>
    </div>
  );
}
