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
import type { ComponentProps, ReactNode } from "react";
import { Choice } from "@/components/choice";
import { Labelled } from "@/components/field-box";
import { LabelledInput } from "@/components/setup/setup-parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney, formatNumber, formatRate } from "@/lib/format";
import { keys, RlOneClient } from "@/rpc-client";

type Attributes = Readonly<Record<string, unknown>>;

/** The values kept as typed, so a half-typed number is not lost. */
const textNames = [
  "unitType",
  "perValue",
  "ratePct",
  "registrationNo",
  "marginFromPct",
  "marginToPct",
  "nominal",
  "price",
  "priceUnit",
  "customerCode",
  "locationCode",
  "materialPct",
  "overheadPct",
  "subcontractPct",
  "dailyOrderBudget",
  "dailyDespatchBudget",
  "email",
  "phone",
  "commissionPct",
  "incomeAccount",
  "taxCode",
] as const;
type TextName = (typeof textNames)[number] | "weightLb";

const flagNames = [
  "isDefault",
  "manualTime",
  "multiOp",
  "outsideProcess",
  "defaultTask",
  "noCommission",
] as const;
type FlagName = (typeof flagNames)[number];

const taxPartNames = ["name", "ratePct", "registrationNo"] as const;
type TaxPart = Record<(typeof taxPartNames)[number], string>;

type QuoteChargeKind = (typeof quoteChargeKinds)[number];

export interface AttributeDraft extends Record<TextName, string>, Record<FlagName, boolean> {
  components: ReadonlyArray<TaxPart>;
  expenseCodes: ReadonlyArray<string>;
  quoteCharges: ReadonlyArray<QuoteChargeKind>;
  /** A rep's other attributes, which the form neither shows nor changes. */
  kept: Attributes;
}

const quoteChargeNames: Record<QuoteChargeKind, string> = {
  plates: "Print plates",
  die: "Cutting die",
  tooling: "Tooling",
  setup: "Set-up",
  freight: "Freight",
  other: "Anything else",
};

const unitTypes = [
  ["quantity", "Quantity"],
  ["measure", "Measure"],
  ["weight", "Weight"],
  ["volume", "Volume"],
  ["pallet", "Pallet"],
  ["pcent", "Percent"],
] as const;

const operationFlags = [
  { key: "manualTime", label: "Manual time", hint: "Time is entered by hand, not timed" },
  { key: "multiOp", label: "Multi-op", hint: "Several can be booked at once" },
  { key: "outsideProcess", label: "Outside process", hint: "Done by a supplier" },
] as const;

const costCentreShares = [
  { key: "materialPct", label: "Material (%)", short: "material" },
  { key: "overheadPct", label: "Overhead (%)", short: "overhead" },
  { key: "subcontractPct", label: "Subcontract (%)", short: "subcontract" },
] as const;

const costCentreBudgets = [
  {
    key: "dailyOrderBudget",
    id: "code-order-budget",
    label: "Daily order intake budget",
    short: "Orders",
  },
  {
    key: "dailyDespatchBudget",
    id: "code-despatch-budget",
    label: "Daily shipping budget",
    short: "Shipping",
  },
] as const;

const listOf = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

const str = (value: unknown) =>
  typeof value === "number" ? String(value) : typeof value === "string" ? value : "";

const quoteChargesOf = (attributes: Attributes) =>
  listOf(attributes.quoteCharges).filter((kind): kind is QuoteChargeKind =>
    quoteChargeKinds.some((known) => known === kind),
  );

const each = <K extends string, V>(names: ReadonlyArray<K>, read: (name: K) => V) =>
  Object.fromEntries(names.map((name) => [name, read(name)])) as Record<K, V>;

