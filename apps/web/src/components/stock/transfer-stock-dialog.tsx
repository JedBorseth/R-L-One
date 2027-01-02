import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { StockPartKind } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { formatNumber } from "@/lib/format";
import { useTakesScans } from "@/lib/scans";
import {
  locationCodesAtom,
  partPalletsAtom,
  partsOfKindAtom,
  stockKey,
  transferStockAtom,
  warehouseCodesAtom,
} from "@/rpc/stock";
import { categoryLabels } from "./model";
import { palletNumber } from "./move-pallet-dialog";
import { PartPicker } from "./part-picker";
import { mutationErrorMessage } from "./rpc-errors";

/** The part stock is moved off. */
export interface TransferSource {
  readonly id: number;
  readonly partNo: string;
  readonly kind: StockPartKind;
}

/** What a part's stock may be transferred to: any part of the same kind. */
const kindScopes: Record<StockPartKind, string> = {
  board: "stock sheets, custom sheets or trim",
  roll: "rolls",
  finished: "finished goods",
  other: "other items",
};

const TransferForm = Schema.Struct({
  palletId: Schema.String.check(Schema.isMinLength(1, { message: "Choose a pallet" })),
  quantity: Schema.Number.annotate({ message: "Enter a quantity" }).check(
    Schema.isGreaterThan(0, { message: "Enter a quantity above 0" }),
  ),
  toPartId: Schema.Number.annotate({ message: "Choose a part" }).check(
    Schema.isGreaterThan(0, { message: "Choose the part to move the stock to" }),
  ),
  reference: Schema.String,
  locationCode: Schema.String,
  warehouseCode: Schema.String,
});

interface TransferValues {
  palletId: string;
  quantity: number | undefined;
  toPartId: number;
  reference: string;
  locationCode: string;
  warehouseCode: string;
}

/**
 * Moves free stock off one of a part's pallets onto a new pallet of another part of the same
 * kind (a new spec version, or the same box under another customer's part number).
 */
