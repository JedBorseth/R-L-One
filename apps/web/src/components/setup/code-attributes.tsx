import { useAtomValue } from "@effect/atom-react";
import {
  kgToLb,
  lbToKg,
  priceUnitOf,
  type ReferenceCodeKind,
  referenceAttributesSchema,
  unitChoice,
  unitPer,
  unitsOnce,
} from "@rl-one/domain";
import { quoteChargeKinds } from "@rl-one/domain/literals";
import { ClientOnly } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatMoney, formatNumber, formatRate } from "@/lib/format";
import { keys, RlOneClient } from "@/rpc-client";

/**
 * The extra values some code tables carry (a unit's pricing quantity, a tax code's rate, a
 * classification's margin range and nominal, a delivery price, a pallet's weight, the default
 * warehouse, a customer location's customer, a cost centre's costing and budgets, an operation's flags, an outside process's
 * expense codes, the CRM task type raised to follow up a quote, a rep's email and phone, the default
 * income account, a charge item's account, price, unit, tax, commission and quote charges, a supplier charge's expense account), as the add/change form edits them. Other kinds keep whatever they hold:
 * the form leaves their attributes alone.
 */
export type AttributeKind =
  | "unit"
  | "tax_code"
  | "classification"
  | "delivery"
  | "pallet_type"
  | "warehouse"
  | "location"
  | "cost_centre"
  | "operation_code"
  | "outside_process"
  | "crm_task_type"
  | "rep"
  | "income_account"
  | "charge_type"
  | "supplier_charge";