export function attributeDraftOf(attributes: Attributes): AttributeDraft {
  const { email: _email, phone: _phone, commissionPct: _commissionPct, ...kept } = attributes;
  return {
    ...each(textNames, (name) => str(attributes[name])),
    ...each(flagNames, (name) => attributes[name] === true),
    unitType: str(attributes.unitType) || "quantity",
    perValue: str(attributes.perValue) || "1",
    weightLb: typeof attributes.weightKg === "number" ? String(kgToLb(attributes.weightKg)) : "",
    components: listOf(attributes.components).map((part) =>
      each(taxPartNames, (name) => str((part as Attributes)[name])),
    ),
    expenseCodes: [0, 1, 2].map((i) => str(listOf(attributes.expenseCodes)[i])),
    quoteCharges: quoteChargesOf(attributes),
    kept,
  };
}

export const emptyAttributes = attributeDraftOf({});

/** A typed number: undefined when blank, NaN when not a number. */
const numberOf = (text: string): number | undefined =>
  text.trim() === "" ? undefined : Number(text.trim());

/** A typed number from 0 up: undefined when blank, null when it is anything else. */
const amountOf = (text: string) => {
  const n = numberOf(text);
  return n === undefined || (Number.isFinite(n) && n >= 0) ? n : null;
};

const sumOf = (parts: ReadonlyArray<TaxPart>) =>
  parts.reduce((sum, c) => sum + (numberOf(c.ratePct) ?? 0), 0);

/** What of `values` there is to save: not a blank, an unticked box or an empty list. */
const given = (values: Attributes): Attributes =>
  Object.fromEntries(
    Object.entries(values).filter(([, v]) => v === 0 || (Array.isArray(v) ? v.length > 0 : v)),
  );

/** To three decimals: Quebec's 9.975% is not 9.98%. */
const percent = (n: unknown) => `${formatRate(Number(n))}%`;
const money = (n: unknown) => formatMoney(Number(n));
const priceWords = (a: Attributes) =>
  a.price !== undefined &&
  `${money(a.price)}${a.priceUnit ? ` ${unitPer(String(a.priceUnit))}` : ""}`;

interface Form {
  readonly value: AttributeDraft;
  readonly set: (patch: Partial<AttributeDraft>) => void;
}

interface KindOfAttributes {
  /** The attributes to save, or the first thing wrong with the draft. */
  readonly build: (draft: AttributeDraft) => Attributes | string;
  readonly describe: (attributes: Attributes) => ReadonlyArray<unknown>;
  readonly fields: (form: Form) => ReactNode;
}

const TAX_TOO_HIGH = "A tax rate is at most 100%.";

const deliveryPrice: KindOfAttributes = {
  build: (draft) => {
    const price = amountOf(draft.price);
    if (price === null) return "Enter the delivery price, or leave it blank.";
    return given({ price, priceUnit: draft.priceUnit.trim() });
  },
  describe: (a) => [priceWords(a)],
  fields: (form) => (
    <Row>
      <NumberBox {...form} name="price" id="code-price" label="Delivery price" />
      <CodeBox
        {...form}
        name="priceUnit"
        id="code-price-unit"
        label="Per"
        className="sm:w-56"
        atom={unitCodesAtom}
        none="Whole delivery"
      />
    </Row>
  ),
};

