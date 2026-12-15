import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { PurchaseOrderBookLine } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import {
  cancelPurchaseOrderLineAtom,
  jobBoardLinesAtom,
  purchasingKey,
  updatePurchaseOrderLineAtom,
} from "@/rpc/purchasing";

/**
 * What happens to a job's board when its order line changes (quote-to-invoice 3.7): the order
 * line dialogs offer to cancel the board PO lines still to come with the line, or to change
 * their quantity with it. Shown only to staff who may change PO lines.
 */
export type BoardChange =
  | { readonly kind: "cancel" }
  | { readonly kind: "quantity"; readonly from: number; readonly to: number | null };

/** One empty list, so an unloaded query hands the dialog the same value each render. */
const NONE: ReadonlyArray<PurchaseOrderBookLine> = [];

interface Choice {
  readonly apply: boolean;
  readonly quantity: string;
}

/** The new quantity for a board line when its job goes from `from` to `to`. */
const scaled = (line: PurchaseOrderBookLine, from: number, to: number) =>
  Math.max(Math.ceil((line.quantity * to) / from), Math.ceil(line.receivedQty), 1);

/**
 * `element` goes in the dialog; `apply` runs after the order line was saved and changes the
 * ticked PO lines, reporting any it could not. For a cancel, `decision` is what to pass as
 * `cancelOrderLine`'s `boardPo` instead (the server then deals with the board in the same
 * transaction): `cancel` when every line still to come is ticked, else `keep`, and undefined
 * with no board on order (or none shown); `reportCancelled` then says which lines went.
 */
export function useBoardPoFollowOn(
  woNo: number | null,
  change: BoardChange,
): {
  readonly element: ReactNode;
  readonly apply: () => Promise<void>;
  readonly decision: () => "cancel" | "keep" | undefined;
  readonly reportCancelled: () => void;
} {
  const { canCall } = useAccess();
  const allowed =
    woNo !== null &&
    canCall("listPurchaseOrderLines") &&
    canCall(change.kind === "cancel" ? "cancelPurchaseOrderLine" : "updatePurchaseOrderLine");
  const [lines, setLines] = useState<ReadonlyArray<PurchaseOrderBookLine>>([]);
  const [choices, setChoices] = useState<ReadonlyMap<number, Choice>>(new Map());
  const cancel = useAtomSet(cancelPurchaseOrderLineAtom, { mode: "promiseExit" });
  const update = useAtomSet(updatePurchaseOrderLineAtom, { mode: "promiseExit" });

  const active = change.kind === "cancel" || (change.to !== null && change.to !== change.from);
  const choiceOf = (line: PurchaseOrderBookLine): Choice =>
    choices.get(line.id) ?? {
      apply: change.kind === "cancel" ? line.receivedQty === 0 : true,
      quantity:
        change.kind === "quantity" && change.to !== null
          ? String(scaled(line, change.from, change.to))
          : String(line.quantity),
    };

  const apply = async () => {
    if (!allowed || !active) return;
    for (const line of lines) {
      const choice = choiceOf(line);
      if (!choice.apply) continue;
      const label = `PO ${line.poNo} line ${line.lineNo}`;
      if (change.kind === "cancel") {
        if (line.receivedQty > 0) continue;
        const exit = await cancel({
          payload: { id: line.id },
          reactivityKeys: [purchasingKey],
        });
        if (Exit.isSuccess(exit)) toast.success(`Board ${label} cancelled`);
        else toast.error(`Couldn't cancel board ${label}`, { description: describeExit(exit) });
      } else {
        const quantity = Number(choice.quantity);
        if (!Number.isInteger(quantity) || quantity <= 0 || quantity === line.quantity) continue;
        const exit = await update({
          payload: { id: line.id, quantity },
          reactivityKeys: [purchasingKey],
        });
        if (Exit.isSuccess(exit)) {
          toast.success(`Board ${label} changed to ${formatInteger(quantity)} sheets`);
        } else {
          toast.error(`Couldn't change board ${label}`, { description: describeExit(exit) });
        }
      }
    }
  };

  const toCancel = () => lines.filter((line) => line.receivedQty === 0);
  const decision = () => {
    if (!allowed || lines.length === 0) return undefined;
    const open = toCancel();
    return open.length > 0 && open.every((line) => choiceOf(line).apply) ? "cancel" : "keep";
  };
  const reportCancelled = () => {
    for (const line of toCancel())
      toast.success(`Board PO ${line.poNo} line ${line.lineNo} cancelled`);
  };

  const element =
    allowed && active ? (
      <BoardLines
        woNo={woNo}
        change={change}
        onLines={setLines}
        choiceOf={choiceOf}
        onChoice={(line, patch) =>
          setChoices((m) => new Map(m).set(line.id, { ...choiceOf(line), ...patch }))
        }
      />
    ) : null;
  return { element, apply, decision, reportCancelled };
}

function BoardLines({
  woNo,
  change,
  onLines,
  choiceOf,
  onChoice,
}: {
  readonly woNo: number;
  readonly change: BoardChange;
  readonly onLines: (lines: ReadonlyArray<PurchaseOrderBookLine>) => void;
  readonly choiceOf: (line: PurchaseOrderBookLine) => Choice;
  readonly onChoice: (line: PurchaseOrderBookLine, patch: Partial<Choice>) => void;
}) {
  const id = useId();
  const result = useAtomValue(jobBoardLinesAtom(woNo));
  const lines = AsyncResult.getOrElse(result, () => NONE);
  useEffect(() => onLines(lines), [lines, onLines]);
  if (lines.length === 0) return null;
  return (
    <fieldset className="bg-muted/40 grid gap-2.5 rounded-lg border px-4 py-3">
      <legend className="sr-only">Board on order</legend>
      <div className="text-sm font-medium">Board on order for job {woNo}</div>
      {lines.map((line) => {
        const choice = choiceOf(line);
        const label = `PO ${line.poNo} line ${line.lineNo}`;
        const what = `${formatInteger(line.quantity)} sheets from ${line.supplierName}`;
        if (change.kind === "cancel" && line.receivedQty > 0) {
          return (
            <p key={line.id} className="text-muted-foreground text-xs">
              {label}: {formatInteger(line.receivedQty)} of {what} already received. Change it on
              the PO.
            </p>
          );
        }
        return (
          <div key={line.id} className="flex flex-wrap items-center gap-2.5">
            <Checkbox
              id={`${id}-${line.id}`}
              checked={choice.apply}
              onCheckedChange={(checked) => onChoice(line, { apply: checked === true })}
            />
            <Label htmlFor={`${id}-${line.id}`} className="font-normal">
              {change.kind === "cancel"
                ? `Also cancel board ${label} (${what})`
                : `Also change board ${label} (${what}) to`}
            </Label>
            {change.kind === "quantity" && (
              <Input
                aria-label={`New sheets for ${label}`}
                inputMode="numeric"
                className="h-8 w-24"
                value={choice.quantity}
                disabled={!choice.apply}
                onChange={(e) => onChoice(line, { quantity: e.target.value })}
              />
            )}
          </div>
        );
      })}
    </fieldset>
  );
}
