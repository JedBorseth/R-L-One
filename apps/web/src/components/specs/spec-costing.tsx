import { useAtomValue } from "@effect/atom-react";
import type { SpecDetail } from "@rl-one/domain";
import { quoteEngine } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalculatorIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { specCostingQuery } from "@/rpc/specs";
import { OutdatedNotice } from "./spec-in-place";

const CostingDialog = openedLater(() =>
  import("./spec-costing-dialog").then((m) => m.CostingDialog),
);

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