/** The code tables whose codes carry extra values. The form leaves the attributes of others alone. */
const attributeKinds: Partial<Record<ReferenceCodeKind, KindOfAttributes>> = {
  unit: {
    build: ({ unitType, perValue }) => {
      const per = amountOf(perValue);
      return per == null
        ? "Enter how many one price covers (0 for a lot price)."
        : { unitType, perValue: per };
    },
    describe: (a) => {
      if (a.unitType === undefined) return [];
      const type = unitTypes.find(([value]) => value === a.unitType)?.[1] ?? String(a.unitType);
      const per = priceUnitOf({ code: "", attributes: a }).perValue ?? 1;
      return [`${type}, priced per ${per === 0 ? "lot" : formatNumber(per)}`];
    },
    fields: ({ value, set }) => (
      <Row note="How many one price covers: 1 each, 100, 1000. 0 is a price for the whole lot. A unit that measures, such as a tonne, is always priced per 1.">
        <Labelled id="code-unit-type" label="Measures" className="sm:w-40">
          <Choice
            value={value.unitType}
            onChange={(unitType) => set({ unitType })}
            options={unitTypes}
            id="code-unit-type"
            className="w-full"
          />
        </Labelled>
        <LabelledInput
          id="code-per-value"
          label="Priced per"
          className="sm:w-40"
          inputMode="numeric"
          value={value.perValue}
          onValue={(perValue) => set({ perValue })}
        />
      </Row>
    ),
  },
  tax_code: {
    build: (draft) => {
      const components = [];
      for (const part of draft.components) {
        const name = part.name.trim();
        const ratePct = amountOf(part.ratePct);
        if (name === "") return "Name each part of the tax, e.g. GST.";
        if (ratePct == null) return `Enter the rate of ${name}.`;
        if (ratePct > 100) return TAX_TOO_HIGH;
        components.push(given({ name, ratePct, registrationNo: part.registrationNo.trim() }));
      }
      const split = components.length > 0;
      const ratePct = split ? sumOf(draft.components) : amountOf(draft.ratePct);
      if (ratePct == null) return "Enter the tax rate.";
      if (ratePct > 100) return TAX_TOO_HIGH;
      return given({ ratePct, registrationNo: !split && draft.registrationNo.trim(), components });
    },
    describe: (a) => {
      if (a.ratePct === undefined) return [];
      const parts = (listOf(a.components) as ReadonlyArray<Attributes>).map(
        (c) => `${String(c.name)} ${percent(c.ratePct)}`,
      );
      return [`${percent(a.ratePct)}${parts.length > 0 ? ` (${parts.join(" + ")})` : ""}`];
    },
    fields: taxFields,
  },
  classification: {
    build: (draft) => {
      const from = numberOf(draft.marginFromPct) ?? Number.NaN;
      const to = numberOf(draft.marginToPct) ?? Number.NaN;
      if (!Number.isFinite(from) || !Number.isFinite(to)) return "Enter the margin range.";
      if (from > to) return "The margin range runs from the lower to the higher %.";
      return given({ marginFromPct: from, marginToPct: to, nominal: draft.nominal.trim() });
    },
    describe: (a) => [
      a.marginFromPct !== undefined &&
        `Margin ${percent(a.marginFromPct)} to ${percent(a.marginToPct)}`,
      a.nominal && `Nominal ${String(a.nominal)}`,
    ],
    fields: (form) => (
      <Row>
        <NumberBox {...form} name="marginFromPct" id="code-margin-from" label="Margin from (%)" />
        <NumberBox {...form} name="marginToPct" id="code-margin-to" label="Margin to (%)" />
        <TextBox
          {...form}
          name="nominal"
          id="code-nominal"
          label="Nominal code"
          className="sm:w-36"
        />
      </Row>
    ),
  },
  pallet_type: {
    build: (draft) => {
      const weight = amountOf(draft.weightLb);
      if (weight === null) return "Enter the pallet's weight in pounds, or leave it blank.";
      return weight === undefined ? {} : { weightKg: lbToKg(weight) };
    },
    describe: (a) => [a.weightKg !== undefined && `${formatNumber(kgToLb(Number(a.weightKg)))} lb`],
    fields: (form) => (
      <Row note="What an empty pallet weighs.">
        <NumberBox {...form} name="weightLb" id="code-weight" label="Weight (lb)" />
      </Row>
    ),
  },
  warehouse: {
    build: ({ isDefault }) => given({ isDefault }),
    describe: (a) => [a.isDefault === true && "Default"],
    fields: (form) => (
      <FlagBox
        {...form}
        name="isDefault"
        id="code-default"
        label="Default warehouse"
        hint="Exactly one warehouse is the default; ticking this moves it here."
      />
    ),
  },
  location: {
    build: (draft) => {
      const customerCode = draft.customerCode.trim().toUpperCase();
      return customerCode && !/^[A-Z0-9]{1,10}$/.test(customerCode)
        ? "Enter the customer's account code, or leave it blank."
        : given({ customerCode });
    },
    describe: (a) => [typeof a.customerCode === "string" && `At customer ${a.customerCode}`],
    fields: ({ value, set }) => (
      <Row note="For a location at a customer's own site: it holds only that customer's finished stock, and shipping does not pick from it. Leave blank for RL's own locations.">
        <LabelledInput
          id="code-customer"
          label="Customer site of"
          className="sm:w-40"
          placeholder="Account code"
          value={value.customerCode}
          onValue={(code) => set({ customerCode: code.toUpperCase() })}
        />
      </Row>
    ),
  },
  cost_centre: {
    build: (draft) => {
      const numbers: Record<string, number | undefined> = {};
      for (const { key, label } of [...costCentreShares, ...costCentreBudgets]) {
        const value = amountOf(draft[key]);
        if (value === null) return `${label.replace(" (%)", "")} is a number, 0 or more.`;
        numbers[key] = value;
      }
      const { isDefault, locationCode } = draft;
      return given({ isDefault, locationCode: locationCode.trim(), ...numbers });
    },
    describe: (a) => [
      a.isDefault === true && "Default",
      a.locationCode && `Location ${String(a.locationCode)}`,
      ...costCentreShares.map(
        ({ key, short }) => a[key] !== undefined && `${percent(a[key])} ${short}`,
      ),
      ...costCentreBudgets.map(
        ({ key, short }) => a[key] !== undefined && `${short} ${money(a[key])}/day`,
      ),
    ],
    fields: (form) => (
      <div className="grid gap-4">
        <Row>
          <CodeBox
            {...form}
            name="locationCode"
            id="code-location"
            label="Default stock location"
            className="sm:w-56"
            atom={locationCodesAtom}
            none="None"
          />
          {costCentreShares.map(({ key, label }) => (
            <NumberBox
              {...form}
              key={key}
              name={key}
              id={`code-${key}`}
              label={label}
              className="sm:w-32"
            />
          ))}
        </Row>
        <Row>
          {costCentreBudgets.map(({ key, id, label }) => (
            <NumberBox {...form} key={key} name={key} id={id} label={label} className="sm:w-48" />
          ))}
          <FlagBox
            {...form}
            name="isDefault"
            id="code-default"
            label="Default cost centre"
            hint="One cost centre is the default; ticking this moves it here."
          />
        </Row>
      </div>
    ),
  },
  operation_code: {
    build: ({ manualTime, multiOp, outsideProcess }) =>
      given({ manualTime, multiOp, outsideProcess }),
    describe: (a) => operationFlags.map(({ key, label }) => a[key] === true && label),
    fields: (form) => (
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start">
        {operationFlags.map(({ key, label, hint }) => (
          <FlagBox {...form} key={key} name={key} id={`code-${key}`} label={label} hint={hint} />
        ))}
      </div>
    ),
  },
  crm_task_type: {
    build: ({ defaultTask }) => given({ defaultTask }),
    describe: (a) => [a.defaultTask === true && "Initial default task"],
    fields: (form) => (
      <FlagBox
        {...form}
        name="defaultTask"
        id="code-default-task"
        label="Initial default task"
        hint="Raised to follow a quote up when it is sent. One task type at most; ticking this moves it here."
      />
    ),
  },
  rep: {
    build: (draft) => {
      const email = draft.email.trim();
      if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) {
        return "Enter the rep's email as name@example.com, or leave it blank.";
      }
      const commissionPct = amountOf(draft.commissionPct);
      if (commissionPct === null || (commissionPct ?? 0) > 100) {
        return "Enter the commission as a percentage from 0 to 100, or leave it blank.";
      }
      return { ...draft.kept, ...given({ email, phone: draft.phone.trim(), commissionPct }) };
    },
    describe: (a) => [
      a.email,
      a.phone,
      a.commissionPct !== undefined && `Commission ${percent(a.commissionPct)}`,
    ],
    fields: (form) => (
      <Row note="All optional. The email and phone print with their name on a quote. The commission is for the Sales by rep report only: blank shows no commission.">
        <TextBox
          {...form}
          name="email"
          id="code-email"
          label="Email"
          className="sm:w-64"
          type="email"
          autoComplete="off"
          maxLength={120}
        />
        <TextBox
          {...form}
          name="phone"
          id="code-phone"
          label="Phone"
          className="sm:w-44"
          type="tel"
          autoComplete="off"
          maxLength={40}
        />
        <NumberBox
          {...form}
          name="commissionPct"
          id="code-commission"
          label="Commission %"
          className="sm:w-32"
        />
      </Row>
    ),
  },
  income_account: {
    build: ({ isDefault }) => given({ isDefault }),
    describe: (a) => [
      a.isDefault === true && "Default: lines with no account of their own are charged here",
    ],
    fields: (form) => (
      <FlagBox
        {...form}
        name="isDefault"
        id="code-default"
        label="Default income account"
        hint="Every line with no account of its own, and none from the list below, is charged to it. One account is the default; ticking this moves it here."
      />
    ),
  },
  charge_type: {
    build: (draft) => {
      const price = amountOf(draft.price);
      if (price === null) return "Enter the usual price, or leave it blank.";
      return given({
        price,
        priceUnit: draft.priceUnit.trim(),
        taxCode: draft.taxCode.trim(),
        incomeAccount: draft.incomeAccount.trim(),
        noCommission: draft.noCommission,
        quoteCharges: draft.quoteCharges,
      });
    },
    describe: (a) => {
      const charges = quoteChargesOf(a).map((kind) => quoteChargeNames[kind]);
      return [
        priceWords(a),
        a.taxCode && `Tax ${String(a.taxCode)}`,
        `Account ${a.incomeAccount ? String(a.incomeAccount) : "(default)"}`,
        a.noCommission === true && "No commission",
        charges.length > 0 && `Quotes: ${charges.join(", ")}`,
      ];
    },
    fields: (form) => (
      <div className="grid gap-3">
        <Row>
          <CodeBox
            {...form}
            name="incomeAccount"
            id="code-income-account"
            label="Income account"
            className="sm:w-64"
            atom={incomeAccountCodesAtom}
            none="The default account"
          />
          <NumberBox
            {...form}
            name="price"
            id="code-price"
            label="Usual price"
            className="sm:w-32"
          />
          <CodeBox
            {...form}
            name="priceUnit"
            id="code-price-unit"
            label="Per"
            className="sm:w-48"
            atom={unitCodesAtom}
            none="Each"
          />
          <CodeBox
            {...form}
            name="taxCode"
            id="code-tax-code"
            label="Tax code"
            className="sm:w-48"
            atom={taxCodesAtom}
            none="The customer's"
          />
        </Row>
        <p className="text-muted-foreground text-sm">
          Picked on a manual invoice line, a charge item fills its description, price, unit and tax
          code, and charges the line to its income account. Each stays editable on the line.
        </p>
        <FlagBox
          {...form}
          name="noCommission"
          id="code-no-commission"
          label="Earns no commission"
          hint="Sales by rep leaves it out of the commission base, whatever its line is called."
        />
        <QuoteCharges {...form} />
      </div>
    ),
  },
  supplier_charge: {
    build: (draft) => given({ nominal: draft.nominal.trim() }),
    describe: (a) => [a.nominal && `Expense account ${String(a.nominal)}`],
    fields: (form) => (
      <TextBox
        {...form}
        name="nominal"
        id="code-nominal"
        label="Expense account"
        className="sm:w-64"
      >
        <p className="text-muted-foreground text-xs">
          As accounting keys it. Picking this charge on a supplier invoice fills it in.
        </p>
      </TextBox>
    ),
  },
  outside_process: {
    build: (draft) =>
      given({ expenseCodes: draft.expenseCodes.map((c) => c.trim()).filter(Boolean) }),
    describe: ({ expenseCodes }) => [
      listOf(expenseCodes).length > 0 && `Expense ${listOf(expenseCodes).map(String).join(", ")}`,
    ],
    fields: ({ value, set }) => (
      <Row note="The nominal codes its purchases post to.">
        {value.expenseCodes.map((code, index) => (
          <LabelledInput
            key={index}
            id={`code-expense-${index + 1}`}
            label={<>Expense code {index + 1}</>}
            className="sm:w-36"
            value={code}
            onValue={(next) => set({ expenseCodes: value.expenseCodes.with(index, next) })}
          />
        ))}
      </Row>
    ),
  },
  delivery_code: deliveryPrice,
  zone: deliveryPrice,
};

