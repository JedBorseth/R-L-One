import { useAtomSet } from "@effect/atom-react";
import { type DespatchDetail, type IsoDate, MAX_SHIPMENT_MEASURE } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { afterPress } from "@/lib/after-press";
import { formatDate, formatNumber } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { correctDespatchAtom, despatchKey } from "@/rpc/despatch";

const Measure = Schema.UndefinedOr(
  Schema.Number.check(
    Schema.isGreaterThanOrEqualTo(0, { message: "0 or more" }),
    Schema.isLessThanOrEqualTo(MAX_SHIPMENT_MEASURE, {
      message: `At most ${formatNumber(MAX_SHIPMENT_MEASURE)}`,
    }),
  ),
);
const Pallets = Schema.UndefinedOr(
  Schema.Number.check(
    Schema.isInt({ message: "A whole number" }),
    Schema.isGreaterThanOrEqualTo(0, { message: "0 or more" }),
  ),
);
const CorrectForm = Schema.Struct({
  despatchDate: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Pick the ship date" }),
  ),
  palletCount: Pallets,
  linePallets: Schema.mutable(Schema.Array(Pallets)),
  grossWeight: Measure,
  netWeight: Measure,
  volume: Measure,
  narrative: Schema.String,
  driverNote: Schema.String.check(Schema.isMaxLength(500)),
  updateInvoice: Schema.Boolean,
});

/**
 * "Correct BOL": its ship date, pallets, weights, volume and notes, put right without
 * cancelling it (docs/transport.md, "Correcting a BOL"). What shipped and to whom is not here.
 */
