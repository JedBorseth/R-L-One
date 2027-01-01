import { useAtomSet } from "@effect/atom-react";
import { IsoDate, type PalletOrderLine, type PalletOrderProposal } from "@rl-one/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { useId, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { useSortedRows } from "@/components/data-table/sort-heading";
import { JobLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import {
  emptyPalletKeys,
  emptyPalletsToOrderAtom,
  raiseEmptyPalletOrderAtom,
} from "@/rpc/empty-pallets";

/**
 * Pallets to order (docs/empty-pallets.md): stocked pallet sizes whose on hand plus on order
 * does not cover the open jobs packed on them plus their minimum, by supplier. Each proposes a
 * quantity (at least the usual order); the buyer unticks or changes it and raises one PO per
 * supplier at the price on file. Goods in puts the pallets in stock. Self-contained, so a
 * page of things to order can show it as one of its tabs.
 */
export function EmptyPalletsToOrder() {
  return (
    <QueryView atom={emptyPalletsToOrderAtom}>
      {(proposals) =>
        proposals.length === 0 ? (
          <Section title="No pallets to order">
            <p className="text-muted-foreground text-sm">
              Every stocked size has enough on hand and on order for its open jobs and minimum.
            </p>
          </Section>
        ) : (
          <div className="grid gap-6">
            {proposals.map((p) => (
              <SupplierPallets key={p.supplierCode ?? "none"} proposal={p} />
            ))}
          </div>
        )
      }
    </QueryView>
  );
}

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** Why a size is listed: the jobs it is short for, below its minimum, or both, in one badge. */
function Why({ line }: { readonly line: PalletOrderLine }) {
  if (!line.shortForJobs) {
    return line.belowMin ? <StatusBadge tone="warning">Below minimum</StatusBadge> : "—";
  }
  return (
    <StatusBadge tone="critical">
      {line.belowMin ? "Short for jobs, below minimum" : "Short for jobs"}
    </StatusBadge>
  );
}

/** The jobs waiting on a size, with their pallets and due dates: every one is in the tooltip. */
function Jobs({ jobs }: { readonly jobs: PalletOrderLine["jobs"] }) {
  return (
    <OneLine
      fill
      text={jobs
        .map((j) => `${j.woNo} (${formatInteger(j.pallets)}) due ${formatDate(j.dueOn)}`)
        .join(", ")}
    >
      {jobs.length > 0 && (
        <>
          {jobs.slice(0, 4).map((j, i) => (
            <span key={j.woNo}>
              {i > 0 && ", "}
              <JobLink woNo={j.woNo}>{j.woNo}</JobLink> ({formatInteger(j.pallets)}) due{" "}
              {formatDate(j.dueOn)}
            </span>
          ))}
          {jobs.length > 4 && ` and ${jobs.length - 4} more`}
        </>
      )}
    </OneLine>
  );
}

function SupplierPallets({ proposal }: { readonly proposal: PalletOrderProposal }) {
  const id = useId();
  const { canCall, can } = useAccess();
  const canRaise = canCall("raiseEmptyPalletOrder") && proposal.supplierCode !== null;
  const seesCosts = can("costs.view");
  const raise = useAtomSet(raiseEmptyPalletOrderAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  // By what was proposed, so a row stays where it is while its boxes are typed in.
  const sort = useSortedRows(proposal.lines, {
    Size: (l) => l.description,
    Why: (l) => Number(l.belowMin) + 2 * Number(l.shortForJobs),
    Jobs: (l) => l.jobs[0]?.dueOn,
    "On hand": (l) => l.onHand,
    "On order": (l) => l.onOrder,
    "Jobs need": (l) => l.demand,
    Minimum: (l) => l.minStock,
    "To order": (l) => l.quantity,
    Cost: (l) => l.price,
  });
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [prices, setPrices] = useState<Record<number, string>>({});
  const currency = useSupplierCurrency(proposal.supplierCode);
  const [dueOn, setDueOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty =
    skipped.size > 0 ||
    Object.keys(quantities).length > 0 ||
    Object.keys(prices).length > 0 ||
    dueOn !== "";
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);

  const quantityOf = (l: PalletOrderLine) => {
    const typed = quantities[l.partId];
    if (typed === undefined) return l.quantity;
    const n = Number(typed.replace(/,/g, "").trim());
    return Number.isInteger(n) && n > 0 ? n : Number.NaN;
  };
  const priceOf = (l: PalletOrderLine) => {
    const typed = prices[l.partId]?.trim();
    if (!typed) return undefined;
    const n = Number(typed.replace(/[$,]/g, ""));
    return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
  };
  const chosen = proposal.lines.filter((l) => !skipped.has(l.partId));
  const reset = () => {
    setSkipped(new Set());
    setQuantities({});
    setPrices({});
    setDueOn("");
  };

  const submit = async () => {
    setError(null);
    if (proposal.supplierCode === null) return;
    if (chosen.length === 0) return setError("Tick at least one size");
    const lines = [];
    for (const l of chosen) {
      const quantity = quantityOf(l);
      const price = priceOf(l);
      if (Number.isNaN(quantity)) {
        return setError(`Enter a whole number of pallets above 0 for ${l.description}`);
      }
      if (price !== undefined && Number.isNaN(price)) {
        return setError(
          `Enter the cost of ${l.description}, or leave it blank for the price on file`,
        );
      }
      lines.push({ partId: l.partId, quantity, ...(price === undefined ? {} : { price }) });
    }
    setBusy(true);
    const exit = await raise({
      payload: {
        supplierCode: proposal.supplierCode,
        lines,
        ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
      },
      reactivityKeys: emptyPalletKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Pallet PO ${exit.value.poNo} raised for ${proposal.supplierName}`);
      reset();
      void navigate({ to: "/purchasing/$poNo", params: { poNo: String(exit.value.poNo) } });
    } else {
      setError(describeExit(exit));
    }
  };

  const supplierName = proposal.supplierName ?? "No supplier on file";
  return (
    <Section
      title={supplierName}
      description={
        proposal.supplierCode === null
          ? "These sizes have no supplier. Set it (and its cost) on each size, to order it here."
          : `${proposal.lines.length} ${proposal.lines.length === 1 ? "size" : "sizes"} to order.`
      }
    >
      <div className="grid gap-4">
        {proposal.supplierCode === null && (
          <Button variant="outline" size="sm" className="justify-self-start" asChild>
            <Link to="/stock/empty-pallets">Set suppliers on Empty pallets</Link>
          </Button>
        )}
        <table
          className={cn("w-full text-sm", condensedTable)}
          aria-label={`Pallets to order from ${supplierName}`}
        >
          <thead className="text-muted-foreground border-b text-xs">
            <tr>
              {canRaise && <th className="w-8 py-2" aria-label="Order" />}
              <th className="py-2 pr-3 text-left font-medium" {...sort.th("Size")} />
              <th className="py-2 pr-3 text-left font-medium" {...sort.th("Why")} />
              <th
                className={cn("py-2 pr-3 text-left font-medium", fillColumn)}
                {...sort.th("Jobs")}
              />
              <th className="py-2 pr-3 text-right font-medium" {...sort.th("On hand", true)} />
              <th
                className="hidden py-2 pr-3 text-right font-medium md:table-cell"
                {...sort.th("On order", true)}
              />
              <th
                className="hidden py-2 pr-3 text-right font-medium lg:table-cell"
                {...sort.th("Jobs need", true)}
              />
              <th
                className="hidden py-2 pr-3 text-right font-medium lg:table-cell"
                {...sort.th("Minimum", true)}
              />
              <th className="py-2 pr-3 text-right font-medium" {...sort.th("To order", true)} />
              {seesCosts && canRaise && (
                <th className="py-2 text-right font-medium" {...sort.th("Cost", true)} />
              )}
            </tr>
          </thead>
          <tbody className="tabular">
            {sort.rows.map((l) => (
              <tr key={l.partId} className="border-b last:border-0">
                {canRaise && (
                  <td className="py-2">
                    <Checkbox
                      aria-label={`Order ${l.description}`}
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
                  <OneLine text={l.description} className="max-w-64" />
                </td>
                <td className="py-2 pr-3 whitespace-nowrap">
                  <Why line={l} />
                </td>
                <td className="py-2 pr-3">
                  <Jobs jobs={l.jobs} />
                </td>
                <td className="py-2 pr-3 text-right">{formatInteger(l.onHand)}</td>
                <td className="hidden py-2 pr-3 text-right md:table-cell">
                  {l.onOrder > 0 ? formatInteger(l.onOrder) : "—"}
                </td>
                <td className="hidden py-2 pr-3 text-right lg:table-cell">
                  {l.demand > 0 ? formatInteger(l.demand) : "—"}
                </td>
                <td className="hidden py-2 pr-3 text-right lg:table-cell">
                  {l.minStock > 0 ? formatInteger(l.minStock) : "—"}
                </td>
                <td className="py-2 pr-3 text-right">
                  {canRaise ? (
                    <Input
                      aria-label={`Pallets of ${l.description} to order`}
                      className="ml-auto h-8 w-24 text-right"
                      inputMode="numeric"
                      value={quantities[l.partId] ?? String(l.quantity)}
                      onChange={(e) =>
                        setQuantities((prev) => ({ ...prev, [l.partId]: e.target.value }))
                      }
                    />
                  ) : (
                    formatInteger(l.quantity)
                  )}
                </td>
                {seesCosts && canRaise && (
                  <td className="py-2 text-right">
                    <PriceInput
                      twin={cadTwin(currency)}
                      aria-label={`Cost of ${l.description}`}
                      className="ml-auto h-8 w-24 text-right"
                      inputMode="decimal"
                      placeholder={l.price === null ? "No price" : l.price.toFixed(2)}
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
        {canRaise && (
          <div className="flex flex-wrap items-end gap-3">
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
                Back to the proposal
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              className="ml-auto"
              disabled={busy || chosen.length === 0}
              onClick={() => void submit()}
            >
              Raise pallet PO
            </Button>
          </div>
        )}
        <Refusal message={error} />
      </div>
    </Section>
  );
}