export function buildAttributes(
  kind: ReferenceCodeKind,
  draft: AttributeDraft,
): { readonly attributes?: Attributes } | { readonly error: string } {
  const attributes = attributeKinds[kind]?.build(draft);
  if (attributes === undefined) return {};
  if (typeof attributes === "string") return { error: attributes };
  // The server checks the same schema; this catches anything the checks above missed.
  const decoded = Schema.decodeUnknownExit(referenceAttributesSchema(kind))(attributes, {
    onExcessProperty: "error",
  });
  return Exit.isSuccess(decoded) ? { attributes } : { error: "Check the values and try again." };
}

/** An attribute of a kind the form doesn't know: "Some name: yes". */
const describeOther = ([key, value]: [string, unknown]) => {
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
};

export function describeAttributes(kind: ReferenceCodeKind, attributes: Attributes): string {
  const words =
    attributeKinds[kind]?.describe(attributes) ?? Object.entries(attributes).map(describeOther);
  return words.filter(Boolean).join(" · ") || "—";
}

export function AttributeFields({
  kind,
  value,
  onChange,
}: {
  readonly kind: ReferenceCodeKind;
  readonly value: AttributeDraft;
  readonly onChange: (value: AttributeDraft) => void;
}) {
  return attributeKinds[kind]?.fields({
    value,
    set: (patch) => onChange({ ...value, ...patch }),
  });
}