export function CorrectDespatchDialog({
  despatch,
  open,
  onOpenChange,
}: {
  readonly despatch: DespatchDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Correct BOL {despatch.despatchNo}</DialogTitle>
          <DialogDescription>
            Fix what was typed wrong. To change what shipped or where it went, cancel the BOL.
          </DialogDescription>
        </DialogHeader>
        {open && <CorrectFields despatch={despatch} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

const valuesOf = (d: DespatchDetail) => ({
  despatchDate: d.despatchDate as string,
  palletCount: d.palletCount ?? undefined,
  linePallets: d.lines.map((l) => l.palletCount ?? undefined),
  grossWeight: d.grossWeight ?? undefined,
  netWeight: d.netWeight ?? undefined,
  volume: d.volume ?? undefined,
  narrative: d.narrative,
  driverNote: d.driverNote,
  updateInvoice: true,
});

const countText = (value: number | undefined) => (value === undefined ? "" : formatNumber(value));

function CorrectFields({
  despatch: d,
  onDone,
}: {
  readonly despatch: DespatchDetail;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(correctDespatchAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const pending = d.invoiceStatus === "pending";
  // Issued or posted: the customer has it, so its date and its amounts stand.
  const billed = d.invoiceStatus !== null && d.invoiceStatus !== "pending";
  const several = d.lines.length > 1;
  // What on the pending invoice follows the pallets and weights.
  const follows = [
    ...(d.palletsBilled === null ? [] : ["pallets"]),
    ...(d.freight === null || d.freight.method === "manual" ? [] : ["freight"]),
  ];
  const form = useAppForm({
    defaultValues: valuesOf(d),
    validators: { onChange: Schema.toStandardSchemaV1(CorrectForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const exit = await save({
        payload: {
          despatchNo: d.despatchNo,
          // Only what changed, so a colleague's correction made meanwhile stays.
          ...edit.changes((v) => ({
            despatchDate: v.despatchDate as IsoDate,
            palletCount: v.palletCount ?? null,
            grossWeight: v.grossWeight ?? null,
            netWeight: v.netWeight ?? null,
            volume: v.volume ?? null,
            linePallets: d.lines.map((l, i) => ({
              despatchLineId: l.id,
              palletCount: v.linePallets[i] ?? null,
            })),
            narrative: v.narrative.trim(),
            driverNote: v.driverNote.trim(),
          })),
          ...(pending && follows.length > 0 && value.updateInvoice ? { updateInvoice: true } : {}),
        },
        reactivityKeys: [despatchKey, "invoices"],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`BOL ${d.despatchNo} corrected`);
        onDone();
      } else {
        edit.refused();
        setError(mutationErrorMessage(exit.cause));
      }
    },
  });
  const edit = useSharedEdit({
    record: d,
    valuesOf,
    values: useStore(form.store, (s) => s.values),
    onValues: (theirs) => {
      for (const [name, value] of Object.entries(theirs)) {
        form.setFieldValue(name as keyof typeof theirs, value as never);
      }
    },
    fields: {
      despatchDate: { name: "Ship date", show: formatDate },
      palletCount: { name: "Pallets", show: countText },
      linePallets: { name: "Pallets on each line" },
      grossWeight: { name: "Gross weight", show: countText },
      netWeight: { name: "Net weight", show: countText },
      volume: { name: "Volume", show: countText },
      narrative: { name: "Notes on the BOL", show: (text) => text },
      driverNote: { name: "Driver only", show: (text) => text },
      updateInvoice: { name: "Update the invoice" },
    },
  });
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <form.AppField name="despatchDate">
          {(f) => (
            <div className="grid content-start gap-1.5">
              <f.TextField
                label="Ship date"
                type="date"
                disabled={billed}
                description={
                  billed
                    ? `Invoice ${d.invoiceNo} is issued with this date, so it can't change.`
                    : pending
                      ? `Invoice ${d.invoiceNo} takes the same date.`
                      : undefined
                }
              />
              <form.Subscribe selector={(s) => s.values.despatchDate}>
                {(day) => (day === d.despatchDate ? null : <ClosedDateNote date={day} />)}
              </form.Subscribe>
            </div>
          )}
        </form.AppField>
        <form.AppField name="palletCount">
          {(f) => <f.NumberField label="Pallets" min={0} step={1} />}
        </form.AppField>
      </div>
      {several && (
        <fieldset className="grid gap-2 rounded-lg border px-3.5 py-3">
          <legend className="text-muted-foreground px-1 text-xs">Pallets on each line</legend>
          {d.lines.map((l, i) => (
            <form.Field key={l.id} name={`linePallets[${i}]`}>
              {(field) => (
                <div className="flex items-center justify-between gap-3 text-sm">
                  <Label htmlFor={`correct-pallets-${l.id}`} className="min-w-0 font-normal">
                    <span className="font-mono text-xs">{orderNumber(l)}</span>
                    <span className="truncate">{l.description || l.partNo}</span>
                  </Label>
                  <Input
                    id={`correct-pallets-${l.id}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    className="h-8 w-20 text-right tabular"
                    value={field.state.value ?? ""}
                    onBlur={() => afterPress(field.handleBlur)}
                    onChange={(e) =>
                      field.handleChange(e.target.value === "" ? undefined : e.target.valueAsNumber)
                    }
                  />
                </div>
              )}
            </form.Field>
          ))}
        </fieldset>
      )}
      <div className="grid gap-5 sm:grid-cols-3">
        <form.AppField name="grossWeight">
          {(f) => <f.NumberField label="Gross weight (lb)" min={0} />}
        </form.AppField>
        <form.AppField name="netWeight">
          {(f) => <f.NumberField label="Net weight (lb)" min={0} />}
        </form.AppField>
        <form.AppField name="volume">
          {(f) => <f.NumberField label="Volume (ft³)" min={0} />}
        </form.AppField>
      </div>
      <form.AppField name="narrative">
        {(f) => <f.TextareaField label="Notes on the BOL" rows={2} />}
      </form.AppField>
      <form.AppField name="driverNote">
        {(f) => (
          <f.TextareaField
            label="Driver only"
            rows={2}
            description="On the trip sheet and the driver's phone. Never on the BOL or the invoice."
          />
        )}
      </form.AppField>
      {pending && follows.length > 0 && (
        <form.Field name="updateInvoice">
          {(field) => (
            <div className="flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-sm">
              <Checkbox
                id="correct-update-invoice"
                className="mt-0.5"
                checked={field.state.value}
                onCheckedChange={(v) => field.handleChange(v === true)}
              />
              <Label htmlFor="correct-update-invoice" className="grid gap-0.5 font-normal">
                <span>
                  Update the {follows.join(" and ")} on pending invoice {d.invoiceNo}
                </span>
                {d.palletsBilled !== null && (
                  <span className="text-muted-foreground text-xs">
                    It bills {formatNumber(d.palletsBilled)}{" "}
                    {d.palletsBilled === 1 ? "pallet" : "pallets"} now.
                  </span>
                )}
              </Label>
            </div>
          )}
        </form.Field>
      )}
      {billed && d.palletsBilled !== null && (
        <p className="bg-warning-soft text-warning-ink rounded-lg px-3.5 py-2.5 text-sm">
          Invoice {d.invoiceNo} is issued and bills {formatNumber(d.palletsBilled)}{" "}
          {d.palletsBilled === 1 ? "pallet" : "pallets"}. A new count here doesn't change it: credit
          the difference, or bill it on a manual invoice.
        </p>
      )}
      {edit.notice}
      <Refusal message={error} plain />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
