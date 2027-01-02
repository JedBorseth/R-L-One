import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { isSharedStock, type StockPartDetail, surprising } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { useDefaultLocation } from "@/components/app/use-my-defaults";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { Refusal } from "@/components/refusal";
import { useSure } from "@/components/sure";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { formatNumber, stockReference, text, todayIso } from "@/lib/format";
import { palletTypesAtom } from "@/rpc/specs";
import { adjustPalletStockAtom, locationCodesAtom, reasonCodesAtom, stockKey } from "@/rpc/stock";
import { NO_PALLET_TYPE, newPalletCostPlaceholder, palletTypeOptions } from "./model";
import { mutationErrorMessage } from "./rpc-errors";
import { movedOnPayload, STOCK_DATE_HINT, stockDateProblem } from "./stock-date";

/** A number typed in a field, or `undefined` when it is blank or not a number. */
const numberOf = (value: string) => {
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
};

/**
 * Adjust Pallet Stock (`PCKt010`): a new quantity for each of the part's pallets (0 empties
 * one) and new pallets to add (number of pallets × quantity, with location, pallet type,
 * reference, job and cost), saved with one reason, all or nothing.
 */
export function AdjustPalletsDialog({
  part,
  onOpenChange,
}: {
  /** The part to adjust; `null` closes the dialog. */
  readonly part: StockPartDetail | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={part !== null} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[720px]">
        {part && <AdjustPalletsBody part={part} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AdjustPalletsBody({
  part,
  onDone,
}: {
  readonly part: StockPartDetail;
  readonly onDone: () => void;
}) {
  const showCosts = useAccess().can("costs.view");
  const adjust = useAtomSet(adjustPalletStockAtom, { mode: "promiseExit" });
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  const reasons = AsyncResult.getOrElse(useAtomValue(reasonCodesAtom), () => []);
  const palletTypes = AsyncResult.getOrElse(useAtomValue(palletTypesAtom), () => []);
  // The pallets' types are listed once any pallet has one or there are types to give.
  const showTypes = palletTypes.length > 0 || part.pallets.some((p) => p.palletTypeCode !== null);
  const shared = isSharedStock(part.kind);

  /**
   * The quantities typed, each with what the pallet held at the time. The others follow the
   * pallet, so stock somebody else moves while this is open is not put back.
   */
  const [quantities, setQuantities] = useState<
    Record<number, { readonly text: string; readonly was: number }>
  >({});
  const [addCount, setAddCount] = useState("");
  const [addQty, setAddQty] = useState("");
  // New pallets start at the user's default location, else the default cost centre's.
  const defaultLocation = useDefaultLocation();
  const [chosenLocation, setAddLocation] = useState<string | null>(null);
  const addLocation = chosenLocation ?? defaultLocation ?? "";
  const [addReference, setAddReference] = useState("");
  const [addPalletType, setAddPalletType] = useState(NO_PALLET_TYPE);
  const [addJob, setAddJob] = useState("");
  const [addCost, setAddCost] = useState("");
  const [movedOn, setMovedOn] = useState<string>(todayIso);
  const [reasonCode, setReasonCode] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const sure = useSure();

  const save = async () => {
    setError(null);
    const gone = Object.keys(quantities).find((id) => !part.pallets.some((p) => p.id === +id));
    if (gone !== undefined) {
      setError(
        `Pallet #${gone} has been emptied by somebody else. Check the stock and start again.`,
      );
      return;
    }
    const changes = [];
    for (const pallet of part.pallets) {
      const typed = quantities[pallet.id];
      if (typed === undefined) continue;
      const quantity = numberOf(typed.text);
      if (quantity === undefined || quantity < 0) {
        setError(`Enter a quantity of 0 or more for pallet #${pallet.id}.`);
        return;
      }
      if (quantity !== typed.was) {
        changes.push({ palletId: pallet.id, quantity, was: typed.was });
      }
    }
    const count = numberOf(addCount);
    const each = numberOf(addQty);
    const adding = count !== undefined || each !== undefined;
    if (adding && (!count || !Number.isInteger(count) || count < 1 || count > 100)) {
      setError("Enter how many pallets to add, from 1 to 100.");
      return;
    }
    if (adding && (each === undefined || each <= 0)) {
      setError("Enter the quantity on each new pallet.");
      return;
    }
    const job = addJob.trim();
    if (job !== "" && !/^\d+$/.test(job)) {
      setError("Enter a job number to allocate the new pallets to.");
      return;
    }
    const cost = numberOf(addCost);
    if (addCost.trim() !== "" && (cost === undefined || cost < 0)) {
      setError("Enter a cost of 0 or more.");
      return;
    }
    if (changes.length === 0 && !adding) {
      setError("Change a pallet's quantity or add pallets first.");
      return;
    }
    const dateProblem = stockDateProblem(movedOn);
    if (dateProblem) {
      setError(dateProblem);
      return;
    }
    if (reasonText.trim() === "") {
      setError("Say why the stock is changing.");
      return;
    }
    if (shared && !confirmed) {
      setError("Tick the box to confirm adjusting shared stock.");
      return;
    }
    const after =
      part.physical +
      changes.reduce((sum, c) => sum + c.quantity - c.was, 0) +
      (count ?? 0) * (each ?? 0);
    if (!sure.ask(surprising(after, part.physical, (n) => `the ${n} in stock`))) return;
    const reference = addReference.trim();
    setSaving(true);
    const exit = await adjust({
      payload: {
        partId: part.id,
        pallets: changes,
        reasonText: reasonText.trim(),
        ...movedOnPayload(movedOn),
        ...(reasonCode ? { reasonCode } : {}),
        ...(shared ? { confirmSharedStock: true } : {}),
        ...(adding && count && each
          ? {
              add: {
                pallets: count,
                quantity: each,
                ...(addLocation ? { locationCode: addLocation } : {}),
                ...(palletTypes.length > 0 && addPalletType !== NO_PALLET_TYPE
                  ? { palletTypeCode: addPalletType }
                  : {}),
                ...(reference ? { reference } : {}),
                ...(job ? { worksOrderNo: Number(job) } : {}),
                ...(cost !== undefined ? { unitCost: cost } : {}),
              },
            }
          : {}),
      },
      reactivityKeys: [stockKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Adjusted ${part.partNo}`, {
        description: `Physical stock is now ${formatNumber(exit.value.physical)}.`,
      });
      onDone();
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Adjust pallet stock</DialogTitle>
        <DialogDescription>
          Set each pallet of <span className="font-mono">{part.partNo}</span> to what is on it (0
          empties it), and add new pallets. Every change goes into the stock audit with one reason,
          all together or not at all.
        </DialogDescription>
      </DialogHeader>

      <div className="relative grid max-h-[70vh] gap-5 overflow-y-auto px-6 py-5">
        {part.pallets.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pallet</TableHead>
                <TableHead>Location</TableHead>
                {showTypes && <TableHead>Type</TableHead>}
                <TableHead>Reference</TableHead>
                <TableHead>Job</TableHead>
                <TableHead className="text-right">Now</TableHead>
                <TableHead className="w-32 text-right">New quantity</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {part.pallets.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-mono">{p.id}</TableCell>
                  <TableCell>{p.locationCode}</TableCell>
                  {showTypes && <TableCell>{text(p.palletTypeCode)}</TableCell>}
                  <TableCell>{text(stockReference(p.reference))}</TableCell>
                  <TableCell>{p.worksOrderNo ?? "Free"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatNumber(p.quantity)}
                  </TableCell>
                  <TableCell>
                    <Input
                      aria-label={`New quantity for pallet ${p.id}`}
                      inputMode="decimal"
                      className="text-right"
                      value={quantities[p.id]?.text ?? String(p.quantity)}
                      onChange={(e) =>
                        setQuantities((q) => ({
                          ...q,
                          [p.id]: { text: e.target.value, was: p.quantity },
                        }))
                      }
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-muted-foreground text-sm">No stock on pallets: add some below.</p>
        )}

        <fieldset className="grid gap-4 rounded-lg border p-4">
          <legend className="px-1 text-sm font-medium">Add pallets</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="add-count">Pallets</FieldLabel>
              <Input
                id="add-count"
                inputMode="numeric"
                placeholder="0"
                value={addCount}
                onChange={(e) => setAddCount(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="add-qty">Quantity on each</FieldLabel>
              <Input
                id="add-qty"
                inputMode="decimal"
                placeholder="0"
                value={addQty}
                onChange={(e) => setAddQty(e.target.value)}
              />
            </Field>
            {locations.length > 1 ? (
              <Field>
                <FieldLabel htmlFor="add-location">Location</FieldLabel>
                <Select none="Main warehouse" value={addLocation} onValueChange={setAddLocation}>
                  <SelectTrigger id="add-location" className="w-full">
                    <SelectValue placeholder="Main warehouse" />
                  </SelectTrigger>
                  <SelectContent>
                    {locations.map((l) => (
                      <SelectItem key={l.code} value={l.code}>
                        {l.description || l.code}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : (
              <div />
            )}
            <Field>
              <FieldLabel htmlFor="add-reference">Reference</FieldLabel>
              <Input
                id="add-reference"
                placeholder="Adjustment"
                value={addReference}
                onChange={(e) => setAddReference(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="add-job">Allocate to job</FieldLabel>
              <Input
                reads="text"
                id="add-job"
                inputMode="numeric"
                placeholder="Free stock"
                value={addJob}
                onChange={(e) => setAddJob(e.target.value)}
              />
            </Field>
            {palletTypes.length > 0 && (
              <Field>
                <FieldLabel htmlFor="add-pallet-type">Pallet type</FieldLabel>
                <Select value={addPalletType} onValueChange={setAddPalletType}>
                  <SelectTrigger id="add-pallet-type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {palletTypeOptions(palletTypes).map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            {showCosts && (
              <Field>
                <FieldLabel htmlFor="add-cost">Cost per unit</FieldLabel>
                <Input
                  id="add-cost"
                  inputMode="decimal"
                  placeholder={newPalletCostPlaceholder(part)}
                  value={addCost}
                  onChange={(e) => setAddCost(e.target.value)}
                />
              </Field>
            )}
          </div>
        </fieldset>

        <Field>
          <FieldLabel htmlFor="pallets-date">Date</FieldLabel>
          <Input
            id="pallets-date"
            type="date"
            className="w-40"
            max={todayIso()}
            value={movedOn}
            onChange={(e) => setMovedOn(e.target.value)}
          />
          <ClosedDateNote date={movedOn} />
          <FieldDescription>{STOCK_DATE_HINT}</FieldDescription>
        </Field>

        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          {reasons.length > 0 ? (
            <Field>
              <FieldLabel htmlFor="pallets-reason-code">Reason code</FieldLabel>
              <Select none="None" value={reasonCode} onValueChange={setReasonCode}>
                <SelectTrigger id="pallets-reason-code" className="w-full">
                  <SelectValue placeholder="None" />
                </SelectTrigger>
                <SelectContent>
                  {reasons.map((r) => (
                    <SelectItem key={r.code} value={r.code}>
                      {r.description ? `${r.code} · ${r.description}` : r.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          <Field className={reasons.length > 0 ? undefined : "sm:col-span-2"}>
            <FieldLabel htmlFor="pallets-reason">Reason</FieldLabel>
            <Textarea
              id="pallets-reason"
              rows={2}
              placeholder="e.g. Recounted the bay"
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
            />
          </Field>
        </div>

        {shared && (
          <Field orientation="horizontal">
            <Checkbox
              id="pallets-confirm-shared"
              checked={confirmed}
              onCheckedChange={(checked) => setConfirmed(checked === true)}
            />
            <FieldContent>
              <FieldLabel htmlFor="pallets-confirm-shared" className="font-normal">
                Confirm shared stock adjustment
              </FieldLabel>
              <FieldDescription>
                Board and bought-in parts are shared stock: any job may be counting on it.
              </FieldDescription>
            </FieldContent>
          </Field>
        )}

        <Refusal message={error} />

        {sure.notice}
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Save adjustment
        </Button>
      </DialogFooter>
    </form>
  );
}