/** Boxes side by side, and what they mean beside them. */
function Row({ note, children }: { readonly note?: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
      {children}
      {note !== undefined && <p className="text-muted-foreground text-sm sm:pb-2">{note}</p>}
    </div>
  );
}

function TextBox({
  value,
  set,
  name,
  ...input
}: Form & { readonly name: TextName } & Omit<
    ComponentProps<typeof LabelledInput>,
    "value" | "onValue"
  >) {
  return <LabelledInput {...input} value={value[name]} onValue={(text) => set({ [name]: text })} />;
}

const NumberBox = (props: ComponentProps<typeof TextBox>) => (
  <TextBox className="sm:w-36" inputMode="decimal" {...props} />
);

function FlagBox({
  value,
  set,
  name,
  id,
  label,
  hint,
}: Form & {
  readonly name: FlagName;
  readonly id: string;
  readonly label: string;
  readonly hint: string;
}) {
  return (
    <div className="flex items-start gap-2 sm:pb-2">
      <Checkbox
        id={id}
        checked={value[name]}
        onCheckedChange={(next) => set({ [name]: next === true })}
      />
      <div className="grid gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-muted-foreground text-xs">{hint}</span>
      </div>
    </div>
  );
}

const unitCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "unit" });
const locationCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "location" });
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

