import {
  type AnyFieldMeta,
  createFormHook,
  createFormHookContexts,
  useStore,
} from "@tanstack/react-form";
import { Loader2Icon } from "lucide-react";
import { type ComponentProps, type ReactNode, useCallback, useState } from "react";
import { Choice } from "@/components/choice";
import { KeepOpen } from "@/components/confirm";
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
import { Textarea } from "@/components/ui/textarea";
import { afterPress } from "@/lib/after-press";
import { firstBox, firstUnpicked } from "@/lib/long-form";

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

interface Named {
  readonly label: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly className?: string | undefined;
}

export function FieldShell({
  label,
  description,
  children,
  className,
  unread = null,
}: Named & { readonly children: ReactNode; readonly unread?: Unread | null }) {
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

/** A field's own props: its name, and those of its box that the form doesn't keep. */
type Boxed<Props> = Named & Omit<Props, "value" | "onChange" | "onBlur" | "id" | "name">;

/** The field a component is in, and what every box that holds one is given. */
const useBox = <T,>(unread: Unread | null = null) => {
  const field = useFieldContext<T>();
  const box = {
    id: field.name,
    name: field.name,
    value: field.state.value ?? ("" as const),
    onBlur: () => afterPress(field.handleBlur),
    "aria-invalid": messagesOf(field.state.meta, unread).length > 0 || undefined,
  };
  return { field, box };
};

/** What a field that may be a price takes of `PriceInput`. */
type Priced = Partial<Pick<ComponentProps<typeof PriceInput>, "twin" | "decimals">>;

function TextField({
  label,
  description,
  className,
  transform,
  twin = null,
  ...input
}: Boxed<ComponentProps<typeof Input>> &
  Priced & {
    /** Applied to every keystroke, e.g. upper-casing account codes. */
    readonly transform?: (value: string) => string;
  }) {
  const [unread, setUnread] = useUnread();
  const { field, box } = useBox<string>(unread);
  return (
    <FieldShell label={label} description={description} className={className} unread={unread}>
      <PriceInput
        twin={twin}
        {...box}
        onChange={(e) => field.handleChange(transform ? transform(e.target.value) : e.target.value)}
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
}: Boxed<ComponentProps<typeof StaffInput>>) {
  const { field, box } = useBox<string>();
  return (
    <FieldShell label={label} description={description} className={className}>
      <StaffInput {...box} onChange={field.handleChange} {...input} />
    </FieldShell>
  );
}

function NumberField({
  label,
  description,
  className,
  twin = null,
  ...input
}: Omit<Boxed<ComponentProps<typeof Input>>, "type"> & Priced) {
  const [unread, setUnread] = useUnread();
  const { field, box } = useBox<number | undefined>(unread);
  return (
    <FieldShell label={label} description={description} className={className} unread={unread}>
      <PriceInput
        twin={twin}
        {...box}
        type="number"
        inputMode="decimal"
        onChange={(e) =>
          field.handleChange(e.target.value === "" ? undefined : e.target.valueAsNumber)
        }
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
}: Boxed<ComponentProps<typeof Textarea>>) {
  const { field, box } = useBox<string>();
  return (
    <FieldShell label={label} description={description} className={className}>
      <Textarea {...box} onChange={(e) => field.handleChange(e.target.value)} {...input} />
    </FieldShell>
  );
}

function SelectField({
  label,
  description,
  className,
  options,
  ...choice
}: Named & {
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
} & Pick<ComponentProps<typeof Choice>, "placeholder" | "none" | "disabled">) {
  const { field, box } = useBox<string>();
  return (
    <FieldShell label={label} description={description} className={className}>
      <Choice
        id={box.id}
        value={box.value}
        aria-invalid={box["aria-invalid"]}
        className="w-full"
        options={options.map((o) => [o.value, o.label] as const)}
        onChange={(v) => {
          field.handleChange(v);
          field.handleBlur();
        }}
        {...choice}
      />
    </FieldShell>
  );
}

/** A yes/no setting: a checkbox with its label beside it. */
function CheckboxField({
  label,
  description,
  className,
  unset = false,
}: Named & {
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

/** How a field that needs something says so: its box, or the `Field` round a picker of its own. */
const WRONG = '[aria-invalid="true"], [data-invalid="true"]';

/**
 * The box to start with, of a form with `count` fields that need something: the first that says so,
 * or a drop-down with nothing picked before it, when one of them can't say so itself.
 */
const firstWrong = (area: HTMLElement, count: number): HTMLElement | undefined => {
  const marked = [
    ...new Set([...area.querySelectorAll<HTMLElement>(WRONG)].flatMap((el) => firstBox(el) ?? [])),
  ];
  const [first] = marked;
  const unpicked = marked.length < count ? firstUnpicked(area) : undefined;
  if (first === undefined || unpicked === undefined) return first ?? unpicked;
  return unpicked.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING
    ? unpicked
    : first;
};

/** The fields that need something. */
const wrongIn = (fields: Record<string, AnyFieldMeta>) =>
  Object.values(fields).filter((f) => errorMessages(f.errors).length > 0);

/**
 * Beside a greyed-out save button: what is still needed. A box left alone says nothing itself
 * yet, and one that does may be out of sight, so pressing this marks them all and goes to the
 * first.
 */
function WhyNot() {
  const form = useFormContext();
  const why = useStore(form.store, (s) => {
    const wrong = wrongIn(s.fieldMeta);
    if (wrong.length === 0) return null;
    return wrong.every((f) => f.isTouched)
      ? "Something needs fixing"
      : "Something is still missing";
  });
  if (why === null) return null;
  return (
    <button
      type="button"
      data-why-not={why}
      className="text-muted-foreground hover:text-foreground self-center text-xs underline underline-offset-2"
      onClick={(event) => {
        const area = event.currentTarget.closest("form") ?? document.body;
        const count = wrongIn(form.store.state.fieldMeta).length;
        // Marks every box as visited, so each says what it wants.
        for (const name of Object.keys(form.store.state.fieldMeta)) {
          form.setFieldMeta(name as never, (meta) => ({ ...meta, isTouched: true }));
        }
        requestAnimationFrame(() => {
          const box = firstWrong(area, count);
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
