import { useAtomSet } from "@effect/atom-react";
import type { PurchaseOrderBookLine } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { toast } from "sonner";
import { moneyIn } from "@/components/money-in";
import { PriceInput } from "@/components/price-input";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Checkbox } from "@/components/ui/checkbox";
import { useCadRates } from "@/lib/cad-rates";
import { dateTime } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import {
  purchasingKey,
  setPurchaseOrderLineAcknowledgedAtom,
  setPurchaseOrderLineExpectedValueAtom,
} from "@/rpc/purchasing";

/**
 * The PO order book's entries on a line (OrderlineBOX PCKt008): the supplier's
 * acknowledgement, ticked on the row, and the value the buyer expects to be invoiced.
 */

const lineName = (line: PurchaseOrderBookLine) => `${line.poNo}/${line.lineNo}`;

/** Who recorded the acknowledgement and when, for the tick's tooltip. */
export const acknowledgedText = (line: PurchaseOrderBookLine) =>
  line.acknowledgedAt
    ? `Acknowledged ${dateTime(line.acknowledgedAt)}${line.acknowledgedBy ? ` by ${line.acknowledgedBy}` : ""}`
    : "Not acknowledged";

/** A tick for the supplier's acknowledgement; read-only without `canEdit`. */
export function AcknowledgedToggle({
  line,
  canEdit,
}: {
  readonly line: PurchaseOrderBookLine;
  readonly canEdit: boolean;
}) {
  const set = useAtomSet(setPurchaseOrderLineAcknowledgedAtom, { mode: "promiseExit" });
  const [saving, setSaving] = useState(false);
  const acknowledged = line.acknowledgedAt !== null;

  const toggle = async (next: boolean) => {
    setSaving(true);
    const exit = await set({
      payload: { id: line.id, acknowledged: next },
      reactivityKeys: [purchasingKey],
    });
    setSaving(false);
    if (Exit.isFailure(exit)) {
      toast.error(`Could not change the acknowledgement of ${lineName(line)}`, {
        description: mutationErrorMessage(exit.cause),
      });
    }
  };

  return (
    <Checkbox
      aria-label={`Acknowledged ${lineName(line)}`}
      title={acknowledgedText(line)}
      checked={acknowledged}
      disabled={!canEdit || saving}
      onCheckedChange={(next) => void toggle(next === true)}
    />
  );
}

/**
 * The expected value as an input that saves when it loses focus or on Enter; blank clears
 * it, and the line's own value shows as the placeholder. Read-only without `canEdit`.
 */
export function ExpectedValueInput({
  line,
  canEdit,
}: {
  readonly line: PurchaseOrderBookLine;
  readonly canEdit: boolean;
}) {
  const set = useAtomSet(setPurchaseOrderLineExpectedValueAtom, { mode: "promiseExit" });
  const stored = line.expectedValue === null ? "" : String(line.expectedValue);
  const [draft, setDraft] = useState(stored);
  const currency = useCadRates().buying(line);
  const [last, setLast] = useState(stored);
  const [typing, setTyping] = useState(false);
  // A colleague's figure shows at once, but never over one being typed here.
  if (stored !== last) {
    setLast(stored);
    if (!typing) setDraft(stored);
  }

  if (!canEdit)
    return <>{line.expectedValue === null ? "—" : moneyIn(line.expectedValue, currency)}</>;

  const save = async () => {
    setTyping(false);
    const trimmed = draft.trim();
    if (trimmed === stored) return;
    const value = trimmed === "" ? null : Number(trimmed);
    if (value !== null && !(Number.isFinite(value) && value >= 0)) {
      toast.error(`The expected value of ${lineName(line)} must be a positive amount`);
      setDraft(stored);
      return;
    }
    const exit = await set({
      payload: {
        id: line.id,
        expectedValue: value === null ? null : Math.round(value * 100) / 100,
      },
      reactivityKeys: [purchasingKey],
    });
    if (Exit.isFailure(exit)) {
      toast.error(`Could not save the expected value of ${lineName(line)}`, {
        description: mutationErrorMessage(exit.cause),
      });
      setDraft(stored);
    }
  };

  return (
    <PriceInput
      twin={cadTwin(currency)}
      decimals={2}
      aria-label={`Expected value ${lineName(line)}`}
      inputMode="decimal"
      className="h-8 w-28 text-right tabular-nums compact:w-20 compact:px-2"
      value={draft}
      placeholder={line.value === null ? "" : line.value.toFixed(2)}
      onChange={(event) => {
        setTyping(true);
        setDraft(event.target.value);
      }}
      onBlur={() => void save()}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setDraft(stored);
      }}
    />
  );
}