interface CodeBoxProps extends Form {
  readonly name: TextName;
  readonly id: string;
  readonly atom: typeof locationCodesAtom;
  readonly none: string;
}

function CodeBox({
  label,
  className,
  ...choice
}: CodeBoxProps & { readonly label: string; readonly className: string }) {
  const { id, atom, name, value } = choice;
  const shown = atom === unitCodesAtom ? unitChoice(value[name]) : value[name];
  return (
    <Labelled id={id} label={label} className={className}>
      <ClientOnly fallback={<Input id={id} disabled value={shown} />}>
        <CodeSelect {...choice} />
      </ClientOnly>
    </Labelled>
  );
}

const NO_CODE = "__none";

function CodeSelect({ id, atom, none, name, value: draft, set }: CodeBoxProps) {
  const value = draft[name];
  const listed = AsyncResult.getOrElse(useAtomValue(atom), () => []);
  const ofUnits = atom === unitCodesAtom;
  const codes = ofUnits ? unitsOnce(listed, value) : listed;
  const nameOf = (c: { readonly code: string; readonly description?: string }) =>
    ofUnits ? unitChoice(c) : c.description ? `${c.code} · ${c.description}` : c.code;
  const known = codes.some((c) => c.code === value);
  return (
    <Choice
      value={value === "" ? NO_CODE : value}
      onChange={(next) => set({ [name]: next === NO_CODE ? "" : next })}
      options={[
        [NO_CODE, none],
        value !== "" && !known && [value, nameOf({ code: value })],
        ...codes.map((c) => [c.code, nameOf(c)] as const),
      ]}
      id={id}
      className="w-full"
    />
  );
}