export function TransferStockDialog({
  part,
  onOpenChange,
}: {
  /** The part to transfer from; `null` closes the dialog. */
  readonly part: TransferSource | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={part !== null} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[480px]">
        {part && <TransferFormBody part={part} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TransferFormBody({
  part,
  onDone,
}: {
  readonly part: TransferSource;
  readonly onDone: () => void;
}) {
  const transfer = useAtomSet(transferStockAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const pallets = AsyncResult.getOrElse(useAtomValue(partPalletsAtom(part.id)), () => []);
  const freePallets = pallets.filter((p) => p.worksOrderNo === null && p.quantity > 0);
  const allParts = AsyncResult.getOrElse(useAtomValue(partsOfKindAtom(part.kind)), () => []);
  // Board may go to stock sheets, custom sheets or trim: each target says which it is.
  const targets = useMemo(
    () =>
      allParts
        .filter((p) => p.id !== part.id)
        .map((p) => ({
          id: p.id,
          partNo: p.partNo,
          description: p.description,
          ...(part.kind === "board"
            ? { note: categoryLabels[p.category] }
            : { physical: p.physical }),
        })),
    [allParts, part.id, part.kind],
  );
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  const warehouses = AsyncResult.getOrElse(useAtomValue(warehouseCodesAtom), () => []);

  const defaultValues: TransferValues = {
    palletId: "",
    quantity: undefined,
    toPartId: 0,
    reference: "",
    locationCode: "",
    warehouseCode: "",
  };

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(TransferForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const quantity = value.quantity ?? 0;
      const target = targets.find((t) => t.id === value.toPartId);
      const reference = value.reference.trim();
      const exit = await transfer({
        payload: {
          palletId: Number(value.palletId),
          quantity,
          toPartId: value.toPartId,
          ...(reference ? { reference } : {}),
          ...(value.locationCode ? { locationCode: value.locationCode } : {}),
          ...(value.warehouseCode ? { warehouseCode: value.warehouseCode } : {}),
        },
        reactivityKeys: [stockKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          `Transferred ${formatNumber(quantity)} from ${part.partNo} to ${target?.partNo ?? "the new part"}`,
          { description: `New pallet #${exit.value.to.id} holds ${formatNumber(quantity)}.` },
        );
        onDone();
      } else {
        setServerError(mutationErrorMessage(exit.cause));
      }
    },
  });

  // A location's label scanned is where it goes, and a load tag the pallet it comes off.
  useTakesScans((scanned) => {
    const to = locations.find((l) => l.code.toUpperCase() === scanned.toUpperCase());
    if (to !== undefined && locations.length > 1) {
      return () => {
        form.setFieldValue("locationCode", to.code);
        return `Going to ${to.code}`;
      };
    }
    const from = freePallets.find((p) => p.id === palletNumber(scanned));
    if (from === undefined) return null;
    return () => {
      form.setFieldValue("palletId", String(from.id));
      return `From pallet #${from.id}`;
    };
  });

  // Preselect the only free pallet, the usual case.
  const onlyPallet = freePallets.length === 1 ? freePallets[0] : undefined;
  useEffect(() => {
    if (onlyPallet && form.getFieldValue("palletId") === "") {
      form.setFieldValue("palletId", String(onlyPallet.id));
    }
  }, [onlyPallet, form]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Transfer stock</DialogTitle>
        <DialogDescription>
          Moves free stock of <span className="font-mono">{part.partNo}</span> onto a new pallet of
          another part of its kind: {kindScopes[part.kind]}. Stock allocated to a job stays put.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-5 px-6 py-5">
        <form.AppField name="palletId">
          {(f) => (
            <f.SelectField
              label="From pallet"
              placeholder={freePallets.length === 0 ? "No free pallets" : "Choose a pallet"}
              options={freePallets.map((p) => ({
                value: String(p.id),
                label: `#${p.id} · ${formatNumber(p.quantity)} · ${p.locationCode}`,
              }))}
              description={
                freePallets.length === 0 && pallets.length > 0
                  ? "Every pallet of this part is allocated to a job."
                  : freePallets.length === 0
                    ? "This part has no stock to transfer."
                    : undefined
              }
            />
          )}
        </form.AppField>

        <form.Subscribe selector={(s) => s.values.palletId}>
          {(palletId) => {
            const pallet = freePallets.find((p) => String(p.id) === palletId);
            return (
              <form.AppField name="quantity">
                {(f) => (
                  <f.NumberField
                    label="Quantity"
                    min={0}
                    step="any"
                    placeholder="0"
                    description={
                      pallet ? `Up to ${formatNumber(pallet.quantity)} on this pallet.` : undefined
                    }
                  />
                )}
              </form.AppField>
            );
          }}
        </form.Subscribe>

        <form.Field name="toPartId">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="transfer-to-part">To part</FieldLabel>
              <PartPicker
                id="transfer-to-part"
                parts={targets}
                value={field.state.value}
                onChange={(id) => field.handleChange(id)}
              />
              {targets.length === 0 && (
                <FieldDescription>
                  There is no other part of its kind ({kindScopes[part.kind]}) to move it to.
                </FieldDescription>
              )}
            </Field>
          )}
        </form.Field>

        <form.AppField name="reference">
          {(f) => (
            <f.TextField
              label="Pallet reference"
              placeholder={`FROM ${part.partNo}`}
              description="Printed on the new pallet. Leave blank to show where it came from."
            />
          )}
        </form.AppField>

        {(locations.length > 1 || warehouses.length > 0) && (
          <div className="grid gap-5 sm:grid-cols-2">
            {locations.length > 1 ? (
              <form.AppField name="locationCode">
                {(f) => (
                  <f.SelectField
                    label="To location"
                    placeholder="Same as the pallet"
                    options={locations.map((l) => ({
                      value: l.code,
                      label: l.description || l.code,
                    }))}
                  />
                )}
              </form.AppField>
            ) : (
              <div />
            )}
            {warehouses.length > 0 && (
              <form.AppField name="warehouseCode">
                {(f) => (
                  <f.SelectField
                    label="To warehouse"
                    placeholder="Same as the pallet"
                    options={warehouses.map((w) => ({
                      value: w.code,
                      label: w.description || w.code,
                    }))}
                  />
                )}
              </form.AppField>
            )}
          </div>
        )}

        <Refusal message={serverError} />
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Transfer</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
