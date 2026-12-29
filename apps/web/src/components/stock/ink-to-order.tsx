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
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, AlertTriangleIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { JobLink } from "@/components/links";
import { Section } from "@/components/page";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { QueryView } from "@/components/query-view";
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
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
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

/**
 * Why an ink is listed: short for jobs, below its minimum, or both; the day the first job needs
 * it; and every job waiting, a click away. Warns when the PO's due date is after that day.
 */
function Why({ line, poDue }: { readonly line: InkOrderLine; readonly poDue: string }) {
  const first = line.jobs[0];
  const neededOn = first ? inkNeededOn(first) : null;
  const late = neededOn !== null && poDue !== "" && poDue > neededOn;
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap gap-1">
        {line.shortForJobs && <StatusBadge tone="critical">Short for jobs</StatusBadge>}
        {line.belowMin && (
          <StatusBadge tone="warning">
            Below minimum{line.minStock > 0 ? ` (${formatNumber(line.minStock)})` : ""}
          </StatusBadge>
        )}
        {!line.shortForJobs && !line.belowMin && <StatusBadge tone="neutral">Added</StatusBadge>}
      </div>
      {first && neededOn && (
        <div className="text-muted-foreground text-xs">
          Needed by {formatDate(neededOn)} (job <JobLink woNo={first.woNo}>{first.woNo}</JobLink>
          {first.runOn ? " runs" : " due"})
          {line.jobs.length > 0 && (
            <>
              {" · "}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="text-foreground underline underline-offset-2"
                    aria-label={`Jobs needing ${line.colour}`}
                  >
                    {jobsText(line.jobs.length)}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[28rem] max-w-[90vw]">
                  <JobsNeeding line={line} />
                </PopoverContent>
              </Popover>
            </>
          )}
        </div>
      )}
      {late && first && neededOn && (
        <div className="text-critical-ink flex items-start gap-1 text-xs" role="status">
          <AlertTriangleIcon className="mt-0.5 size-3 shrink-0" />
          Won't arrive in time: the PO is due {formatDate(poDue)}, job {first.woNo} needs it{" "}
          {formatDate(neededOn)}.
        </div>
      )}
    </div>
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
              <th className="py-2 pr-3 text-left font-medium">Ink</th>
              <th className="py-2 pr-3 text-left font-medium">Why</th>
              <th className="py-2 pr-3 text-right font-medium">On hand</th>
              <th className="hidden py-2 pr-3 text-right font-medium sm:table-cell">
                Needed for jobs
              </th>
              <th className="hidden py-2 pr-3 text-right font-medium md:table-cell">On order</th>
              <th className="py-2 pr-3 text-right font-medium">To order</th>
              {seesCosts && mayRaise && <th className="py-2 text-right font-medium">Price</th>}
            </tr>
          </thead>
          <tbody className="tabular">
            {lines.map((l) => (
              <tr key={l.partId} className="border-b align-top last:border-0">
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
                <td className="py-2 pr-3">
                  <div className="flex items-start gap-1">
                    <div>
                      <div className="font-medium">{l.colour}</div>
                      <div className="text-muted-foreground text-xs">
                        {inkTypeLabels[l.inkType]}
                        {l.customerName ? `, ${l.customerName}` : ""}
                      </div>
                    </div>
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
                  </div>
                </td>
                <td className="py-2 pr-3">
                  <Why line={l} poDue={dueOn} />
                </td>
                <td className="py-2 pr-3 text-right">
                  <InkOnHand ink={l} canCount={canCount} />
                  {l.free !== l.physical && (
                    <div className="text-muted-foreground text-xs">{formatNumber(l.free)} free</div>
                  )}
                  <LastCounted ink={l} countDays={countDays} />
                </td>
                <td className="hidden py-2 pr-3 text-right sm:table-cell">
                  {l.demand > 0
                    ? `${formatNumber(l.demand)} ${l.unitCode}`
                    : l.jobs.length > 0
                      ? jobsText(l.jobs.length)
                      : "—"}
                </td>
                <td className="hidden py-2 pr-3 text-right md:table-cell">
                  {l.onOrder > 0 ? `${formatNumber(l.onOrder)} ${l.unitCode}` : "—"}
                </td>
                <td className="py-2 pr-3 text-right">
                  {mayRaise ? (
                    <div className="grid justify-items-end gap-1">
                      <div className="flex items-center justify-end gap-1">
                        {l.pailSize > 0 && (
                          <>
                            <Input
                              aria-label={`Pails of ${l.colour}`}
                              className="h-8 w-16 text-right"
                              inputMode="decimal"
                              value={pailText(l)}
                              onChange={(e) => type(l, "pails", e.target.value)}
                            />
                            <span className="text-muted-foreground mr-1 text-xs">pails =</span>
                          </>
                        )}
                        <Input
                          aria-label={`Amount of ${l.colour}`}
                          className="h-8 w-24 text-right"
                          inputMode="decimal"
                          value={unitText(l)}
                          onChange={(e) => type(l, "unit", e.target.value)}
                        />
                        <span className="text-muted-foreground text-xs">{l.unitCode}</span>
                      </div>
                      {quantities[l.partId] !== undefined && suggested.has(l.partId) && (
                        <div className="text-muted-foreground text-xs">
                          Suggested {formatNumber(l.quantity)} {l.unitCode}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {formatNumber(l.quantity)} {l.unitCode}
                      {l.pailSize > 0 && (
                        <div className="text-muted-foreground text-xs">
                          {inkPails(l.quantity, l.pailSize)} pails
                        </div>
                      )}
                    </>
                  )}
                </td>
                {seesCosts && mayRaise && (
                  <td className="py-2 text-right">
                    <Input
                      aria-label={`Price of ${l.colour}`}
                      className="ml-auto h-8 w-24 text-right"
                      inputMode="decimal"
                      placeholder={l.price === null ? "No price" : formatMoney(l.price)}
                      value={prices[l.partId] ?? ""}
                      onChange={(e) =>
                        setPrices((prev) => ({ ...prev, [l.partId]: e.target.value }))
                      }
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {mayRaise && (
          <div className="flex flex-wrap items-end gap-3">
            {addable.length > 0 && (
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-add`}>Add an ink</Label>
                <Select value="" onValueChange={(v) => setAdded((prev) => [...prev, Number(v)])}>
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
        {error && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {error}
          </div>
        )}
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
            <table className={cn("w-full text-sm", condensedTable)} aria-label="Ink on hand">
              <thead className="text-muted-foreground border-b text-xs">
                <tr>
                  <th className="py-2 pr-3 text-left font-medium">Ink</th>
                  <th className="hidden py-2 pr-3 text-left font-medium md:table-cell">Supplier</th>
                  <th className="hidden py-2 pr-3 text-right font-medium sm:table-cell">
                    On order
                  </th>
                  <th className="py-2 pr-3 text-right font-medium">On hand</th>
                  <th className="py-2 text-right font-medium">Last counted</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {shown.map((i) => (
                  <tr key={i.partId} className="border-b align-top last:border-0">
                    <td className="py-2 pr-3">
                      <div className="font-medium">{i.colour}</div>
                      <div className="text-muted-foreground text-xs">
                        {inkTypeLabels[i.inkType]}
                        {i.customerName ? `, ${i.customerName}` : ""}
                      </div>
                    </td>
                    <td className="hidden py-2 pr-3 md:table-cell">{i.supplierName ?? "—"}</td>
                    <td className="hidden py-2 pr-3 text-right sm:table-cell">
                      {i.onOrder > 0 ? `${formatNumber(i.onOrder)} ${i.unitCode}` : "—"}
                    </td>
                    <td className="py-2 pr-3 text-right">
                      <InkOnHand ink={i} canCount={canCount} />
                    </td>
                    <td className="py-2 text-right">
                      <LastCounted ink={i} countDays={countDays} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
        }}
      </QueryView>
    </Section>
  );
}