function QuoteCharges({ value: { quoteCharges }, set }: Form) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">One-time charges of a quote</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {quoteChargeKinds.map((kind) => (
          <div key={kind} className="flex items-center gap-2">
            <Checkbox
              id={`code-quote-${kind}`}
              checked={quoteCharges.includes(kind)}
              onCheckedChange={(next) =>
                set({
                  quoteCharges: quoteChargeKinds.filter((k) =>
                    k === kind ? next === true : quoteCharges.includes(k),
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
  );
}

const taxPartBoxes = [
  { name: "name", id: "name", label: "name", className: "sm:w-32" },
  { name: "ratePct", id: "rate", label: "rate (%)", className: "sm:w-28", inputMode: "decimal" },
  {
    name: "registrationNo",
    id: "registration",
    label: "registration no.",
    className: "sm:w-64",
  },
] as const;

function taxFields(form: Form) {
  const { value, set } = form;
  const { components } = value;
  const split = components.length > 0;
  return (
    <div className="grid gap-4">
      <Row>
        <LabelledInput
          id="code-rate"
          label="Rate (%)"
          className="sm:w-32"
          inputMode="decimal"
          disabled={split}
          value={split ? formatRate(sumOf(components)) : value.ratePct}
          onValue={(ratePct) => set({ ratePct })}
        />
        {!split && (
          <TextBox
            {...form}
            name="registrationNo"
            id="code-registration"
            label="Registration no."
            className="sm:w-64"
          />
        )}
        {components.length < 3 && (
          <Button
            variant="outline"
            onClick={() => set({ components: [...components, each(taxPartNames, () => "")] })}
          >
            <PlusIcon />
            {split ? "Add a part" : "Split into parts"}
          </Button>
        )}
      </Row>
      {split && (
        <div className="grid gap-3">
          <p className="text-muted-foreground text-sm">
            Invoices print each part on its own line; the rate is their total.
          </p>
          {components.map((part, index) => {
            const n = index + 1;
            return (
              <div key={index} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                {taxPartBoxes.map(({ name, id, label, ...box }) => (
                  <LabelledInput
                    {...box}
                    key={name}
                    id={`code-part-${n}-${id}`}
                    label={`Part ${n} ${label}`}
                    placeholder={name === "name" ? ["GST", "PST", "HST"][index] : undefined}
                    value={part[name]}
                    onValue={(text) =>
                      set({ components: components.with(index, { ...part, [name]: text }) })
                    }
                  />
                ))}
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove part ${n}`}
                  onClick={() => set({ components: components.toSpliced(index, 1) })}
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
