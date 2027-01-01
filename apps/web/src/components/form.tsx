import {
  type AnyFieldMeta,
  createFormHook,
  createFormHookContexts,
  useStore,
} from "@tanstack/react-form";
import { Loader2Icon } from "lucide-react";
import { type ComponentProps, type ReactNode, useCallback, useState } from "react";
import { useSavingDialog } from "@/components/confirm";
import { PriceInput } from "@/components/price-input";
import { StaffInput } from "@/components/staff-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import type { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { afterPress } from "@/lib/after-press";
import type { PriceTwin } from "@/lib/price-twin";

/**
 * TanStack Form bound to the shadcn field components. Every staff form uses `useAppForm`
 * and `<form.AppField name="…">{(field) => <field.TextField label="…" />}</form.AppField>`.
 * Validate with an Effect Schema: `validators: { onChange: Schema.toStandardSchemaV1(S) }`.
 */
export const { fieldContext, formContext, useFieldContext, useFormContext } =
  createFormHookContexts();

/** Field errors are strings or Standard Schema issues; show the messages. */
const errorMessages = (errors: ReadonlyArray<unknown>) =>
  errors
    .map((e) =>
      typeof e === "string"
        ? e
        : e && typeof e === "object" && "message" in e
          ? String((e as { message: unknown }).message)
          : null,
    )
    .filter((m): m is string => !!m);

/** Why what is in a number box can't be read, and whether to say so yet. */
interface Unread {
  readonly problem: string;
  readonly say: boolean;
}

/** What a box can't read comes before what its form asks of the number: "abc" isn't too small. */
const messagesOf = (
  meta: { isTouched: boolean; errors: ReadonlyArray<unknown> },
  unread: Unread | null,
) =>
  unread !== null
    ? unread.say
      ? [unread.problem]
      : []
    : meta.isTouched
      ? errorMessages(meta.errors)
      : [];

/** What a box can't read, for a form that says so itself: the state, and the box's `onProblem`. */
export const useUnread = () => {
  const [unread, setUnread] = useState<Unread | null>(null);
  const onProblem = useCallback(
    (problem: string | null, say: boolean) => setUnread(problem === null ? null : { problem, say }),
    [],
  );
  return [unread, onProblem] as const;
};

export function FieldShell({
  label,
  description,
  children,
  className,
  unread = null,
}: {
  readonly label: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly unread?: Unread | null;
}) {
  const field = useFieldContext<unknown>();
  const messages = messagesOf(field.state.meta, unread);
  const invalid = messages.length > 0;
  return (
    <Field data-invalid={invalid || undefined} className={className}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      {children}
      {description && !invalid && <FieldDescription>{description}</FieldDescription>}
      {invalid && <FieldError>{messages[0]}</FieldError>}
    </Field>
  );
}

function TextField({
  label,
  description,
  className,
  transform,
  twin = null,
  decimals = 4,
  ...input
}: {
  readonly label: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly className?: string | undefined;
  /** A price's second box, in its other currency (`PriceInput`). */
  readonly twin?: PriceTwin | null;
  /** The decimals the price is kept to. */
  readonly decimals?: number;
  /** Applied to every keystroke, e.g. upper-casing account codes. */
  readonly transform?: (value: string) => string;
} & Omit<ComponentProps<typeof Input>, "value" | "onChange" | "onBlur" | "id" | "name">) {
  const field = useFieldContext<string>();
  const [unread, setUnread] = useUnread();
  const invalid = messagesOf(field.state.meta, unread).length > 0;
  return (
    <FieldShell label={label} description={description} className={className} unread={unread}>
      <PriceInput
        twin={twin}
        decimals={decimals}
        id={field.name}
        name={field.name}
        value={field.state.value ?? ""}
        onBlur={() => afterPress(field.handleBlur)}
        onChange={(e) => field.handleChange(transform ? transform(e.target.value) : e.target.value)}
        aria-invalid={invalid || undefined}
        onProblem={setUnread}
        {...input}
      />
    </FieldShell>
  );
}

/** A text field for one of our own people, suggesting the staff who have signed in. */
function StaffField({
  label,
  description,
  className,
  ...input
}: {
  readonly label: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly className?: string | undefined;
} & Omit<ComponentProps<typeof StaffInput>, "value" | "onChange" | "onBlur" | "id" | "name">) {
  const field = useFieldContext<string>();
  const invalid = field.state.meta.isTouched && field.state.meta.errors.length > 0;
  return (
    <FieldShell label={label} description={description} className={className}>
      <StaffInput
        id={field.name}
        name={field.name}
        value={field.state.value ?? ""}
        onBlur={() => afterPress(field.handleBlur)}
        onChange={field.handleChange}
        aria-invalid={invalid || undefined}
        {...input}
      />
    </FieldShell>
  );
}

function NumberField({
  label,
  description,
  className,
  twin = null,
  decimals = 4,
  ...input
}: {
  readonly label: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly className?: string | undefined;
  /** A price's second box, in its other currency (`PriceInput`). */
  readonly twin?: PriceTwin | null;
  /** The decimals the price is kept to. */
  readonly decimals?: number;
} & Omit<ComponentProps<typeof Input>, "value" | "onChange" | "onBlur" | "id" | "name" | "type">) {
  const field = useFieldContext<number | undefined>();
  const [unread, setUnread] = useUnread();
  const invalid = messagesOf(field.state.meta, unread).length > 0;
  return (
    <FieldShell label={label} description={description} className={className} unread={unread}>
      <PriceInput
        twin={twin}
        decimals={decimals}
        id={field.name}
        name={field.name}
        type="number"
        inputMode="decimal"
        value={field.state.value ?? ""}
        onBlur={() => afterPress(field.handleBlur)}
        onChange={(e) =>
          field.handleChange(e.target.value === "" ? undefined : e.target.valueAsNumber)
        }
        aria-invalid={invalid || undefined}
        onProblem={setUnread}
        className="tabular"
        {...input}
      />
    </FieldShell>
  );
}

