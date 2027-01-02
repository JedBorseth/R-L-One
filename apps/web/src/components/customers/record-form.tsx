import { regionCountryMismatch } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Schema from "effect/Schema";
import { type ComponentProps, type ComponentType, type ReactNode, useState } from "react";
import { DialogButtons } from "@/components/dialog-parts";
import { useAppForm, useFormContext } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { RegionField, regionCheck } from "@/components/region-field";
import { useSharedForm } from "@/components/shared-edit";
import { NO_CODE } from "./code-choices";

/** What the customer, supplier, contact, address and task forms are made of. */

type AppForm = ReturnType<typeof useAppForm>;
type Kit = Parameters<Parameters<AppForm["AppField"]>[0]["children"]>[0];

/** The names of a form's fields that hold a `T`. */
type Named<V, T> = { [K in keyof V]-?: V[K] extends T ? K : never }[keyof V] & string;

export interface Checked<V> {
  readonly value: string;
  readonly fieldApi: { readonly form: { getFieldValue: <K extends keyof V>(name: K) => V[K] } };
}

interface FieldRules<V> {
  readonly validators?: {
    readonly onChangeListenTo?: ReadonlyArray<keyof V>;
    readonly onChange?: (field: Checked<V>) => string | undefined;
    readonly onSubmit?: (field: Checked<V>) => string | undefined;
  };
  readonly listeners?: {
    readonly onChange?: (field: { readonly value: string }) => void;
    readonly onBlur?: () => void;
  };
}

interface FieldProps {
  readonly name: string;
  readonly validators?: unknown;
  readonly listeners?: unknown;
}

interface LooseForm {
  readonly store: AppForm["store"];
  readonly setFieldValue: (name: string, value: unknown) => void;
  readonly AppField: ComponentType<FieldProps & { readonly children: (field: Kit) => ReactNode }>;
}

/** The form being drawn, its fields' names and values unchecked. */
export const useForm = () => useFormContext() as unknown as LooseForm;

/** What a text field of the form being drawn holds. */
export const useValue = (name: string): string =>
  useStore(useForm().store, (s) => (s.values as Record<string, string>)[name] ?? "");

type BoxKind =
  | "TextField"
  | "TextareaField"
  | "SelectField"
  | "CheckboxField"
  | "StaffField"
  | "NumberField";

const boxOf = (kind: BoxKind) =>
  function FormBox({
    name,
    validators,
    listeners,
    hint,
    ...props
  }: FieldProps & { readonly hint?: (value: unknown) => ReactNode; readonly label: ReactNode }) {
    const { AppField } = useForm();
    return (
      <AppField
        name={name}
        {...(validators === undefined ? {} : { validators })}
        {...(listeners === undefined ? {} : { listeners })}
      >
        {(field) => {
          const Field = field[kind] as ComponentType<{ readonly label: ReactNode }>;
          return <Field {...props} {...(hint && { description: hint(field.state.value) })} />;
        }}
      </AppField>
    );
  };

const boxes = {
  Text: boxOf("TextField"),
  Area: boxOf("TextareaField"),
  Select: boxOf("SelectField"),
  Tick: boxOf("CheckboxField"),
  Staff: boxOf("StaffField"),
  Amount: boxOf("NumberField"),
  Box: ({ children, ...field }: FieldProps & { readonly children: ReactNode }) => {
    const { AppField } = useForm();
    return <AppField {...field}>{() => children}</AppField>;
  },
};

type BoxProps<V, T, F extends BoxKind> = {
  readonly name: Named<V, T>;
  /** The line under it, when that depends on what it holds. */
  readonly hint?: (value: string) => ReactNode;
} & FieldRules<V> &
  Parameters<Kit[F]>[0];

/**
 * The fields of a form holding `V`, by name: `<Text name="city" label="City" />` is
 * `<form.AppField name="city">{(f) => <f.TextField label="City" />}</form.AppField>`. They find
 * the form they are drawn in (`form.AppForm`, `DialogForm`). `Box` is a field drawn some other way.
 * `texts` is what every `Text` is given.
 */
export const boxesFor = <V,>(texts?: { readonly autoComplete: "off" }) =>
  ({
    ...boxes,
    Text: (props: Parameters<typeof boxes.Text>[0]) => <boxes.Text {...texts} {...props} />,
  }) as unknown as {
    readonly Text: (props: BoxProps<V, string, "TextField">) => ReactNode;
    readonly Area: (props: BoxProps<V, string, "TextareaField">) => ReactNode;
    readonly Select: (props: BoxProps<V, string, "SelectField">) => ReactNode;
    readonly Tick: (props: BoxProps<V, boolean | undefined, "CheckboxField">) => ReactNode;
    readonly Staff: (props: BoxProps<V, string, "StaffField">) => ReactNode;
    readonly Amount: (props: BoxProps<V, number | undefined, "NumberField">) => ReactNode;
    readonly Box: (
      props: { readonly name: keyof V & string; readonly children: ReactNode } & FieldRules<V>,
    ) => ReactNode;
  };

/** An address's province or state, which sets the form's country and is doubted by its postcode. */
export function RegionBox({ label }: { readonly label?: string }) {
  const form = useForm();
  const country = useValue("country");
  const postcode = useValue("postcode");
  return (
    <boxes.Box name="region" validators={regionCheck("country")}>
      <RegionField
        {...(label === undefined ? {} : { label })}
        country={country}
        onCountry={(next) => form.setFieldValue("country", next)}
        postcode={postcode}
      />
    </boxes.Box>
  );
}

