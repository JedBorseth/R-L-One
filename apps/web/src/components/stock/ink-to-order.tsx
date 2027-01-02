import {
  DEFAULT_INK_COUNT_DAYS,
  type Ink,
  InkOrderLine,
  type InkOrderProposal,
  inkNeededOn,
  inkPails,
  pailsToQty,
  roundUpToPails,
  unitCount,
} from "@rl-one/domain";
import { AlertTriangleIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { useListed } from "@/components/customers/code-choices";
import { Labelled } from "@/components/field-box";
import { JobLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Section } from "@/components/page";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { QueryView } from "@/components/query-view";
import { InkOnHand, LastCounted } from "@/components/stock/ink-count";
import { inkTypeLabels } from "@/components/stock/ink-model";
import {
  type OrderColumn,
  OrderTable,
  ProposedOrder,
  useOrder,
} from "@/components/stock/order-proposal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAccess } from "@/lib/access";
import { formatDate, formatNumber } from "@/lib/format";
import { useLoaded } from "@/lib/use-loaded";
import { inkKeys, inksAtom, inkToOrderAtom, raiseInkOrderAtom } from "@/rpc/ink";
import { companySettingsAtom } from "@/rpc/invoices";

/**
 * Ink to order (docs/ink.md), as one component so it can sit on its own page or in a tab. Inks
 * whose stock and what is on order do not cover the open jobs that print with them, and stock
 * inks below their minimum, by supplier, with on hand, needed for jobs, on order and the amount
 * to order side by side. The buyer ticks inks, changes amounts (as pails or in the ink's unit),
 * adds an ink that isn't suggested and creates one ink PO per supplier. On hand is counted in the
 * row, and every ink can be counted in "Count on hand" below; a count updates the proposal.
 */
export function InkToOrder() {
  const { canCall } = useAccess();
  const canCount = canCall("countInk");
  const inks = useListed(inksAtom());
  const countDays = useLoaded(companySettingsAtom)?.inkCountDays ?? DEFAULT_INK_COUNT_DAYS;
  return (
    <div className="grid gap-6">
      <QueryView atom={inkToOrderAtom}>
        {(proposals) =>
          proposals.length === 0 ? (
            <Section title="Nothing to order">
              <p className="text-muted-foreground text-sm">
                Every ink covers its open jobs and no stock ink is below its minimum. If on hand
                looks wrong, count it below.
              </p>
            </Section>
          ) : (
            proposals.map((p) => (
              <SupplierInks
                key={p.supplierCode ?? "none"}
                proposal={p}
                inks={inks}
                canCount={canCount}
                countDays={countDays}
              />
            ))
          )
        }
      </QueryView>
      <CountOnHand canCount={canCount} countDays={countDays} />
    </div>
  );
}

/** An amount the buyer typed: as pails, or in the ink's own unit. */
type Typed = { readonly text: string; readonly as: "pails" | "unit" };

/** A typed number above 0; NaN when it is not one. */
const amountOf = (text: string) => {
  const n = Number(text.replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 ? n : Number.NaN;
};

/**
 * An ink that isn't suggested, as a line to top up an order with: one pail (or the least to
 * order, if more), nothing short.
 */
const lineFromInk = (ink: Ink) =>
  new InkOrderLine({
    partId: ink.partId,
    partNo: ink.partNo,
    colour: ink.colour,
    inkType: ink.inkType,
    customerName: ink.customerName,
    unitCode: ink.unitCode,
    pailSize: ink.pailSize,
    physical: ink.physical,
    free: ink.free,
    onOrder: ink.onOrder,
    minStock: ink.minStock,
    demand: ink.demand,
    belowMin: false,
    shortForJobs: false,
    lastCountedAt: ink.lastCountedAt,
    lastCountedByName: ink.lastCountedByName,
    jobs: [],
    quantity: roundUpToPails(
      Math.max(ink.orderQty, ink.pailSize > 0 ? ink.pailSize : 1),
      ink.pailSize,
    ),
    price: ink.price,
  });

/** "1 job", "3 jobs". */
const jobsText = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;

/** Why an ink is listed: short for jobs, below its minimum, or both, in one badge. */
function Why({ line }: { readonly line: InkOrderLine }) {
  if (line.shortForJobs) {
    return (
      <StatusBadge tone="critical">
        {line.belowMin ? "Short for jobs, below min" : "Short for jobs"}
      </StatusBadge>
    );
  }
  return line.belowMin ? (
    <StatusBadge tone="warning">
      Below minimum{line.minStock > 0 ? ` (${formatNumber(line.minStock)})` : ""}
    </StatusBadge>
  ) : (
    <StatusBadge tone="neutral">Added</StatusBadge>
  );
}

/** The day the first job needs an ink, and that job; null when no job waits on it. */
const firstNeed = (line: InkOrderLine) => {
  const job = line.jobs[0];
  return job ? { job, on: inkNeededOn(job) } : null;
};

/** The first job's day for an ink that the PO, due `poDue`, comes too late for. */
const lateFor = (line: InkOrderLine, poDue: string) => {
  const need = firstNeed(line);
  return need !== null && poDue !== "" && poDue > need.on ? need : null;
};

/** What the open jobs need of an ink, else how many wait on it; each job is a click away. */
function JobsButton({ line }: { readonly line: InkOrderLine }) {
  const need = line.demand > 0 ? inUnits(line.demand, line) : jobsText(line.jobs.length);
  if (line.jobs.length === 0) return line.demand > 0 ? need : "—";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="underline underline-offset-2"
          aria-label={`Jobs needing ${line.colour}`}
          title={jobsText(line.jobs.length)}
        >
          {need}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[28rem] max-w-[90vw]">
        <JobsNeeding line={line} />
      </PopoverContent>
    </Popover>
  );
}

/** The jobs waiting on an ink, needed first. */
function JobsNeeding({ line }: { readonly line: InkOrderLine }) {
  return (
    <div className="grid gap-2">
      <div className="font-medium">Jobs needing {line.colour}</div>
      <table className="w-full text-xs" aria-label={`Jobs needing ${line.colour}`}>
        <thead className="text-muted-foreground border-b">
          <tr>
            <th className="py-1 pr-2 text-left font-medium">Job</th>
            <th className="py-1 pr-2 text-left font-medium">Customer</th>
            <th className="py-1 pr-2 text-left font-medium">Runs</th>
            <th className="py-1 text-left font-medium">Due</th>
          </tr>
        </thead>
        <tbody className="tabular">
          {line.jobs.map((j) => (
            <tr key={j.woNo} className="border-b last:border-0">
              <td className="py-1 pr-2">
                <JobLink woNo={j.woNo}>{j.woNo}</JobLink>
              </td>
              <td className="py-1 pr-2">{j.customerName ?? "—"}</td>
              <td className="py-1 pr-2">{j.runOn ? formatDate(j.runOn) : "Not planned"}</td>
              <td className="py-1">{formatDate(j.dueOn)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const inUnits = (n: number, { unitCode }: Pick<Ink, "unitCode">) =>
  `${formatNumber(n)} ${unitCount(unitCode, n)}`;

/** Columns that say the same of an ink to order and of one only counted. */
type InkColumn = OrderColumn<Ink | InkOrderLine>;
const typeColumn: InkColumn = {
  name: "Type",
  by: (i) => inkTypeLabels[i.inkType],
  cell: (i) => inkTypeLabels[i.inkType],
  className: "whitespace-nowrap",
};
const onOrderColumn: InkColumn = {
  name: "On order",
  right: true,
  by: (i) => i.onOrder,
  cell: (i) => (i.onOrder > 0 ? inUnits(i.onOrder, i) : "—"),
};
const onHandColumn = (canCount: boolean): InkColumn => ({
  name: "On hand",
  right: true,
  by: (i) => i.physical,
  cell: (i) => <InkOnHand ink={i} canCount={canCount} />,
});
const countedColumn = (countDays: number): InkColumn => ({
  name: "Last counted",
  by: (i) => i.lastCountedAt,
  cell: (i) => <LastCounted ink={i} countDays={countDays} />,
});

function SupplierInks({
  proposal,
  inks,
  canCount,
  countDays,
}: {
  readonly proposal: InkOrderProposal;
  readonly inks: ReadonlyArray<Ink>;
  readonly canCount: boolean;
  readonly countDays: number;
}) {
  const id = useId();
  const { canCall, can } = useAccess();
  const mayRaise = canCall("raiseInkOrder");
  const [added, setAdded] = useState<ReadonlyArray<number>>([]);
  const [pickedSupplier, setPickedSupplier] = useState("");
  const order = useOrder<InkOrderLine, Typed>({
    raise: raiseInkOrderAtom,
    keys: inkKeys,
    supplierCode: proposal.supplierCode ?? pickedSupplier,
    nameOf: (l) => l.colour,
    // In the ink's unit: pails typed are pails x the pail size.
    quantityFrom: (l, { text, as }) =>
      as === "pails" ? pailsToQty(amountOf(text), l.pailSize) : amountOf(text),
    words: {
      quantity: "Enter an amount above 0",
      price: "Enter the price for",
      raised: (poNo) => `Ink PO ${poNo} created. Check it, then print or send it.`,
    },
    more: {
      changed: added.length > 0 || pickedSupplier !== "",
      reset: () => {
        setAdded([]);
        setPickedSupplier("");
      },
    },
  });
  const { dueOn } = order;

  const suggested = new Set(proposal.lines.map((l) => l.partId));
  const lines = [
    ...proposal.lines,
    ...added.flatMap((partId) => {
      if (suggested.has(partId)) return [];
      const ink = inks.find((i) => i.partId === partId);
      return ink ? [lineFromInk(ink)] : [];
    }),
  ];
  // Inks that can top up this order: this supplier's (or, with none on file, those with none).
  const addable = inks.filter(
    (i) =>
      i.active &&
      !lines.some((l) => l.partId === i.partId) &&
      i.supplierCode === proposal.supplierCode,
  );

  /** What an amount box shows: what was typed in it, else what the other one comes to. */
  const textOf = (l: InkOrderLine, as: Typed["as"]) => {
    const typed = order.quantities[l.partId];
    if (typed?.as === as) return typed.text;
    const q = order.quantityOf(l);
    if (Number.isNaN(q)) return "";
    return String(as === "unit" ? q : (inkPails(q, l.pailSize) ?? ""));
  };
  const amountBox = (l: InkOrderLine, as: Typed["as"], label: string, width: string) => (
    <Input
      aria-label={`${label} of ${l.colour}`}
      className={`h-8 text-right ${width}`}
      inputMode="decimal"
      value={textOf(l, as)}
      onChange={(e) => order.typeQuantity(l, { text: e.target.value, as })}
    />
  );
  /** Changed from what RL One suggested: the suggestion shows beside it. */
  const isChanged = (l: InkOrderLine) =>
    order.quantities[l.partId] !== undefined && suggested.has(l.partId);
  const late = lines.flatMap((line) => {
    const need = lateFor(line, dueOn);
    return need ? [{ line, need }] : [];
  });

  // Sorted by what was proposed, so a row stays where it is while its boxes are typed in.
  const columns: ReadonlyArray<OrderColumn<InkOrderLine>> = [
    { ...order.tickColumn, shown: mayRaise },
    {
      name: "Ink",
      by: (l) => l.colour,
      cell: (l) => <OneLine fill text={l.colour} />,
      head: fillColumn,
      className: "font-medium",
    },
    { ...typeColumn, from: "2xl" },
    {
      name: "Customer",
      from: "2xl",
      by: (l) => l.customerName,
      cell: (l) => <OneLine text={l.customerName} className="max-w-36" />,
      shown: lines.some((l) => l.customerName),
    },
    {
      name: "Why",
      by: (l) => Number(l.belowMin),
      cell: (l) => <Why line={l} />,
      className: "whitespace-nowrap",
    },
    {
      name: "Needed by",
      by: (l) => firstNeed(l)?.on,
      cell: (l) => {
        const need = firstNeed(l);
        return need ? formatDate(need.on) : "—";
      },
      className: (l) =>
        `whitespace-nowrap ${lateFor(l, dueOn) ? "text-critical-ink font-medium" : ""}`,
    },
    {
      name: "First job",
      from: "2xl",
      by: (l) => firstNeed(l)?.job.woNo,
      cell: (l) => {
        const job = l.jobs[0];
        if (!job) return "—";
        return (
          <>
            <JobLink woNo={job.woNo}>{job.woNo}</JobLink>
            {job.runOn ? " runs" : " due"}
          </>
        );
      },
      className: "whitespace-nowrap",
    },
    onHandColumn(canCount),
    {
      name: "Free",
      right: true,
      from: "2xl",
      by: (l) => l.free,
      cell: (l) => formatNumber(l.free),
      shown: lines.some((l) => l.free !== l.physical),
    },
    { ...countedColumn(countDays), from: "2xl" },
    {
      name: "Minimum",
      right: true,
      from: "2xl",
      by: (l) => l.minStock,
      cell: (l) => (l.minStock > 0 ? formatNumber(l.minStock) : "—"),
    },
    {
      name: "Jobs need",
      right: true,
      by: (l) => l.demand || l.jobs.length,
      cell: (l) => <JobsButton line={l} />,
      className: "whitespace-nowrap",
    },
    { ...onOrderColumn, from: "md" },
    {
      name: "Suggested",
      right: true,
      from: "lg",
      by: (l) => l.quantity,
      cell: (l) => (isChanged(l) ? inUnits(l.quantity, l) : "—"),
      className: "text-muted-foreground whitespace-nowrap",
      shown: mayRaise && lines.some(isChanged),
    },
    {
      name: "To order",
      right: true,
      by: (l) => l.quantity,
      cell: (l) =>
        mayRaise ? (
          <div className="flex items-center justify-end gap-1 whitespace-nowrap">
            {l.pailSize > 0 && (
              <>
                {amountBox(l, "pails", "Pails", "w-14")}
                <span className="text-muted-foreground mr-1 text-xs">pails =</span>
              </>
            )}
            {amountBox(l, "unit", "Amount", "w-20")}
            <span className="text-muted-foreground text-xs">{unitCount(l.unitCode)}</span>
          </div>
        ) : (
          <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
            {formatNumber(l.quantity)} {unitCount(l.unitCode, l.quantity)}
            {l.pailSize > 0 && (
              <span className="text-muted-foreground text-xs">
                {inkPails(l.quantity, l.pailSize)} pails
              </span>
            )}
          </span>
        ),
    },
    { ...order.priceColumn("Price", "w-20"), shown: can("costs.view") && mayRaise },
    {
      name: "Take off",
      cell: (l) =>
        !suggested.has(l.partId) && (
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={`Take ${l.colour} off`}
            onClick={() => setAdded((prev) => prev.filter((p) => p !== l.partId))}
          >
            <XIcon className="size-3" />
          </Button>
        ),
      shown: added.length > 0,
    },
  ];

  const supplierName = proposal.supplierName ?? "No supplier on file";
  return (
    <ProposedOrder
      order={order}
      mayRaise={mayRaise}
      back="Back to the suggestions"
      save="Create ink PO"
      title={supplierName}
      description={
        proposal.supplierCode === null
          ? "These inks have no supplier on file. Pick who to order them from: each ink keeps that supplier."
          : `${lines.length} ${lines.length === 1 ? "ink" : "inks"} to order, on one PO.`
      }
      label={`Ink to order from ${supplierName}`}
      lines={lines}
      columns={columns}
      note={
        late.length > 0 && (
          <div role="status" className="text-critical-ink grid gap-1 text-sm">
            {late.map(({ line, need }) => (
              <div key={line.partId} className="flex items-start gap-2">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                {line.colour} won't arrive in time: the PO is due {formatDate(dueOn)}, job{" "}
                {need.job.woNo} needs it {formatDate(need.on)}.
              </div>
            ))}
          </div>
        )
      }
      fields={
        <>
          {addable.length > 0 && (
            <Labelled tight id={`${id}-add`} label="Add an ink">
              <Choice
                value=""
                onChange={(v) => setAdded((prev) => [...prev, Number(v)])}
                options={addable.map((i) => [String(i.partId), i.colour])}
                data-adds=""
                placeholder="Top up with another ink"
                id={`${id}-add`}
                className="h-8 w-56"
              />
            </Labelled>
          )}
          {proposal.supplierCode === null && (
            <Labelled tight id={`${id}-supplier`} label="Order from" className="w-64">
              <SupplierSelect
                id={`${id}-supplier`}
                value={pickedSupplier}
                onChange={setPickedSupplier}
              />
            </Labelled>
          )}
        </>
      }
    />
  );
}

/**
 * Every ink in use, suggested or not, with on hand to count and when it was last counted:
 * count-due inks are flagged.
 */
function CountOnHand({
  canCount,
  countDays,
}: {
  readonly canCount: boolean;
  readonly countDays: number;
}) {
  const [search, setSearch] = useState("");
  const columns: ReadonlyArray<OrderColumn<Ink>> = [
    {
      name: "Ink",
      by: (i) => i.colour,
      cell: (i) => <OneLine text={i.colour} className="max-w-64" />,
      className: "font-medium",
    },
    { ...typeColumn, from: "lg" },
    {
      name: "Customer",
      from: "lg",
      by: (i) => i.customerName,
      cell: (i) => <OneLine text={i.customerName} />,
    },
    {
      name: "Supplier",
      from: "md",
      by: (i) => i.supplierName,
      cell: (i) => <OneLine text={i.supplierName} />,
    },
    { ...onOrderColumn, from: "sm" },
    onHandColumn(canCount),
    { ...countedColumn(countDays), last: true },
  ];
  return (
    <Section
      title="Count on hand"
      description={`Ink used on a job is a guess, so on hand drifts. Count any ink here: what you count replaces on hand and the order above follows. Inks not counted in ${countDays} days are flagged.`}
      actions={
        <Input
          aria-label="Find an ink"
          placeholder="Find an ink"
          className="h-8 w-48"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      }
    >
      <QueryView atom={inksAtom()}>
        {(inks) => {
          const q = search.trim().toLowerCase();
          const shown = inks.filter((i) =>
            [i.colour, i.partNo, i.customerName ?? ""].some((t) => t.toLowerCase().includes(q)),
          );
          return shown.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {inks.length === 0 ? "No inks yet: add them on Stock, Ink." : "No ink matches."}
            </p>
          ) : (
            <OrderTable label="Ink on hand" lines={shown} columns={columns} />
          );
        }}
      </QueryView>
    </Section>
  );
}
