import { useAtomSet } from "@effect/atom-react";
import {
  type InkOrderLine,
  type InkOrderProposal,
  IsoDate,
  inkPails,
  pailsToQty,
} from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, DropletIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { JobLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { QueryView } from "@/components/query-view";
import { inkTypeLabels, pailsLabel, pailsText } from "@/components/stock/ink-model";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { inkKeys, inkToOrderAtom, raiseInkOrderAtom } from "@/rpc/ink";

/**
 * Ink to order (docs/ink.md): inks whose stock and what is on order do not cover the open jobs
 * that print with them, and stock inks below their minimum, by supplier. Each proposes a
 * quantity, in whole pails for ink bought in pails; the buyer ticks the inks, edits quantities
 * (as pails or in the ink's unit; each fills in the other) and raises one ink PO (a sundry PO)
 * per supplier, in the ink's unit, at the price on file. Goods in puts the ink in stock.
 */
export const Route = createFileRoute("/_staff/stock/ink-to-order")({
  component: InkToOrderPage,
});

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** An amount the buyer typed: as pails, or in the ink's own unit. */
type Typed = { readonly text: string; readonly as: "pails" | "unit" };

/** A typed number above 0; NaN when it is not one. */
const amountOf = (text: string) => {
  const n = Number(text.replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 ? n : Number.NaN;
};

function InkToOrderPage() {
  return (
    <Page
      tabs={<ToOrderTabs current="ink" />}
      title="Ink to order"
      description="Inks short for open jobs, and stock ink below its minimum, by supplier. Tick the inks, check the amounts, then raise one ink PO."
      actions={
        <Button asChild size="sm" variant="outline" className="h-8">
          <Link to="/stock/ink">
            <DropletIcon />
            Ink
          </Link>
        </Button>
      }
    >
      <QueryView atom={inkToOrderAtom}>
        {(proposals) =>
          proposals.length === 0 ? (
            <Section title="Nothing to order">
              <p className="text-muted-foreground text-sm">
                Every ink covers its open jobs and no stock ink is below its minimum.
              </p>
            </Section>
          ) : (
            proposals.map((p) => <SupplierInks key={p.supplierCode ?? "none"} proposal={p} />)
          )
        }
      </QueryView>
    </Page>
  );
}

/** Why an ink is listed: the jobs it is short for, below its minimum, or both. */
function Why({ line }: { readonly line: InkOrderLine }) {
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap gap-1">
        {line.shortForJobs && <StatusBadge tone="critical">Short for jobs</StatusBadge>}
        {line.belowMin && <StatusBadge tone="warning">Below minimum</StatusBadge>}
      </div>
      {line.jobs.length > 0 && (
        <div className="text-muted-foreground text-xs">
          {line.jobs.slice(0, 4).map((j, i) => (
            <span key={j.woNo}>
              {i > 0 && ", "}
              <JobLink woNo={j.woNo}>{j.woNo}</JobLink> due {formatDate(j.dueOn)}
            </span>
          ))}
          {line.jobs.length > 4 && ` and ${line.jobs.length - 4} more`}
        </div>
      )}
    </div>
  );
}

function SupplierInks({ proposal }: { readonly proposal: InkOrderProposal }) {
  const id = useId();
  const { canCall, can } = useAccess();
  const canRaise = canCall("raiseInkOrder") && proposal.supplierCode !== null;
  const seesCosts = can("costs.view");
  const raise = useAtomSet(raiseInkOrderAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  const [quantities, setQuantities] = useState<Record<number, Typed>>({});
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [dueOn, setDueOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty =
    skipped.size > 0 ||
    Object.keys(quantities).length > 0 ||
    Object.keys(prices).length > 0 ||
    dueOn !== "";
  useHoldLiveUpdates(dirty);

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
  const chosen = proposal.lines.filter((l) => !skipped.has(l.partId));

  const submit = async () => {
    setError(null);
    if (proposal.supplierCode === null) return;
    if (chosen.length === 0) return setError("Tick at least one ink");
    const lines = [];
    for (const l of chosen) {
      const quantity = quantityOf(l);
      const price = priceOf(l);
      if (Number.isNaN(quantity)) return setError(`Enter an amount above 0 for ${l.colour}`);
      if (price !== undefined && Number.isNaN(price)) {
        return setError(`Enter the price for ${l.colour}, or leave it blank for the price on file`);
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
      reactivityKeys: inkKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Ink PO ${exit.value.poNo} raised for ${proposal.supplierName}`);
      setSkipped(new Set());
      setQuantities({});
      setPrices({});
      setDueOn("");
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
          ? "Set the supplier (and its price) on each ink on Stock, Ink, to order it here."
          : `${proposal.lines.length} ${proposal.lines.length === 1 ? "ink" : "inks"} to order.`
      }
    >
      <div className="grid gap-4">
        <table className="w-full text-sm" aria-label={`Ink to order from ${supplierName}`}>
          <thead className="text-muted-foreground border-b text-xs">
            <tr>
              {canRaise && <th className="w-8 py-2" aria-label="Order" />}
              <th className="py-2 pr-3 text-left font-medium">Ink</th>
              <th className="py-2 pr-3 text-left font-medium">Why</th>
              <th className="py-2 pr-3 text-right font-medium">Free</th>
              <th className="hidden py-2 pr-3 text-right font-medium md:table-cell">On order</th>
              <th className="hidden py-2 pr-3 text-right font-medium lg:table-cell">Minimum</th>
              <th className="py-2 pr-3 text-right font-medium">To order</th>
              {seesCosts && canRaise && <th className="py-2 text-right font-medium">Price</th>}
            </tr>
          </thead>
          <tbody className="tabular">
            {proposal.lines.map((l) => (
              <tr key={l.partId} className="border-b align-top last:border-0">
                {canRaise && (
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
                  <div className="font-medium">{l.colour}</div>
                  <div className="text-muted-foreground text-xs">
                    {inkTypeLabels[l.inkType]}
                    {l.customerName ? `, ${l.customerName}` : ""}
                  </div>
                </td>
                <td className="py-2 pr-3">
                  <Why line={l} />
                </td>
                <td className="py-2 pr-3 text-right">
                  {formatNumber(l.free)} {l.unitCode}
                  {l.pailSize > 0 && (
                    <div className="text-muted-foreground text-xs">
                      {pailsLabel(pailsText(l.free, l.pailSize) ?? "0")}
                    </div>
                  )}
                </td>
                <td className="hidden py-2 pr-3 text-right md:table-cell">
                  {l.onOrder > 0 ? `${formatNumber(l.onOrder)} ${l.unitCode}` : "—"}
                </td>
                <td className="hidden py-2 pr-3 text-right lg:table-cell">
                  {l.minStock > 0 ? `${formatNumber(l.minStock)} ${l.unitCode}` : "—"}
                </td>
                <td className="py-2 pr-3 text-right">
                  {canRaise ? (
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
                  ) : (
                    <>
                      {formatNumber(l.quantity)} {l.unitCode}
                      {l.pailSize > 0 && (
                        <div className="text-muted-foreground text-xs">
                          {pailsLabel(pailsText(l.quantity, l.pailSize) ?? "0")}
                        </div>
                      )}
                    </>
                  )}
                </td>
                {seesCosts && canRaise && (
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
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSkipped(new Set());
                  setQuantities({});
                  setPrices({});
                  setDueOn("");
                }}
              >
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
              Raise ink PO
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
