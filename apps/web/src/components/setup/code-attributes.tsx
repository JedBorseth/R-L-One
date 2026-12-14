import { useAtomValue } from "@effect/atom-react";
import { type ReferenceCodeKind, referenceAttributesSchema } from "@rl-one/domain";
import { ClientOnly } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatMoney, formatNumber } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

/**
 * The extra values some code tables carry (a unit's pricing quantity, a tax code's rate, a
 * classification's margin range, a delivery price), as the add/change form edits them.
 * Other kinds keep whatever they hold: the form leaves their attributes alone.
 */
export type AttributeKind = "unit" | "tax_code" | "classification" | "delivery";

export const attributeKindOf = (kind: ReferenceCodeKind): AttributeKind | null => {
  switch (kind) {
    case "unit":
    case "tax_code":
    case "classification":
      return kind;
    case "delivery_code":
    case "zone":
      return "delivery";
    default:
      return null;
  }
};

export interface TaxComponentDraft {
  name: string;
  ratePct: string;
  registrationNo: string;
}

/** Every value as typed, so a half-typed number is not lost. */
export interface AttributeDraft {
  unitType: string;
  perValue: string;
  ratePct: string;
  registrationNo: string;
  components: Array<TaxComponentDraft>;
  marginFromPct: string;
  marginToPct: string;
  price: string;
  priceUnit: string;
}

export const emptyAttributes: AttributeDraft = {
  unitType: "quantity",
  perValue: "1",
  ratePct: "",
  registrationNo: "",
  components: [],
  marginFromPct: "",
  marginToPct: "",
  price: "",
  priceUnit: "",
};

const NO_UNIT = "__none";

const unitTypes = [
  { value: "quantity", label: "Quantity" },
  { value: "measure", label: "Measure" },
  { value: "weight", label: "Weight" },
  { value: "pallet", label: "Pallet" },
] as const;

const str = (value: unknown) =>
  typeof value === "number" ? String(value) : typeof value === "string" ? value : "";

/** The draft for a stored code's attributes. */
export function attributeDraftOf(attributes: Readonly<Record<string, unknown>>): AttributeDraft {
  const components = Array.isArray(attributes.components)
    ? (attributes.components as ReadonlyArray<Record<string, unknown>>).map((c) => ({
        name: str(c.name),
        ratePct: str(c.ratePct),
        registrationNo: str(c.registrationNo),
      }))
    : [];
  return {
    unitType: str(attributes.unitType) || "quantity",
    perValue: str(attributes.perValue) || "1",
    ratePct: str(attributes.ratePct),
    registrationNo: str(attributes.registrationNo),
    components,
    marginFromPct: str(attributes.marginFromPct),
    marginToPct: str(attributes.marginToPct),
    price: str(attributes.price),
    priceUnit: str(attributes.priceUnit),
  };
}

/** A typed number: undefined when blank, NaN when not a number. */
const numberOf = (text: string): number | undefined =>
  text.trim() === "" ? undefined : Number(text.trim());

const isAmount = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);

type Built =
  | { readonly attributes: Record<string, unknown> }
  | { readonly error: string }
  | { readonly attributes?: undefined };

const sumOf = (components: ReadonlyArray<TaxComponentDraft>) =>
  components.reduce((sum, c) => sum + (numberOf(c.ratePct) ?? 0), 0);