function TextareaField({
  label,
  description,
  className,
  ...input
}: {
  readonly label: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly className?: string | undefined;
} & Omit<ComponentProps<typeof Textarea>, "value" | "onChange" | "onBlur" | "id" | "name">) {
  const field = useFieldContext<string>();
  return (
    <FieldShell label={label} description={description} className={className}>
      <Textarea
        id={field.name}
        name={field.name}
        value={field.state.value ?? ""}
        onBlur={() => afterPress(field.handleBlur)}
        onChange={(e) => field.handleChange(e.target.value)}
        {...input}
      />
    </FieldShell>
  );
}

function SelectField({
  label,
  description,
  className,
  placeholder,
  options,
  disabled,
}: {
  readonly label: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly className?: string | undefined;
  readonly placeholder?: string;
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  /** Shown but not changeable, for a setting someone else keeps. */
  readonly disabled?: boolean | undefined;
}) {
  const field = useFieldContext<string>();
  return (
    <FieldShell label={label} description={description} className={className}>
      <Select
        disabled={disabled}
        value={field.state.value ?? ""}
        onValueChange={(v) => {
          field.handleChange(v);
          field.handleBlur();
        }}
      >
        <SelectTrigger id={field.name} className="w-full">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FieldShell>
  );
}

/** A yes/no setting: a checkbox with its label beside it. */
function CheckboxField({
  label,
  description,
  className,
  unset = false,
}: {
  readonly label: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly className?: string | undefined;
  /** How the box shows while its value is undefined: a default that follows other fields. */
  readonly unset?: boolean;
}) {
  const field = useFieldContext<boolean | undefined>();
  return (
    <Field orientation="horizontal" className={className}>
      <Checkbox
        id={field.name}
        name={field.name}
        checked={field.state.value ?? unset}
        onCheckedChange={(checked) => {
          field.handleChange(checked === true);
          field.handleBlur();
        }}
      />
      <FieldContent>
        <FieldLabel htmlFor={field.name} className="font-normal">
          {label}
        </FieldLabel>
        {description && <FieldDescription>{description}</FieldDescription>}
      </FieldContent>
    </Field>
  );
}

/** Keeps the dialog the form is in open until its save has answered. */
function KeepOpen({ while: saving }: { readonly while: boolean }) {
  useSavingDialog(saving);
  return null;
}

/**
 * Beside a greyed-out save button: what is still needed. A box left alone says nothing itself
 * yet, and one that does may be out of sight, so pressing this marks them all and goes to the
 * first.
 */
function WhyNot() {
  const form = useFormContext();
  const why = useStore(form.store, (s) => {
    const fields = Object.values(s.fieldMeta as Record<string, AnyFieldMeta>);
    const wrong = fields.filter((f) => errorMessages(f.errors).length > 0);
    const silent = wrong.find((f) => !f.isTouched);
    return wrong.length === 0
      ? null
      : silent
        ? "Something is still missing"
        : "Something needs fixing";
  });
  if (why === null) return null;
  return (
    <button
      type="button"
      className="text-muted-foreground hover:text-foreground self-center text-xs underline underline-offset-2"
      onClick={(event) => {
        const area = event.currentTarget.closest("form") ?? document;
        // Marks every box as visited, so each says what it wants.
        for (const name of Object.keys(form.store.state.fieldMeta)) {
          form.setFieldMeta(name as never, (meta) => ({ ...meta, isTouched: true }));
        }
        requestAnimationFrame(() => {
          const box = area.querySelector<HTMLElement>('[aria-invalid="true"]');
          box?.scrollIntoView({ block: "center" });
          box?.focus();
        });
      }}
    >
      {why}: show me
    </button>
  );
}

function SubmitButton({
  children,
  disabled,
  ...props
}: { readonly children: ReactNode } & Omit<ComponentProps<typeof Button>, "type">) {
  const form = useFormContext();
  return (
    <form.Subscribe selector={(s) => [s.canSubmit, s.isSubmitting] as const}>
      {([canSubmit, isSubmitting]) => (
        <>
          {!canSubmit && !isSubmitting && !disabled && <WhyNot />}
          <Button type="submit" disabled={disabled || !canSubmit || isSubmitting} {...props}>
            <KeepOpen while={isSubmitting} />
            {isSubmitting && <Loader2Icon className="animate-spin" />}
            {children}
          </Button>
        </>
      )}
    </form.Subscribe>
  );
}

export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: {
    TextField,
    StaffField,
    NumberField,
    TextareaField,
    SelectField,
    CheckboxField,
  },
  formComponents: { SubmitButton },
});

/**
 * Whether the user has changed a form from its defaults: feed it to `DialogContent` or
 * `SheetContent`'s `dirty` prop so Escape or a click outside asks before discarding.
 */
export function useFormDirty<
  TState extends { readonly isDirty: boolean; readonly isDefaultValue: boolean },
>(form: { readonly store: Parameters<typeof useStore<TState, boolean>>[0] }): boolean {
  return useStore(form.store, (s) => s.isDirty && !s.isDefaultValue);
}
