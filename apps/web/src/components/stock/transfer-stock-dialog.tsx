import type { StockPartKind } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { useEffect, useMemo } from "react";
import { toast } from "sonner";
import { useListed } from "@/components/customers/code-choices";
import { boxesFor } from "@/components/customers/record-form";
import { DialogFor } from "@/components/dialog-parts";
import { FieldBox } from "@/components/field-box";
import { useAppForm } from "@/components/form";
import { FieldDescription } from "@/components/ui/field";
import { formatNumber } from "@/lib/format";
import { useTakesScans } from "@/lib/scans";
import { useSave } from "@/lib/use-save";
import {
  locationCodesAtom,
  partPalletsAtom,
  partsOfKindAtom,
  stockKey,
  transferStockAtom,
  warehouseCodesAtom,
} from "@/rpc/stock";
import { categoryLabels, placeOptions } from "./model";
import { palletNumber } from "./pallet-columns";
import { PartPicker } from "./part-picker";
import { stockErrors } from "./rpc-errors";
import { StockForm } from "./stock-form";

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

interface TransferValues extends Omit<typeof TransferForm.Type, "quantity"> {
  readonly quantity: number | undefined;
}

const { Amount, Select, Text } = boxesFor<TransferValues>();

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
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={part} onClose={close} className="gap-0 p-0 sm:max-w-[480px]">
      {(chosen) => <TransferFormBody part={chosen} onDone={close} />}
    </DialogFor>
  );
}

function TransferFormBody({
  part,
  onDone,
}: {
  readonly part: TransferSource;
  readonly onDone: () => void;
}) {
  const transfer = useSave(transferStockAtom, [stockKey], stockErrors);
  const pallets = useListed(partPalletsAtom(part.id));
  const freePallets = pallets.filter((p) => p.worksOrderNo === null && p.quantity > 0);
  const allParts = useListed(partsOfKindAtom(part.kind));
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
  const locations = useListed(locationCodesAtom);
  const warehouses = useListed(warehouseCodesAtom);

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
      const quantity = value.quantity ?? 0;
      const target = targets.find((t) => t.id === value.toPartId);
      const reference = value.reference.trim();
      const saved = await transfer.run({
        palletId: Number(value.palletId),
        quantity,
        toPartId: value.toPartId,
        ...(reference && { reference }),
        ...(value.locationCode && { locationCode: value.locationCode }),
        ...(value.warehouseCode && { warehouseCode: value.warehouseCode }),
      });
      if (!saved) return;
      toast.success(
        `Transferred ${formatNumber(quantity)} from ${part.partNo} to ${target?.partNo ?? "the new part"}`,
        { description: `New pallet #${saved.value.to.id} holds ${formatNumber(quantity)}.` },
      );
      onDone();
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
    <form.AppForm>
      <StockForm
        title="Transfer stock"
        hint={
          <>
            Moves free stock of <span className="font-mono">{part.partNo}</span> onto a new pallet
            of another part of its kind: {kindScopes[part.kind]}. Stock allocated to a job stays
            put.
          </>
        }
        error={transfer.error}
        onSave={() => form.handleSubmit()}
        onCancel={onDone}
        buttons={<form.SubmitButton>Transfer</form.SubmitButton>}
      >
        <Select
          name="palletId"
          label="From pallet"
          placeholder={freePallets.length === 0 ? "No free pallets" : "Choose a pallet"}
          options={freePallets.map((p) => ({
            value: String(p.id),
            label: `#${p.id} · ${formatNumber(p.quantity)} · ${p.locationCode}`,
          }))}
          description={
            freePallets.length > 0
              ? undefined
              : pallets.length > 0
                ? "Every pallet of this part is allocated to a job."
                : "This part has no stock to transfer."
          }
        />

        <form.Subscribe selector={(s) => s.values.palletId}>
          {(palletId) => {
            const pallet = freePallets.find((p) => String(p.id) === palletId);
            return (
              <Amount
                name="quantity"
                label="Quantity"
                min={0}
                step="any"
                placeholder="0"
                description={
                  pallet ? `Up to ${formatNumber(pallet.quantity)} on this pallet.` : undefined
                }
              />
            );
          }}
        </form.Subscribe>

        <form.Field name="toPartId">
          {(field) => (
            <FieldBox id="transfer-to-part" label="To part">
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
            </FieldBox>
          )}
        </form.Field>

        <Text
          name="reference"
          label="Pallet reference"
          placeholder={`FROM ${part.partNo}`}
          description="Printed on the new pallet. Leave blank to show where it came from."
        />

        {(locations.length > 1 || warehouses.length > 0) && (
          <div className="grid gap-5 sm:grid-cols-2">
            {locations.length > 1 ? (
              <Select
                name="locationCode"
                label="To location"
                none="Same as the pallet"
                options={placeOptions(locations)}
              />
            ) : (
              <div />
            )}
            {warehouses.length > 0 && (
              <Select
                name="warehouseCode"
                label="To warehouse"
                none="Same as the pallet"
                options={placeOptions(warehouses)}
              />
            )}
          </div>
        )}
      </StockForm>
    </form.AppForm>
  );
}
