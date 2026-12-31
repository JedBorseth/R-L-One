import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { SpecCosting, SpecDetail } from "@rl-one/domain";
import {
  type BaseInputs,
  costingSetsBlank,
  DEFAULT_QTY_COLUMNS,
  quoteEngine,
  runQuote,
  startingColumns,
} from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalculatorIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { withBreakGp, withBreakValue, withoutBreak } from "@/components/quotes/editor/breaks";
import { ExtrasFields } from "@/components/quotes/editor/extras-fields";
import { PricePanel, type RememberedColumns } from "@/components/quotes/editor/price-panel";
import { CustomerCurrency } from "@/components/quotes/fields";
import { PriceTable } from "@/components/quotes/price-table";
import { QUOTE_TYPE_UI } from "@/components/quotes/types";
import { useQuotingContext } from "@/components/quotes/use-quoting";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { useCustomerCurrency } from "@/lib/customer-currency";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { costSpecMutation, specCostingQuery, specsKey } from "@/rpc/specs";
import { OutdatedNotice } from "./spec-in-place";
import { isSpecEditable } from "./spec-readiness";

/**
 * Costing an item made without a quote (docs/quoting.md, "Costing a spec"): the item's design
 * as the box quote engine's inputs, edited on the quote's own form (the board picker's grade,
 * liner and upgrade dropdowns, print, gluing, extras, margin), priced live, and applied to the
 * item: the blank, scores and each break's cost and price.
 */
export function SpecCostingPanel({ spec }: { readonly spec: SpecDetail }) {
  const { canCall } = useAccess();
  const [open, setOpen] = useState(false);
  const costing = useAtomValue(specCostingQuery(spec.specNo, spec.versionNo));
  if (!canCall("getSpecCosting")) return null;
  const value = AsyncResult.isSuccess(costing) ? costing.value : null;
  const canCost = value?.editable === true && value.inputs !== null && canCall("costSpec");
  return (
    <Panel
      title="Costing"
      description={
        value?.saved
          ? `Costed ${value.costedAt ? formatDate(value.costedAt) : ""}${value.costedBy ? ` by ${value.costedBy}` : ""}`
          : "Not costed on the quote engine"
      }
      action={
        canCost && (
          <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
            <CalculatorIcon />
            {value?.saved ? "Recost" : "Cost it"}
          </Button>
        )
      }
    >
      <div className="space-y-3">
        <OutdatedNotice spec={spec} part="costing" />
        <p className="text-muted-foreground text-sm">
          {value?.saved
            ? `Costed as ${quoteEngine(value.quoteType).title.toLowerCase()} on the quoting rates and price books.`
            : "Cost it the way a quote is costed: the board from the price books, print, gluing and margin."}
        </p>
      </div>
      {open && value && (
        <CostingDialog spec={spec} initial={value} onClose={() => setOpen(false)} />
      )}
    </Panel>
  );
}