/** The attributes to save for a kind, or the first thing wrong with the draft. */
export function buildAttributes(kind: ReferenceCodeKind, draft: AttributeDraft): Built {
  const attributeKind = attributeKindOf(kind);
  let attributes: Record<string, unknown>;
  switch (attributeKind) {
    case null:
      return {};
    case "unit": {
      const perValue = numberOf(draft.perValue);
      if (!isAmount(perValue) || perValue < 0) {
        return { error: "Enter how many one price covers (0 for a lot price)." };
      }
      attributes = { unitType: draft.unitType, perValue };
      break;
    }
    case "tax_code": {
      const components = [];
      for (const c of draft.components) {
        const rate = numberOf(c.ratePct);
        if (c.name.trim() === "") return { error: "Name each part of the tax, e.g. GST." };
        if (!isAmount(rate) || rate < 0) {
          return { error: `Enter the rate of ${c.name.trim()}.` };
        }
        components.push({
          name: c.name.trim(),
          ratePct: rate,
          ...(c.registrationNo.trim() ? { registrationNo: c.registrationNo.trim() } : {}),
        });
      }
      const ratePct = components.length > 0 ? sumOf(draft.components) : numberOf(draft.ratePct);
      if (!isAmount(ratePct) || ratePct < 0) return { error: "Enter the tax rate." };
      attributes = {
        ratePct,
        ...(components.length === 0 && draft.registrationNo.trim()
          ? { registrationNo: draft.registrationNo.trim() }
          : {}),
        ...(components.length > 0 ? { components } : {}),
      };
      break;
    }
    case "classification": {
      const from = numberOf(draft.marginFromPct);
      const to = numberOf(draft.marginToPct);
      if (!isAmount(from) || !isAmount(to)) return { error: "Enter the margin range." };
      if (from > to) return { error: "The margin range runs from the lower to the higher %." };
      attributes = { marginFromPct: from, marginToPct: to };
      break;
    }
    case "delivery": {
      const price = numberOf(draft.price);
      if (price !== undefined && (!Number.isFinite(price) || price < 0)) {
        return { error: "Enter the delivery price, or leave it blank." };
      }
      const unit = draft.priceUnit.trim();
      attributes = {
        ...(price !== undefined ? { price } : {}),
        ...(unit ? { priceUnit: unit } : {}),
      };
      break;
    }
  }
  // The server checks the same schema; this catches anything the checks above missed.
  const decoded = Schema.decodeUnknownExit(referenceAttributesSchema(kind))(attributes, {
    onExcessProperty: "error",
  });
  return Exit.isSuccess(decoded) ? { attributes } : { error: "Check the values and try again." };
}

const percent = (n: unknown) => `${formatNumber(Number(n))}%`;

/** A code's attributes in words, for the table. */
export function describeAttributes(
  kind: ReferenceCodeKind,
  attributes: Readonly<Record<string, unknown>>,
): string {
  const a = attributes;
  switch (attributeKindOf(kind)) {
    case "unit": {
      if (a.unitType === undefined) return "—";
      const type = unitTypes.find((t) => t.value === a.unitType)?.label ?? String(a.unitType);
      const per = Number(a.perValue);
      return `${type}, ${per === 0 ? "priced per lot" : `priced per ${formatNumber(per)}`}`;
    }
    case "tax_code": {
      if (a.ratePct === undefined) return "—";
      const parts = Array.isArray(a.components)
        ? (a.components as ReadonlyArray<Record<string, unknown>>).map(
            (c) => `${String(c.name)} ${percent(c.ratePct)}`,
          )
        : [];
      return parts.length > 0 ? `${percent(a.ratePct)} (${parts.join(" + ")})` : percent(a.ratePct);
    }
    case "classification":
      return a.marginFromPct === undefined
        ? "—"
        : `Margin ${percent(a.marginFromPct)} to ${percent(a.marginToPct)}`;
    case "delivery":
      return a.price === undefined
        ? "—"
        : `${formatMoney(Number(a.price))}${a.priceUnit ? ` per ${String(a.priceUnit)}` : ""}`;
    default: {
      const entries = Object.entries(a);
      if (entries.length === 0) return "—";
      return entries
        .map(([key, value]) => {
          const name = key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
          const shown =
            typeof value === "boolean"
              ? value
                ? "yes"
                : "no"
              : typeof value === "object"
                ? JSON.stringify(value)
                : String(value);
          return `${name.charAt(0).toUpperCase()}${name.slice(1)}: ${shown}`;
        })
        .join(" · ");
    }
  }
}

/** The inputs for the kind's attributes; nothing for kinds without typed attributes. */
export function AttributeFields({
  kind,
  value,
  onChange,
}: {
  readonly kind: ReferenceCodeKind;
  readonly value: AttributeDraft;
  readonly onChange: (value: AttributeDraft) => void;
}) {
  const set = (patch: Partial<AttributeDraft>) => onChange({ ...value, ...patch });
  switch (attributeKindOf(kind)) {
    case null:
      return null;
    case "unit":
      return (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="grid gap-2 sm:w-40">
            <Label htmlFor="code-unit-type">Measures</Label>
            <Select value={value.unitType} onValueChange={(unitType) => set({ unitType })}>
              <SelectTrigger id="code-unit-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {unitTypes.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2 sm:w-40">
            <Label htmlFor="code-per-value">Priced per</Label>
            <Input
              id="code-per-value"
              inputMode="numeric"
              value={value.perValue}
              onChange={(e) => set({ perValue: e.target.value })}
            />
          </div>
          <p className="text-muted-foreground text-sm sm:pb-2">
            How many one price covers: 1 each, 100, 1000. 0 is a price for the whole lot.
          </p>
        </div>
      );
    case "tax_code":
      return <TaxFields value={value} set={set} />;
    case "classification":
      return (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="grid gap-2 sm:w-36">
            <Label htmlFor="code-margin-from">Margin from (%)</Label>
            <Input
              id="code-margin-from"
              inputMode="decimal"
              value={value.marginFromPct}
              onChange={(e) => set({ marginFromPct: e.target.value })}
            />
          </div>
          <div className="grid gap-2 sm:w-36">
            <Label htmlFor="code-margin-to">Margin to (%)</Label>
            <Input
              id="code-margin-to"
              inputMode="decimal"
              value={value.marginToPct}
              onChange={(e) => set({ marginToPct: e.target.value })}
            />
          </div>
        </div>
      );
    case "delivery":
      return (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="grid gap-2 sm:w-36">
            <Label htmlFor="code-price">Delivery price</Label>
            <Input
              id="code-price"
              inputMode="decimal"
              value={value.price}
              onChange={(e) => set({ price: e.target.value })}
            />
          </div>
          <div className="grid gap-2 sm:w-56">
            <Label htmlFor="code-price-unit">Per</Label>
            <ClientOnly fallback={<Input id="code-price-unit" disabled value={value.priceUnit} />}>
              <UnitSelect value={value.priceUnit} onChange={(priceUnit) => set({ priceUnit })} />
            </ClientOnly>
          </div>
        </div>
      );
  }
}

const unitCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "unit", limit: 500 });

function UnitSelect({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const units = AsyncResult.getOrElse(useAtomValue(unitCodesAtom), () => []);
  const known = units.some((u) => u.code === value);
  return (
    <Select
      value={value === "" ? NO_UNIT : value}
      onValueChange={(next) => onChange(next === NO_UNIT ? "" : next)}
    >
      <SelectTrigger id="code-price-unit" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_UNIT}>Whole delivery</SelectItem>
        {value !== "" && !known && <SelectItem value={value}>{value}</SelectItem>}
        {units.map((u) => (
          <SelectItem key={u.code} value={u.code}>
            {u.description ? `${u.code} · ${u.description}` : u.code}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TaxFields({
  value,
  set,
}: {
  readonly value: AttributeDraft;
  readonly set: (patch: Partial<AttributeDraft>) => void;
}) {
  const split = value.components.length > 0;
  const setComponent = (index: number, patch: Partial<TaxComponentDraft>) =>
    set({
      components: value.components.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    });
  return (
    <div className="grid gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <div className="grid gap-2 sm:w-32">
          <Label htmlFor="code-rate">Rate (%)</Label>
          <Input
            id="code-rate"
            inputMode="decimal"
            disabled={split}
            value={split ? formatNumber(sumOf(value.components)) : value.ratePct}
            onChange={(e) => set({ ratePct: e.target.value })}
          />
        </div>
        {!split && (
          <div className="grid gap-2 sm:w-64">
            <Label htmlFor="code-registration">Registration no.</Label>
            <Input
              id="code-registration"
              value={value.registrationNo}
              onChange={(e) => set({ registrationNo: e.target.value })}
            />
          </div>
        )}
        {value.components.length < 3 && (
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              set({
                components: [...value.components, { name: "", ratePct: "", registrationNo: "" }],
              })
            }
          >
            <PlusIcon />
            {split ? "Add a part" : "Split into parts"}
          </Button>
        )}
      </div>
      {split && (
        <div className="grid gap-3">
          <p className="text-muted-foreground text-sm">
            Invoices print each part on its own line; the rate is their total.
          </p>
          {value.components.map((c, index) => {
            const n = index + 1;
            return (
              <div key={index} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="grid gap-2 sm:w-32">
                  <Label htmlFor={`code-part-${n}-name`}>Part {n} name</Label>
                  <Input
                    id={`code-part-${n}-name`}
                    placeholder={["GST", "PST", "HST"][index]}
                    value={c.name}
                    onChange={(e) => setComponent(index, { name: e.target.value })}
                  />
                </div>
                <div className="grid gap-2 sm:w-28">
                  <Label htmlFor={`code-part-${n}-rate`}>Part {n} rate (%)</Label>
                  <Input
                    id={`code-part-${n}-rate`}
                    inputMode="decimal"
                    value={c.ratePct}
                    onChange={(e) => setComponent(index, { ratePct: e.target.value })}
                  />
                </div>
                <div className="grid gap-2 sm:w-64">
                  <Label htmlFor={`code-part-${n}-registration`}>Part {n} registration no.</Label>
                  <Input
                    id={`code-part-${n}-registration`}
                    value={c.registrationNo}
                    onChange={(e) => setComponent(index, { registrationNo: e.target.value })}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove part ${n}`}
                  onClick={() =>
                    set({ components: value.components.filter((_, i) => i !== index) })
                  }
                >
                  <XIcon />
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