/** A country field's check against the form's province, which is run again as that changes. */
export const countryCheck = (
  mismatch: (region: string, country: string) => string | null = regionCountryMismatch,
) => {
  const check = ({ value, fieldApi }: Checked<{ readonly region: string }>) =>
    mismatch(fieldApi.form.getFieldValue("region"), value) ?? undefined;
  return { onChangeListenTo: ["region"] as const, onChange: check, onSubmit: check };
};

export const OptionalEmail = Schema.String.check(
  Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email" }),
);

/** Street lines, one per row. */
export const AddressText = Schema.String.check(
  Schema.makeFilter((text: string) => linesOf(text).length <= 4, { message: "At most 4 lines" }),
);

/** The lines of a box with one thing per row. */
export const linesOf = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

export const upperCase = (text: string) => text.toUpperCase();

/** A drop-down's choices, each value with its label. */
export const choicesOf = (labels: Readonly<Record<string, string>>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

/** A form's values with no spaces round its texts. */
export const trimmed = <V extends object>(values: V) =>
  Object.fromEntries(
    Object.entries(values).map(([key, v]) => [key, typeof v === "string" ? v.trim() : v]),
  ) as V;

/** A field holding a code picked from a drop-down, or `NO_CODE`. */
export const CodeChoice = Schema.String.annotate({ description: "A code, or none" });

/** `trimmed`, a code not picked as null. */
export const picked = <V extends object>(values: V) =>
  Object.fromEntries(
    Object.entries(trimmed(values)).map(([key, v]) => [key, v === NO_CODE ? null : v]),
  ) as { [K in keyof V]: V[K] extends string ? V[K] | null : V[K] };

/** What was filled in, or ticked. */
export const filled = <V extends object>(values: V) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value)) as Partial<V>;

/** The fields of `V` a record `R` doesn't hold as they are, which its form has to be given. */
type Made<V, R> = {
  readonly [K in keyof V as K extends keyof R
    ? R[K] extends V[K]
      ? never
      : [R[K], string] extends [string | null, V[K]]
        ? never
        : K
    : K]: V[K];
};

/**
 * A form's values from a record: the fields called the same in both, empty or unticked while there is
 * no record, and `made`, those the form holds another way.
 */
export const valuesFrom = <F extends Schema.Struct.Fields, R extends object>(
  form: Schema.Struct<F>,
  record: R | undefined,
  made: Made<Schema.Struct<F>["Type"], R> & Partial<Schema.Struct<F>["Type"]>,
) =>
  ({
    ...Object.fromEntries(
      Object.entries(form.fields).map(([key, field]) => [
        key,
        record?.[key as keyof R] ??
          (field === CodeChoice ? NO_CODE : field.ast._tag === "Boolean" ? false : ""),
      ]),
    ),
    ...made,
  }) as Schema.Struct<F>["Type"];

/** A dialog's form: its fields, why its save was refused, and its buttons. */
export function DialogForm({
  form,
  notice,
  error,
  foot,
  onCancel,
  save,
  disabled,
  children,
}: {
  readonly form: Pick<AppForm, "AppForm" | "SubmitButton"> & { handleSubmit: () => unknown };
  readonly notice?: ReactNode;
  readonly error: string | null;
  /** Said just above the buttons. */
  readonly foot?: ReactNode;
  readonly onCancel: () => void;
  readonly save: ReactNode;
  readonly disabled?: boolean | undefined;
  readonly children: ReactNode;
}) {
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // The dialog can sit inside another form (converting a quote, entering an order).
        e.stopPropagation();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <form.AppForm>
        {children}
        {notice}
        <Refusal message={error} plain />
        {foot}
        <DialogButtons onCancel={onCancel}>
          <form.SubmitButton disabled={disabled}>{save}</form.SubmitButton>
        </DialogButtons>
      </form.AppForm>
    </form>
  );
}

/**
 * The form that adds a record, or changes `record`, which somebody else may be changing too
 * (`useSharedForm`). `onSave` sends it, with `error` saying why the last one was refused.
 */
export function RecordForm<R extends object, V extends object>({
  record,
  valuesOf,
  schema,
  names,
  onSave,
  onSaved,
  ...shell
}: {
  readonly record: R | undefined;
  readonly valuesOf: (record: R | undefined) => V;
  readonly schema: Schema.Codec<V, V>;
  readonly names?: { readonly [K in keyof V]?: string };
  readonly onSave: (
    value: V,
    shared: Pick<ReturnType<typeof useSharedForm<R, V>>, "changes" | "base">,
  ) => Promise<{ readonly value: R } | undefined>;
  readonly onSaved: (record: R) => void;
} & Omit<ComponentProps<typeof DialogForm>, "form" | "notice">) {
  const [defaultValues] = useState(() => valuesOf(record));
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(schema) },
    onSubmit: async ({ value }) => {
      const saved = await onSave(value, shared);
      if (saved) onSaved(saved.value);
      else shared.refused();
    },
  });
  const shared = useSharedForm<R, V>(form, { record, valuesOf, ...(names && { names }) });
  return <DialogForm form={form} notice={shared.notice} {...shell} />;
}
