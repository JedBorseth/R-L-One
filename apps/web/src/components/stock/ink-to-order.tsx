import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_INK_COUNT_DAYS,
  type Ink,
  InkOrderLine,
  type InkOrderProposal,
  IsoDate,
  inkNeededOn,
  inkPails,
  pailsToQty,
  roundUpToPails,
  unitCount,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertTriangleIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { useSortedRows } from "@/components/data-table/sort-heading";
import { JobLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { InkOnHand, LastCounted } from "@/components/stock/ink-count";
import { inkTypeLabels } from "@/components/stock/ink-model";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { formatDate, formatNumber } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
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
  const inks = AsyncResult.getOrElse(useAtomValue(inksAtom()), () => [] as ReadonlyArray<Ink>);
  const settings = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const countDays = settings?.inkCountDays ?? DEFAULT_INK_COUNT_DAYS;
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

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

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
  const need =
    line.demand > 0
      ? `${formatNumber(line.demand)} ${unitCount(line.unitCode, line.demand)}`
      : jobsText(line.jobs.length);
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
  const seesCosts = can("costs.view");
  const raise = useAtomSet(raiseInkOrderAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  const [added, setAdded] = useState<ReadonlyArray<number>>([]);
  const [quantities, setQuantities] = useState<Record<number, Typed>>({});
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [dueOn, setDueOn] = useState("");
  const [pickedSupplier, setPickedSupplier] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const supplierCode = proposal.supplierCode ?? pickedSupplier;
  const currency = useSupplierCurrency(supplierCode);
  const dirty =
    skipped.size > 0 ||
    added.length > 0 ||
    Object.keys(quantities).length > 0 ||
    Object.keys(prices).length > 0 ||
    dueOn !== "" ||
    pickedSupplier !== "";
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);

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

  /** What goes on the PO, in the ink's unit: pails typed are pails x the pail size. */
  const quantityOf = (l: InkOrderLine) => {
    const typed = quantities[l.partId];
    if (typed === undefined) return l.quantity;
    const n = amountOf(typed.text);
    return typed.as === "pails" ? pailsToQty(n, l.pailSize) : n;
  };
  const unitText = (l: InkOrderLine) => {
    const typed = quantities[l.partId];
    if (typed?.as === "unit") return typed.text;
    const q = quantityOf(l);
    return Number.isNaN(q) ? "" : String(q);
  };
  const pailText = (l: InkOrderLine) => {
    const typed = quantities[l.partId];
    if (typed?.as === "pails") return typed.text;
    const q = quantityOf(l);
    return Number.isNaN(q) ? "" : String(inkPails(q, l.pailSize) ?? "");
  };
  const type = (l: InkOrderLine, as: Typed["as"], text: string) =>
    setQuantities((prev) => ({ ...prev, [l.partId]: { text, as } }));
  const priceOf = (l: InkOrderLine) => {
    const typed = prices[l.partId]?.trim();
    if (!typed) return undefined;
    const n = Number(typed.replace(/[$,]/g, ""));
    return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
  };
  const chosen = lines.filter((l) => !skipped.has(l.partId));
  /** Changed from what RL One suggested: the suggestion shows beside it. */
  const isChanged = (l: InkOrderLine) =>
    quantities[l.partId] !== undefined && suggested.has(l.partId);
  // Columns only some orders need.
  const someCustomer = lines.some((l) => l.customerName);
  const someHeld = lines.some((l) => l.free !== l.physical);
  const someChanged = mayRaise && lines.some(isChanged);
  const late = lines.flatMap((line) => {
    const need = lateFor(line, dueOn);
    return need ? [{ line, need }] : [];
  });
  const reset = () => {
    setSkipped(new Set());
    setAdded([]);
    setQuantities({});
    setPrices({});
    setDueOn("");
    setPickedSupplier("");
  };

  const submit = async () => {
    setError(null);
    if (supplierCode === "") return setError("Pick the supplier to order these inks from");
    if (chosen.length === 0) return setError("Tick at least one ink");
    const poLines = [];
    for (const l of chosen) {
      const quantity = quantityOf(l);
      const price = priceOf(l);
      if (Number.isNaN(quantity)) return setError(`Enter an amount above 0 for ${l.colour}`);
      if (price !== undefined && Number.isNaN(price)) {
        return setError(`Enter the price for ${l.colour}, or leave it blank for the price on file`);
      }
      poLines.push({ partId: l.partId, quantity, ...(price === undefined ? {} : { price }) });
    }
    setBusy(true);
    const exit = await raise({
      payload: {
        supplierCode,
        lines: poLines,
        ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
      },
      reactivityKeys: inkKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Ink PO ${exit.value.poNo} created. Check it, then print or send it.`);
      reset();
      void navigate({ to: "/purchasing/$poNo", params: { poNo: String(exit.value.poNo) } });
    } else {
      setError(describeExit(exit));
    }
  };

  const supplierName = proposal.supplierName ?? "No supplier on file";
  const count = lines.length;
  // By what was proposed, so a row stays where it is while its boxes are typed in.
  const sort = useSortedRows(lines, {
    Ink: (l) => l.colour,
    Type: (l) => inkTypeLabels[l.inkType],
    Customer: (l) => l.customerName,
    Why: (l) => Number(l.belowMin),
    "Needed by": (l) => firstNeed(l)?.on,
    "First job": (l) => firstNeed(l)?.job.woNo,
    "On hand": (l) => l.physical,
    Free: (l) => l.free,
    "Last counted": (l) => l.lastCountedAt,
    Minimum: (l) => l.minStock,
    "Jobs need": (l) => l.demand || l.jobs.length,
    "On order": (l) => l.onOrder,
    Suggested: (l) => l.quantity,
    "To order": (l) => l.quantity,
    Price: (l) => l.price,
  });
  return (
    <Section
      title={supplierName}
      description={
        proposal.supplierCode === null
          ? "These inks have no supplier on file. Pick who to order them from: each ink keeps that supplier."
          : `${count} ${count === 1 ? "ink" : "inks"} to order, on one PO.`
      }
    >
      <div className="grid gap-4">
        <table
          className={cn("w-full text-sm", condensedTable)}
          aria-label={`Ink to order from ${supplierName}`}
        >
          <thead className="text-muted-foreground border-b text-xs">
            <tr>
              {mayRaise && <th className="w-8 py-2" aria-label="Order" />}
              <th
                className={cn("py-2 pr-3 text-left font-medium", fillColumn)}
                {...sort.th("Ink")}
              />
              <th
                className="hidden py-2 pr-3 text-left font-medium 2xl:table-cell"
                {...sort.th("Type")}
              />
              {someCustomer && (
                <th
                  className="hidden py-2 pr-3 text-left font-medium 2xl:table-cell"
                  {...sort.th("Customer")}
                />
              )}
              <th className="py-2 pr-3 text-left font-medium" {...sort.th("Why")} />
              <th className="py-2 pr-3 text-left font-medium" {...sort.th("Needed by")} />
              <th
                className="hidden py-2 pr-3 text-left font-medium 2xl:table-cell"
                {...sort.th("First job")}
              />
              <th className="py-2 pr-3 text-right font-medium" {...sort.th("On hand", true)} />
              {someHeld && (
                <th
                  className="hidden py-2 pr-3 text-right font-medium 2xl:table-cell"
                  {...sort.th("Free", true)}
                />
              )}
              <th
                className="hidden py-2 pr-3 text-left font-medium 2xl:table-cell"
                {...sort.th("Last counted")}
              />
              <th
                className="hidden py-2 pr-3 text-right font-medium 2xl:table-cell"
                {...sort.th("Minimum", true)}
              />
              <th className="py-2 pr-3 text-right font-medium" {...sort.th("Jobs need", true)} />
              <th
                className="hidden py-2 pr-3 text-right font-medium md:table-cell"
                {...sort.th("On order", true)}
              />
              {someChanged && (
                <th
                  className="hidden py-2 pr-3 text-right font-medium lg:table-cell"
                  {...sort.th("Suggested", true)}
                />
              )}
              <th className="py-2 pr-3 text-right font-medium" {...sort.th("To order", true)} />
              {seesCosts && mayRaise && (
                <th className="py-2 pr-3 text-right font-medium" {...sort.th("Price", true)} />
              )}
              {added.length > 0 && <th className="w-8 py-2" aria-label="Take off" />}
            </tr>
          </thead>
          <tbody className="tabular">
            {sort.rows.map((l) => {
              const need = firstNeed(l);
              return (
                <tr key={l.partId} className="border-b last:border-0">
                  {mayRaise && (
                    <td className="py-2">
                      <Checkbox
                        aria-label={`Order ${l.colour}`}
                        checked={!skipped.has(l.partId)}
                        onCheckedChange={(v) =>
                          setSkipped((prev) => {
                            const next = new Set(prev);
                            if (v === true) next.delete(l.partId);
                            else next.add(l.partId);
                            return next;
                          })
                        }
                      />
                    </td>
                  )}
                  <td className="py-2 pr-3 font-medium">
                    <OneLine fill text={l.colour} />
                  </td>
                  <td className="hidden py-2 pr-3 whitespace-nowrap 2xl:table-cell">
                    {inkTypeLabels[l.inkType]}
                  </td>
                  {someCustomer && (
                    <td className="hidden py-2 pr-3 2xl:table-cell">
                      <OneLine text={l.customerName} className="max-w-36" />
                    </td>
                  )}
                  <td className="py-2 pr-3 whitespace-nowrap">
                    <Why line={l} />
                  </td>
                  <td
                    className={cn(
                      "py-2 pr-3 whitespace-nowrap",
                      lateFor(l, dueOn) && "text-critical-ink font-medium",
                    )}
                  >
                    {need ? formatDate(need.on) : "—"}
                  </td>
                  <td className="hidden py-2 pr-3 whitespace-nowrap 2xl:table-cell">
                    {need ? (
                      <>
                        <JobLink woNo={need.job.woNo}>{need.job.woNo}</JobLink>
                        {need.job.runOn ? " runs" : " due"}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right">
                    <InkOnHand ink={l} canCount={canCount} />
                  </td>
                  {someHeld && (
                    <td className="hidden py-2 pr-3 text-right 2xl:table-cell">
                      {formatNumber(l.free)}
                    </td>
                  )}
                  <td className="hidden py-2 pr-3 2xl:table-cell">
                    <LastCounted ink={l} countDays={countDays} />
                  </td>
                  <td className="hidden py-2 pr-3 text-right 2xl:table-cell">
                    {l.minStock > 0 ? formatNumber(l.minStock) : "—"}
                  </td>
                  <td className="py-2 pr-3 text-right whitespace-nowrap">
                    <JobsButton line={l} />
                  </td>
                  <td className="hidden py-2 pr-3 text-right md:table-cell">
                    {l.onOrder > 0
                      ? `${formatNumber(l.onOrder)} ${unitCount(l.unitCode, l.onOrder)}`
                      : "—"}
                  </td>
                  {someChanged && (
                    <td className="text-muted-foreground hidden py-2 pr-3 text-right whitespace-nowrap lg:table-cell">
                      {isChanged(l)
                        ? `${formatNumber(l.quantity)} ${unitCount(l.unitCode, l.quantity)}`
                        : "—"}
                    </td>
                  )}
                  <td className="py-2 pr-3 text-right">
                    {mayRaise ? (
                      <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                        {l.pailSize > 0 && (
                          <>
                            <Input
                              aria-label={`Pails of ${l.colour}`}
                              className="h-8 w-14 text-right"
                              inputMode="decimal"
                              value={pailText(l)}
                              onChange={(e) => type(l, "pails", e.target.value)}
                            />
                            <span className="text-muted-foreground mr-1 text-xs">pails =</span>
                          </>
                        )}
                        <Input
                          aria-label={`Amount of ${l.colour}`}
                          className="h-8 w-20 text-right"
                          inputMode="decimal"
                          value={unitText(l)}
                          onChange={(e) => type(l, "unit", e.target.value)}
                        />
                        <span className="text-muted-foreground text-xs">
                          {unitCount(l.unitCode)}
                        </span>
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
                    )}
                  </td>
                  {seesCosts && mayRaise && (
                    <td className="py-2 pr-3 text-right">
                      <PriceInput
                        twin={cadTwin(currency)}
                        aria-label={`Price of ${l.colour}`}
                        className="ml-auto h-8 w-20 text-right"
                        inputMode="decimal"
                        placeholder={l.price === null ? "No price" : l.price.toFixed(2)}
                        value={prices[l.partId] ?? ""}
                        onChange={(e) =>
                          setPrices((prev) => ({ ...prev, [l.partId]: e.target.value }))
                        }
                      />
                    </td>
                  )}
                  {added.length > 0 && (
                    <td className="py-2">
                      {!suggested.has(l.partId) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-6"
                          aria-label={`Take ${l.colour} off`}
                          onClick={() => setAdded((prev) => prev.filter((p) => p !== l.partId))}
                        >
                          <XIcon className="size-3" />
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {late.length > 0 && (
          <div role="status" className="text-critical-ink grid gap-1 text-sm">
            {late.map(({ line, need }) => (
              <div key={line.partId} className="flex items-start gap-2">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                {line.colour} won't arrive in time: the PO is due {formatDate(dueOn)}, job{" "}
                {need.job.woNo} needs it {formatDate(need.on)}.
              </div>
            ))}
          </div>
        )}
        {mayRaise && (
          <div className="flex flex-wrap items-end gap-3">
            {addable.length > 0 && (
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-add`}>Add an ink</Label>
                <Select
                  none="No other ink"
                  value=""
                  onValueChange={(v) => setAdded((prev) => [...prev, Number(v)])}
                >
                  <SelectTrigger id={`${id}-add`} className="h-8 w-56">
                    <SelectValue placeholder="Top up with another ink" />
                  </SelectTrigger>
                  <SelectContent>
                    {addable.map((i) => (
                      <SelectItem key={i.partId} value={String(i.partId)}>
                        {i.colour}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {proposal.supplierCode === null && (
              <div className="grid w-64 gap-1.5">
                <Label htmlFor={`${id}-supplier`}>Order from</Label>
                <SupplierSelect
                  id={`${id}-supplier`}
                  value={pickedSupplier}
                  onChange={setPickedSupplier}
                />
              </div>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-due`}>Due</Label>
              <Input
                id={`${id}-due`}
                type="date"
                className="h-8 w-40"
                value={dueOn}
                onChange={(e) => setDueOn(e.target.value)}
              />
            </div>
            {dirty && (
              <Button type="button" variant="ghost" size="sm" onClick={reset}>
                Back to the suggestions
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              className="ml-auto"
              disabled={busy || chosen.length === 0 || supplierCode === ""}
              onClick={() => void submit()}
            >
              Create ink PO
            </Button>
          </div>
        )}
        <Refusal message={error} />
      </div>
    </Section>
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
          const shown = inks.filter(
            (i) =>
              q === "" ||
              i.colour.toLowerCase().includes(q) ||
              i.partNo.toLowerCase().includes(q) ||
              (i.customerName ?? "").toLowerCase().includes(q),
          );
          return shown.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {inks.length === 0 ? "No inks yet: add them on Stock, Ink." : "No ink matches."}
            </p>
          ) : (
            <InkTable inks={shown} canCount={canCount} countDays={countDays} />
          );
        }}
      </QueryView>
    </Section>
  );
}

function InkTable({
  inks,
  canCount,
  countDays,
}: {
  readonly inks: ReadonlyArray<Ink>;
  readonly canCount: boolean;
  readonly countDays: number;
}) {
  const sort = useSortedRows(inks, {
    Ink: (i) => i.colour,
    Type: (i) => inkTypeLabels[i.inkType],
    Customer: (i) => i.customerName,
    Supplier: (i) => i.supplierName,
    "On order": (i) => i.onOrder,
    "On hand": (i) => i.physical,
    "Last counted": (i) => i.lastCountedAt,
  });
  return (
    <table className={cn("w-full text-sm", condensedTable)} aria-label="Ink on hand">
      <thead className="text-muted-foreground border-b text-xs">
        <tr>
          <th className="py-2 pr-3 text-left font-medium" {...sort.th("Ink")} />
          <th
            className="hidden py-2 pr-3 text-left font-medium lg:table-cell"
            {...sort.th("Type")}
          />
          <th
            className="hidden py-2 pr-3 text-left font-medium lg:table-cell"
            {...sort.th("Customer")}
          />
          <th
            className="hidden py-2 pr-3 text-left font-medium md:table-cell"
            {...sort.th("Supplier")}
          />
          <th
            className="hidden py-2 pr-3 text-right font-medium sm:table-cell"
            {...sort.th("On order", true)}
          />
          <th className="py-2 pr-3 text-right font-medium" {...sort.th("On hand", true)} />
          <th className="py-2 text-left font-medium" {...sort.th("Last counted")} />
        </tr>
      </thead>
      <tbody className="tabular">
        {sort.rows.map((i) => (
          <tr key={i.partId} className="border-b last:border-0">
            <td className="py-2 pr-3 font-medium">
              <OneLine text={i.colour} className="max-w-64" />
            </td>
            <td className="hidden py-2 pr-3 whitespace-nowrap lg:table-cell">
              {inkTypeLabels[i.inkType]}
            </td>
            <td className="hidden py-2 pr-3 lg:table-cell">
              <OneLine text={i.customerName} />
            </td>
            <td className="hidden py-2 pr-3 md:table-cell">
              <OneLine text={i.supplierName} />
            </td>
            <td className="hidden py-2 pr-3 text-right sm:table-cell">
              {i.onOrder > 0
                ? `${formatNumber(i.onOrder)} ${unitCount(i.unitCode, i.onOrder)}`
                : "—"}
            </td>
            <td className="py-2 pr-3 text-right">
              <InkOnHand ink={i} canCount={canCount} />
            </td>
            <td className="py-2">
              <LastCounted ink={i} countDays={countDays} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
