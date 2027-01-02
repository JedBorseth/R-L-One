import type { CarrierDetails } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { Labelled } from "@/components/field-box";
import { useFieldContext } from "@/components/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { numberTyped } from "@/lib/number-typed";

/**
 * What a carrier's BOL asks for beside the delivery terms (docs/transport.md, "Carrier BOLs"):
 * its PRO number, who it bills, the freight class and the declared value. All optional.
 */
export interface CarrierDraft {
  readonly proNumber: string;
  readonly freightBillTo: string;
  readonly freightClass: string;
  readonly declaredValue: number | undefined;
}

export const CarrierDraftSchema = Schema.Struct({
  proNumber: Schema.String,
  freightBillTo: Schema.String,
  freightClass: Schema.String,
  declaredValue: Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isGreaterThanOrEqualTo(0, { message: "0 or more" }),
      Schema.isLessThanOrEqualTo(9_999_999, { message: "At most 9,999,999" }),
    ),
  ),
});

export const NO_CARRIER_DETAILS: CarrierDraft = {
  proNumber: "",
  freightBillTo: "",
  freightClass: "",
  declaredValue: undefined,
};

export const carrierDraftOf = (d: CarrierDetails): CarrierDraft => ({
  proNumber: d.proNumber,
  freightBillTo: d.freightBillTo,
  freightClass: d.freightClass,
  declaredValue: d.declaredValue ?? undefined,
});

export const carrierDetailsOf = (d: CarrierDraft) => ({
  proNumber: d.proNumber.trim(),
  freightBillTo: d.freightBillTo.trim(),
  freightClass: d.freightClass.trim(),
  declaredValue: d.declaredValue ?? null,
});

/**
 * Only what was changed: staff without `contacts.view` see "Bill freight to" with its phone
 * numbers and emails hidden, which must not be saved back over them.
 */
export const carrierChanges = (draft: CarrierDraft, saved: CarrierDetails) => {
  const next = carrierDetailsOf(draft);
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => value !== saved[key as keyof typeof next]),
  ) as Partial<typeof next>;
};

/** What was typed of a new BOL's carrier details; the server fills in the usual ones for the rest. */
export const typedCarrierDetails = (typed: Partial<CarrierDraft>) => {
  const all = carrierDetailsOf({ ...NO_CARRIER_DETAILS, ...typed });
  return Object.fromEntries(Object.entries(all).filter(([key]) => key in typed)) as Partial<
    typeof all
  >;
};

/**
 * The carrier's details, for a form field holding a `CarrierDraft`, or only what was typed of it:
 * the boxes show `usual` for the rest, and keep following it.
 */
export function CarrierDetailsField({
  usual,
}: {
  readonly usual?: Pick<CarrierDraft, "freightBillTo" | "freightClass">;
}) {
  const field = useFieldContext<Partial<CarrierDraft>>();
  const typed = field.state.value;
  const value: CarrierDraft = { ...NO_CARRIER_DETAILS, ...usual, ...typed };
  const set = (change: Partial<CarrierDraft>) => field.handleChange({ ...typed, ...change });
  const id = (name: string) => `${field.name}-${name}`;
  const box = (key: "proNumber" | "freightClass", name: string, label: string) => (
    <Labelled id={id(name)} label={label}>
      <Input
        id={id(name)}
        maxLength={50}
        autoComplete="off"
        value={value[key]}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </Labelled>
  );
  return (
    <fieldset className="grid gap-3 rounded-lg border px-3.5 py-3">
      <legend className="text-muted-foreground px-1 text-xs">
        For the carrier's BOL (optional)
      </legend>
      <div className="grid gap-3 sm:grid-cols-3">
        {box("proNumber", "pro", "PRO number")}
        {box("freightClass", "class", "Freight class")}
        <Labelled id={id("value")} label="Declared value ($)">
          <Input
            id={id("value")}
            type="number"
            inputMode="decimal"
            className="tabular"
            min={0}
            step="any"
            value={value.declaredValue ?? ""}
            onChange={numberTyped((declaredValue) => set({ declaredValue }))}
          />
        </Labelled>
      </div>
      <Labelled id={id("bill-to")} label="Bill freight to">
        <Textarea
          id={id("bill-to")}
          rows={2}
          maxLength={500}
          placeholder="Third party's name, address and account number"
          value={value.freightBillTo}
          onChange={(e) => set({ freightBillTo: e.target.value })}
        />
      </Labelled>
      <p className="text-muted-foreground text-xs">
        A blind BOL leaves out who is billed and the declared value.
      </p>
    </fieldset>
  );
}