function CostingDialog({
  spec,
  initial,
  onClose,
}: {
  readonly spec: SpecDetail;
  readonly initial: SpecCosting;
  readonly onClose: () => void;
}) {
  const ctx = useQuotingContext();
  const { can } = useAccess();
  const currency = useCustomerCurrency(spec.customerCode);
  const [fresh, setFresh] = useState(false);
  const freshResult = useAtomValue(specCostingQuery(spec.specNo, spec.versionNo, true));
  const [inputs, setInputs] = useState<BaseInputs>(initial.inputs as BaseInputs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cost = useAtomSet(costSpecMutation, { mode: "promiseExit" });
  // Starting again from the design costs it as its style's box type, whatever it was before.
  const [quoteType, setQuoteType] = useState(initial.quoteType);
  const setsBlank = costingSetsBlank(quoteType);
  const engine = quoteEngine(quoteType);
  const { Form, Pricing, Shipping, StockSheets } = QUOTE_TYPE_UI[quoteType];
  const remembered = useRef<RememberedColumns>({});
  const run = useMemo(() => runQuote(quoteType, inputs, ctx), [quoteType, inputs, ctx]);
  const notes =
    fresh && AsyncResult.isSuccess(freshResult) ? freshResult.value.notes : initial.notes;

  const form = {
    inputs: run.inputs,
    onChange: (next: BaseInputs) => setInputs(next),
    ctx,
    result: run.result,
    readOnly: false,
  };

  const startOver = () => {
    if (!AsyncResult.isSuccess(freshResult) || freshResult.value.inputs === null) return;
    setQuoteType(freshResult.value.quoteType);
    setInputs(freshResult.value.inputs as BaseInputs);
    setFresh(true);
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    const exit = await cost({
      payload: { specNo: spec.specNo, versionNo: spec.versionNo, quoteType, inputs },
      reactivityKeys: [specsKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Costed ${spec.specNo}`, {
        description: `${exit.value.qtyBreaks.length} quantity breaks priced`,
      });
      onClose();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>Cost {spec.specNo}</DialogTitle>
          <DialogDescription>
            {setsBlank && !isSpecEditable(spec)
              ? `${engine.title}: the item's sizes, style and board as a quote. Pick the board's grade, liner and upgrades, and the print, gluing and margin, then apply: each quantity's cost and price go on the item. Its blank and scores stay as they are. Pinned prices stay.`
              : setsBlank
                ? `${engine.title}: the item's sizes, style and board as a quote. Pick the board's grade, liner and upgrades, and the print, gluing and margin, then apply: the blank, scores and each quantity's cost and price go on the item. Pinned prices stay.`
                : `${engine.title}: what its quote was costed from, at today's prices and rates. Apply puts each quantity's cost and price on the item; its sizes, board and route stay as they are, so change those on the item. Pinned prices stay.`}
          </DialogDescription>
        </DialogHeader>
        {notes.length > 0 && (
          <ul className="bg-warning-soft text-warning-ink grid gap-1 rounded-lg px-3 py-2.5 text-sm">
            {notes.map((n) => (
              <li key={n} className="flex items-start gap-2">
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
                {n}
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-4">
          <div className="grid min-w-0 items-start gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,1fr)_26rem]">
            <div className="grid min-w-0 gap-4">
              <CustomerCurrency value={currency}>
                <Form {...form} />
              </CustomerCurrency>
              <ExtrasFields quoteType={quoteType} {...form} />
              {Shipping && <Shipping {...form} />}
              {StockSheets && <StockSheets {...form} />}
            </div>
            <PricePanel
              columns={run.inputs.columns}
              gpByCol={run.inputs.gpByCol}
              result={run.result}
              overrides={{}}
              unsent={[]}
              modes={["qty"]}
              unit={engine.unit}
              minMarginPct={ctx.settings.approval.minMarginPct}
              readOnly={false}
              showPrices={can("prices.view")}
              showCosts={can("costs.view")}
              showMargins={can("margins.view")}
              currency={currency}
              remembered={remembered}
              startAt={(mode) => startingColumns(mode, DEFAULT_QTY_COLUMNS, ctx).values}
              onColumnsChange={(columns) => setInputs({ ...inputs, columns })}
              restorePoint={() => () => setInputs(inputs)}
              onValueChange={(place, value, own) =>
                setInputs(
                  withBreakValue(
                    { inputs, unsent: [], overrides: {} },
                    run.inputs.columns,
                    place,
                    value,
                    own,
                  ).inputs,
                )
              }
              onRemove={(place) =>
                setInputs(
                  withoutBreak({ inputs, unsent: [], overrides: {} }, run.inputs.columns, place)
                    .inputs,
                )
              }
              onGpChange={(column, gpPct) =>
                setInputs(withBreakGp(inputs, run.inputs.columns, column.key, gpPct))
              }
              pricing={<Pricing {...form} />}
            />
          </div>
          <PriceTable
            result={run.result}
            overrides={{}}
            minMarginPct={ctx.settings.approval.minMarginPct}
            unit={engine.unit}
            showCosts={can("costs.view")}
            showMargins={can("margins.view")}
          />
          {run.result.warnings.length > 0 && (
            <ul className="text-muted-foreground grid gap-1 text-sm">
              {run.result.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
        {error && (
          <p role="alert" className="text-critical-ink text-sm">
            {error}
          </p>
        )}
        <DialogFooter className="sm:justify-between">
          {/* A partition, laminated box, kit or custom job has no box design to start from. */}
          {setsBlank ? (
            <Button variant="ghost" onClick={startOver} disabled={!initial.saved || busy}>
              <RotateCcwIcon />
              Start again from the design
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={apply} disabled={busy}>
              Apply costing
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