export const attributeKindOf = (kind: ReferenceCodeKind): AttributeKind | null => {
  switch (kind) {
    case "unit":
    case "tax_code":
    case "classification":
    case "pallet_type":
    case "warehouse":
    case "location":
    case "cost_centre":
    case "operation_code":
    case "outside_process":
    case "crm_task_type":
    case "rep":
    case "income_account":
    case "charge_type":
    case "supplier_charge":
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
  nominal: string;
  price: string;
  priceUnit: string;
  /** Pounds, kept in kilograms (`kgToLb`). */
  weightLb: string;
  isDefault: boolean;
  customerCode: string;
  locationCode: string;
  materialPct: string;
  overheadPct: string;
  subcontractPct: string;
  dailyOrderBudget: string;
  dailyDespatchBudget: string;
  manualTime: boolean;
  multiOp: boolean;
  outsideProcess: boolean;
  expenseCodes: [string, string, string];
  defaultTask: boolean;
  email: string;
  phone: string;
  commissionPct: string;
  /** A rep's other attributes, which the form neither shows nor changes. */
  kept: Readonly<Record<string, unknown>>;
  /** A charge item's income account and tax code; "" for none. */
  incomeAccount: string;
  taxCode: string;
  noCommission: boolean;
  quoteCharges: ReadonlyArray<QuoteChargeKind>;
}

type QuoteChargeKind = (typeof quoteChargeKinds)[number];
const quoteChargeNames: Record<QuoteChargeKind, string> = {
  plates: "Print plates",
  die: "Cutting die",
  tooling: "Tooling",
  setup: "Set-up",
  freight: "Freight",
  other: "Anything else",
};
const isQuoteChargeKind = (kind: unknown): kind is QuoteChargeKind =>
  quoteChargeKinds.some((known) => known === kind);
const quoteChargesOf = (value: unknown): ReadonlyArray<QuoteChargeKind> =>
  Array.isArray(value) ? value.filter(isQuoteChargeKind) : [];

export const emptyAttributes: AttributeDraft = {
  unitType: "quantity",
  perValue: "1",
  ratePct: "",
  registrationNo: "",
  components: [],
  marginFromPct: "",
  marginToPct: "",
  nominal: "",
  price: "",
  priceUnit: "",
  weightLb: "",
  isDefault: false,
  customerCode: "",
  locationCode: "",
  materialPct: "",
  overheadPct: "",
  subcontractPct: "",
  dailyOrderBudget: "",
  dailyDespatchBudget: "",
  manualTime: false,
  multiOp: false,
  outsideProcess: false,
  expenseCodes: ["", "", ""],
  defaultTask: false,
  email: "",
  phone: "",
  commissionPct: "",
  kept: {},
  incomeAccount: "",
  taxCode: "",
  noCommission: false,
  quoteCharges: [],
};

const NO_UNIT = "__none";

const unitTypes = [
  { value: "quantity", label: "Quantity" },
  { value: "measure", label: "Measure" },
  { value: "weight", label: "Weight" },
  { value: "volume", label: "Volume" },
  { value: "pallet", label: "Pallet" },
  { value: "pcent", label: "Percent" },
] as const;

/** The operation code flags, as the form and the table name them. */
const operationFlags = [
  { key: "manualTime", label: "Manual time", hint: "Time is entered by hand, not timed" },
  { key: "multiOp", label: "Multi-op", hint: "Several can be booked at once" },
  { key: "outsideProcess", label: "Outside process", hint: "Done by a supplier" },
] as const;

/** The cost centre's numbers, as the form and the table name them. */
const costCentreNumbers = [
  { key: "materialPct", label: "Material (%)", short: "material" },
  { key: "overheadPct", label: "Overhead (%)", short: "overhead" },
  { key: "subcontractPct", label: "Subcontract (%)", short: "subcontract" },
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
    nominal: str(attributes.nominal),
    price: str(attributes.price),
    priceUnit: str(attributes.priceUnit),
    weightLb: typeof attributes.weightKg === "number" ? String(kgToLb(attributes.weightKg)) : "",
    isDefault: attributes.isDefault === true,
    customerCode: str(attributes.customerCode),
    locationCode: str(attributes.locationCode),
    materialPct: str(attributes.materialPct),
    overheadPct: str(attributes.overheadPct),
    subcontractPct: str(attributes.subcontractPct),
    dailyOrderBudget: str(attributes.dailyOrderBudget),
    dailyDespatchBudget: str(attributes.dailyDespatchBudget),
    manualTime: attributes.manualTime === true,
    multiOp: attributes.multiOp === true,
    outsideProcess: attributes.outsideProcess === true,
    expenseCodes: [0, 1, 2].map((i) =>
      Array.isArray(attributes.expenseCodes) ? str(attributes.expenseCodes[i]) : "",
    ) as [string, string, string],
    defaultTask: attributes.defaultTask === true,
    email: str(attributes.email),
    phone: str(attributes.phone),
    commissionPct: str(attributes.commissionPct),
    kept: Object.fromEntries(
      Object.entries(attributes).filter(
        ([k]) => k !== "email" && k !== "phone" && k !== "commissionPct",
      ),
    ),
    incomeAccount: str(attributes.incomeAccount),
    taxCode: str(attributes.taxCode),
    noCommission: attributes.noCommission === true,
    quoteCharges: quoteChargesOf(attributes.quoteCharges),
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
        if (rate > 100) return { error: "A tax rate is at most 100%." };
        components.push({
          name: c.name.trim(),
          ratePct: rate,
          ...(c.registrationNo.trim() ? { registrationNo: c.registrationNo.trim() } : {}),
        });
      }
      const ratePct = components.length > 0 ? sumOf(draft.components) : numberOf(draft.ratePct);
      if (!isAmount(ratePct) || ratePct < 0) return { error: "Enter the tax rate." };
      if (ratePct > 100) return { error: "A tax rate is at most 100%." };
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
      const nominal = draft.nominal.trim();
      attributes = { marginFromPct: from, marginToPct: to, ...(nominal ? { nominal } : {}) };
      break;
    }
    case "pallet_type": {
      const weight = numberOf(draft.weightLb);
      if (weight !== undefined && (!Number.isFinite(weight) || weight < 0)) {
        return { error: "Enter the pallet's weight in pounds, or leave it blank." };
      }
      attributes = weight === undefined ? {} : { weightKg: lbToKg(weight) };
      break;
    }
    case "warehouse":
      attributes = draft.isDefault ? { isDefault: true } : {};
      break;
    case "location": {
      const customer = draft.customerCode.trim().toUpperCase();
      if (customer && !/^[A-Z0-9]{1,10}$/.test(customer)) {
        return { error: "Enter the customer's account code, or leave it blank." };
      }
      attributes = customer ? { customerCode: customer } : {};
      break;
    }
    case "cost_centre": {
      attributes = draft.isDefault ? { isDefault: true } : {};
      const location = draft.locationCode.trim();
      if (location) attributes.locationCode = location;
      const numbers = [
        ...costCentreNumbers.map((n) => [n.key, n.label] as const),
        ["dailyOrderBudget", "Daily order intake budget"] as const,
        ["dailyDespatchBudget", "Daily shipping budget"] as const,
      ];
      for (const [key, label] of numbers) {
        const value = numberOf(draft[key]);
        if (value === undefined) continue;
        if (!Number.isFinite(value) || value < 0) {
          return { error: `${label.replace(" (%)", "")} is a number, 0 or more.` };
        }
        attributes[key] = value;
      }
      break;
    }
    case "operation_code":
      attributes = Object.fromEntries(
        operationFlags.filter((f) => draft[f.key]).map((f) => [f.key, true]),
      );
      break;
    case "crm_task_type":
      attributes = draft.defaultTask ? { defaultTask: true } : {};
      break;
    case "rep": {
      const email = draft.email.trim();
      const phone = draft.phone.trim();
      if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) {
        return { error: "Enter the rep's email as name@example.com, or leave it blank." };
      }
      const commissionPct = numberOf(draft.commissionPct);
      if (
        commissionPct !== undefined &&
        !(isAmount(commissionPct) && commissionPct >= 0 && commissionPct <= 100)
      ) {
        return { error: "Enter the commission as a percentage from 0 to 100, or leave it blank." };
      }
      attributes = {
        ...draft.kept,
        ...(email ? { email } : {}),
        ...(phone ? { phone } : {}),
        ...(commissionPct !== undefined ? { commissionPct } : {}),
      };
      break;
    }
    case "income_account":
      attributes = draft.isDefault ? { isDefault: true } : {};
      break;
    case "charge_type": {
      const price = numberOf(draft.price);
      if (price !== undefined && (!Number.isFinite(price) || price < 0)) {
        return { error: "Enter the usual price, or leave it blank." };
      }
      attributes = {
        ...(price !== undefined ? { price } : {}),
        ...(draft.priceUnit.trim() ? { priceUnit: draft.priceUnit.trim() } : {}),
        ...(draft.taxCode.trim() ? { taxCode: draft.taxCode.trim() } : {}),
        ...(draft.incomeAccount.trim() ? { incomeAccount: draft.incomeAccount.trim() } : {}),
        ...(draft.noCommission ? { noCommission: true } : {}),
        ...(draft.quoteCharges.length > 0 ? { quoteCharges: draft.quoteCharges } : {}),
      };
      break;
    }
    case "supplier_charge": {
      const nominal = draft.nominal.trim();
      attributes = nominal ? { nominal } : {};
      break;
    }
    case "outside_process": {
      const codes = draft.expenseCodes.map((c) => c.trim()).filter(Boolean);
      attributes = codes.length > 0 ? { expenseCodes: codes } : {};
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

/** To three decimals: Quebec's 9.975% is not 9.98%. */
const percent = (n: unknown) => `${formatRate(Number(n))}%`;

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
      const per = priceUnitOf({ code: "", attributes: a }).perValue ?? 1;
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
        ? a.nominal
          ? `Nominal ${String(a.nominal)}`
          : "—"
        : `Margin ${percent(a.marginFromPct)} to ${percent(a.marginToPct)}${a.nominal ? ` · Nominal ${String(a.nominal)}` : ""}`;
    case "pallet_type":
      return a.weightKg === undefined ? "—" : `${formatNumber(kgToLb(Number(a.weightKg)))} lb`;
    case "warehouse":
      return a.isDefault === true ? "Default" : "—";
    case "location":
      return typeof a.customerCode === "string" ? `At customer ${a.customerCode}` : "—";
    case "cost_centre": {
      const parts = [
        ...(a.isDefault === true ? ["Default"] : []),
        ...(a.locationCode ? [`Location ${String(a.locationCode)}`] : []),
        ...costCentreNumbers
          .filter((n) => a[n.key] !== undefined)
          .map((n) => `${percent(a[n.key])} ${n.short}`),
        ...(a.dailyOrderBudget !== undefined
          ? [`Orders ${formatMoney(Number(a.dailyOrderBudget))}/day`]
          : []),
        ...(a.dailyDespatchBudget !== undefined
          ? [`Shipping ${formatMoney(Number(a.dailyDespatchBudget))}/day`]
          : []),
      ];
      return parts.length === 0 ? "—" : parts.join(" · ");
    }
    case "operation_code": {
      const flags = operationFlags.filter((f) => a[f.key] === true).map((f) => f.label);
      return flags.length === 0 ? "—" : flags.join(" · ");
    }
    case "rep":
      return (
        [
          a.email,
          a.phone,
          ...(a.commissionPct !== undefined ? [`Commission ${percent(a.commissionPct)}`] : []),
        ]
          .filter((v) => typeof v === "string")
          .join(" · ") || "—"
      );
    case "crm_task_type":
      return a.defaultTask === true ? "Initial default task" : "—";
    case "income_account":
      return a.isDefault === true
        ? "Default: lines with no account of their own are charged here"
        : "—";
    case "charge_type": {
      const parts = [
        ...(a.price !== undefined
          ? [
              `${formatMoney(Number(a.price))}${a.priceUnit ? ` ${unitPer(String(a.priceUnit))}` : ""}`,
            ]
          : []),
        ...(a.taxCode ? [`Tax ${String(a.taxCode)}`] : []),
        `Account ${a.incomeAccount ? String(a.incomeAccount) : "(default)"}`,
        ...(a.noCommission === true ? ["No commission"] : []),
        ...(quoteChargesOf(a.quoteCharges).length > 0
          ? [
              `Quotes: ${quoteChargesOf(a.quoteCharges)
                .map((k) => quoteChargeNames[k])
                .join(", ")}`,
            ]
          : []),
      ];
      return parts.join(" · ");
    }
    case "supplier_charge":
      return a.nominal ? `Expense account ${String(a.nominal)}` : "—";
    case "outside_process":
      return Array.isArray(a.expenseCodes) && a.expenseCodes.length > 0
        ? `Expense ${(a.expenseCodes as ReadonlyArray<unknown>).map(String).join(", ")}`
        : "—";
    case "delivery":
      return a.price === undefined
        ? "—"
        : `${formatMoney(Number(a.price))}${a.priceUnit ? ` ${unitPer(String(a.priceUnit))}` : ""}`;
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
            How many one price covers: 1 each, 100, 1000. 0 is a price for the whole lot. A unit
            that measures, such as a tonne, is always priced per 1.
          </p>
        </div>
      );
    case "tax_code":
      return <TaxFields value={value} set={set} />;
    case "pallet_type":
      return (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="grid gap-2 sm:w-36">
            <Label htmlFor="code-weight">Weight (lb)</Label>
            <Input
              id="code-weight"
              inputMode="decimal"
              value={value.weightLb}
              onChange={(e) => set({ weightLb: e.target.value })}
            />
          </div>
          <p className="text-muted-foreground text-sm sm:pb-2">What an empty pallet weighs.</p>
        </div>
      );
    case "rep":
      return (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="grid gap-2 sm:w-64">
            <Label htmlFor="code-email">Email</Label>
            <Input
              id="code-email"
              type="email"
              autoComplete="off"
              maxLength={120}
              value={value.email}
              onChange={(e) => set({ email: e.target.value })}
            />
          </div>
          <div className="grid gap-2 sm:w-44">
            <Label htmlFor="code-phone">Phone</Label>
            <Input
              id="code-phone"
              type="tel"
              autoComplete="off"
              maxLength={40}
              value={value.phone}
              onChange={(e) => set({ phone: e.target.value })}
            />
          </div>
          <div className="grid gap-2 sm:w-32">
            <Label htmlFor="code-commission">Commission %</Label>
            <Input
              id="code-commission"
              inputMode="decimal"
              value={value.commissionPct}
              onChange={(e) => set({ commissionPct: e.target.value })}
            />
          </div>
          <p className="text-muted-foreground text-sm sm:pb-2">
            All optional. The email and phone print with their name on a quote. The commission is
            for the Sales by rep report only: blank shows no commission.
          </p>
        </div>
      );
    case "crm_task_type":
      return (
        <FlagField
          id="code-default-task"
          label="Initial default task"
          hint="Raised to follow a quote up when it is sent. One task type at most; ticking this moves it here."
          checked={value.defaultTask}
          onChange={(defaultTask) => set({ defaultTask })}
        />
      );
    case "income_account":
      return (
        <FlagField
          id="code-default"
          label="Default income account"
          hint="Every line with no account of its own, and none from the list below, is charged to it. One account is the default; ticking this moves it here."
          checked={value.isDefault}
          onChange={(isDefault) => set({ isDefault })}
        />
      );
    case "supplier_charge":
      return (
        <div className="grid gap-2 sm:w-64">
          <Label htmlFor="code-nominal">Expense account</Label>
          <Input
            id="code-nominal"
            value={value.nominal}
            onChange={(e) => set({ nominal: e.target.value })}
          />
          <p className="text-muted-foreground text-xs">
            As accounting keys it. Picking this charge on a supplier invoice fills it in.
          </p>
        </div>
      );
    case "charge_type":
      return (
        <div className="grid gap-3">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <div className="grid gap-2 sm:w-64">
              <Label htmlFor="code-income-account">Income account</Label>
              <ClientOnly
                fallback={<Input id="code-income-account" disabled value={value.incomeAccount} />}
              >
                <CodeSelect
                  id="code-income-account"
                  atom={incomeAccountCodesAtom}
                  none="The default account"
                  value={value.incomeAccount}
                  onChange={(incomeAccount) => set({ incomeAccount })}
                />
              </ClientOnly>
            </div>
            <div className="grid gap-2 sm:w-32">
              <Label htmlFor="code-price">Usual price</Label>
              <Input
                id="code-price"
                inputMode="decimal"
                value={value.price}
                onChange={(e) => set({ price: e.target.value })}
              />
            </div>
            <div className="grid gap-2 sm:w-48">
              <Label htmlFor="code-price-unit">Per</Label>
              <ClientOnly
                fallback={
                  <Input id="code-price-unit" disabled value={unitChoice(value.priceUnit)} />
                }
              >
                <CodeSelect
                  id="code-price-unit"
                  atom={unitCodesAtom}
                  none="Each"
                  value={value.priceUnit}
                  onChange={(priceUnit) => set({ priceUnit })}
                />
              </ClientOnly>
            </div>
            <div className="grid gap-2 sm:w-48">
              <Label htmlFor="code-tax-code">Tax code</Label>
              <ClientOnly fallback={<Input id="code-tax-code" disabled value={value.taxCode} />}>
                <CodeSelect
                  id="code-tax-code"
                  atom={taxCodesAtom}
                  none="The customer's"
                  value={value.taxCode}
                  onChange={(taxCode) => set({ taxCode })}
                />
              </ClientOnly>
            </div>
          </div>
          <p className="text-muted-foreground text-sm">
            Picked on a manual invoice line, a charge item fills its description, price, unit and
            tax code, and charges the line to its income account. Each stays editable on the line.
          </p>
          <FlagField
            id="code-no-commission"
            label="Earns no commission"
            hint="Sales by rep leaves it out of the commission base, whatever its line is called."
            checked={value.noCommission}
            onChange={(noCommission) => set({ noCommission })}
          />
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">One-time charges of a quote</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {quoteChargeKinds.map((kind) => (
                <div key={kind} className="flex items-center gap-2">
                  <Checkbox
                    id={`code-quote-${kind}`}
                    checked={value.quoteCharges.includes(kind)}
                    onCheckedChange={(next) =>
                      set({
                        quoteCharges: quoteChargeKinds.filter((k) =>
                          k === kind ? next === true : value.quoteCharges.includes(k),
                        ),
                      })
                    }
                  />
                  <Label htmlFor={`code-quote-${kind}`} className="font-normal">
                    {quoteChargeNames[kind]}
                  </Label>
                </div>
              ))}
            </div>
            <p className="text-muted-foreground text-xs">
              An order made from a quote bills these as this charge item. Each belongs to one item:
              ticking it here takes it off the other.
            </p>
          </fieldset>
        </div>
      );
    case "warehouse":
      return (
        <FlagField
          id="code-default"
          label="Default warehouse"
          hint="Exactly one warehouse is the default; ticking this moves it here."
          checked={value.isDefault}
          onChange={(isDefault) => set({ isDefault })}
        />
      );
    case "location":
      return (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="grid gap-2 sm:w-40">
            <Label htmlFor="code-customer">Customer site of</Label>
            <Input
              id="code-customer"
              placeholder="Account code"
              value={value.customerCode}
              onChange={(e) => set({ customerCode: e.target.value.toUpperCase() })}
            />
          </div>
          <p className="text-muted-foreground text-sm sm:pb-2">
            For a location at a customer's own site: it holds only that customer's finished stock,
            and shipping does not pick from it. Leave blank for RL's own locations.
          </p>
        </div>
      );
    case "cost_centre":
      return (
        <div className="grid gap-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <div className="grid gap-2 sm:w-56">
              <Label htmlFor="code-location">Default stock location</Label>
              <ClientOnly
                fallback={<Input id="code-location" disabled value={value.locationCode} />}
              >
                <LocationSelect
                  id="code-location"
                  none="None"
                  value={value.locationCode}
                  onChange={(locationCode) => set({ locationCode })}
                />
              </ClientOnly>
            </div>
            {costCentreNumbers.map((n) => (
              <div key={n.key} className="grid gap-2 sm:w-32">
                <Label htmlFor={`code-${n.key}`}>{n.label}</Label>
                <Input
                  id={`code-${n.key}`}
                  inputMode="decimal"
                  value={value[n.key]}
                  onChange={(e) => set({ [n.key]: e.target.value })}
                />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <div className="grid gap-2 sm:w-48">
              <Label htmlFor="code-order-budget">Daily order intake budget</Label>
              <Input
                id="code-order-budget"
                inputMode="decimal"
                value={value.dailyOrderBudget}
                onChange={(e) => set({ dailyOrderBudget: e.target.value })}
              />
            </div>
            <div className="grid gap-2 sm:w-48">
              <Label htmlFor="code-despatch-budget">Daily shipping budget</Label>
              <Input
                id="code-despatch-budget"
                inputMode="decimal"
                value={value.dailyDespatchBudget}
                onChange={(e) => set({ dailyDespatchBudget: e.target.value })}
              />
            </div>
            <FlagField
              id="code-default"
              label="Default cost centre"
              hint="One cost centre is the default; ticking this moves it here."
              checked={value.isDefault}
              onChange={(isDefault) => set({ isDefault })}
            />
          </div>
        </div>
      );
    case "operation_code":
      return (
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start">
          {operationFlags.map((f) => (
            <FlagField
              key={f.key}
              id={`code-${f.key}`}
              label={f.label}
              hint={f.hint}
              checked={value[f.key]}
              onChange={(checked) => set({ [f.key]: checked })}
            />
          ))}
        </div>
      );
    case "outside_process":
      return (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          {value.expenseCodes.map((code, index) => (
            <div key={index} className="grid gap-2 sm:w-36">
              <Label htmlFor={`code-expense-${index + 1}`}>Expense code {index + 1}</Label>
              <Input
                id={`code-expense-${index + 1}`}
                value={code}
                onChange={(e) =>
                  set({
                    expenseCodes: value.expenseCodes.map((c, i) =>
                      i === index ? e.target.value : c,
                    ) as [string, string, string],
                  })
                }
              />
            </div>
          ))}
          <p className="text-muted-foreground text-sm sm:pb-2">
            The nominal codes its purchases post to.
          </p>
        </div>
      );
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
          <div className="grid gap-2 sm:w-36">
            <Label htmlFor="code-nominal">Nominal code</Label>
            <Input
              id="code-nominal"
              value={value.nominal}
              onChange={(e) => set({ nominal: e.target.value })}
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
            <ClientOnly
              fallback={<Input id="code-price-unit" disabled value={unitChoice(value.priceUnit)} />}
            >
              <UnitSelect value={value.priceUnit} onChange={(priceUnit) => set({ priceUnit })} />
            </ClientOnly>
          </div>
        </div>
      );
  }
}

const unitCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "unit" });
const locationCodesAtom = RlOneClient.query("listReferenceCodes", {
  kind: "location",
});
const taxCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "tax_code" },
  { reactivityKeys: [keys.referenceCodes] },
);
const incomeAccountCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "income_account" },
  { reactivityKeys: [keys.referenceCodes] },
);

/** A tick box with its label and a line saying what it means. */
function FlagField({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-2 sm:pb-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <div className="grid gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-muted-foreground text-xs">{hint}</span>
      </div>
    </div>
  );
}

/** One of the active stock locations, or none. */
function LocationSelect(props: {
  readonly id: string;
  readonly none: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return <CodeSelect {...props} atom={locationCodesAtom} />;
}

/** One of the active codes `atom` lists, or none (`none` names what none means). */
function CodeSelect({
  id,
  atom,
  none,
  value,
  onChange,
}: {
  readonly id: string;
  readonly atom: typeof locationCodesAtom;
  readonly none: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const listed = AsyncResult.getOrElse(useAtomValue(atom), () => []);
  const ofUnits = atom === unitCodesAtom;
  const codes = ofUnits ? unitsOnce(listed, value) : listed;
  const nameOf = (c: { readonly code: string; readonly description?: string }) =>
    ofUnits ? unitChoice(c) : c.description ? `${c.code} · ${c.description}` : c.code;
  const known = codes.some((c) => c.code === value);
  return (
    <Select
      value={value === "" ? NO_UNIT : value}
      onValueChange={(next) => onChange(next === NO_UNIT ? "" : next)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_UNIT}>{none}</SelectItem>
        {value !== "" && !known && <SelectItem value={value}>{nameOf({ code: value })}</SelectItem>}
        {codes.map((c) => (
          <SelectItem key={c.code} value={c.code}>
            {nameOf(c)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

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
        {value !== "" && !known && <SelectItem value={value}>{unitChoice(value)}</SelectItem>}
        {unitsOnce(units, value).map((u) => (
          <SelectItem key={u.code} value={u.code}>
            {unitChoice(u)}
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
            value={split ? formatRate(sumOf(value.components)) : value.ratePct}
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
