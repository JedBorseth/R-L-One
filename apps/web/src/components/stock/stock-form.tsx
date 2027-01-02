import { type ComponentProps, type ReactNode, useState } from "react";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { FieldBox } from "@/components/field-box";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { Refusal } from "@/components/refusal";
import { FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { todayIso } from "@/lib/format";
import { STOCK_DATE_HINT } from "./stock-date";

/** A stock dialog that is one form, ruled off from its name above and its buttons below. */
export function StockForm({
  title,
  hint,
  onSave,
  error,
  notice,
  buttons,
  noValidate = false,
  formClass,
  className = "grid gap-5 px-6 py-5",
  children,
  ...foot
}: {
  readonly title: ReactNode;
  readonly hint: ReactNode;
  readonly onSave: () => unknown;
  /** Why the last save was refused. */
  readonly error: string | null;
  /** Under the refusal: what the save asks first (`useSure`). */
  readonly notice?: ReactNode;
  /** More buttons, or a form kit's own in place of `save`. */
  readonly buttons?: ReactNode;
  readonly noValidate?: boolean;
  readonly formClass?: string;
  readonly className?: string;
  readonly children: ReactNode;
} & Pick<
  ComponentProps<typeof DialogButtons>,
  "onCancel" | "save" | "disabled" | "busy" | "before"
>) {
  return (
    <form noValidate={noValidate} className={formClass} onSubmit={submits(onSave)}>
      <DialogHead framed title={title}>
        {hint}
      </DialogHead>
      <div className={className}>
        {children}
        <Refusal message={error} />
        {notice}
      </div>
      <DialogButtons framed {...foot}>
        {buttons}
      </DialogButtons>
    </form>
  );
}

/** What a form holds, by name: `box` for an `InputField`, `pick` for a `Choice`. */
export function useBoxes<V extends object>(start: V | (() => V)) {
  const [values, setValues] = useState(start);
  const put = (changed: Partial<V>) => setValues((now) => ({ ...now, ...changed }));
  const putOne =
    <K extends keyof V>(name: K) =>
    (value: V[K]) =>
      put({ [name]: value } as unknown as Partial<V>);
  return {
    values,
    put,
    box: <K extends keyof V>(name: K) => ({ value: values[name], onValue: putOne(name) }),
    pick: <K extends keyof V>(name: K) => ({ value: values[name], onChange: putOne(name) }),
  };
}

interface Typed {
  readonly id: string;
  readonly value: string;
  readonly onValue: (value: string) => void;
}

/** The day the stock changed. */
export function StockDayField({ id, value, onValue }: Typed) {
  return (
    <FieldBox id={id} label="Date">
      <Input
        id={id}
        type="date"
        className="w-40"
        max={todayIso()}
        value={value}
        onChange={(e) => onValue(e.target.value)}
      />
      <ClosedDateNote date={value} />
      <FieldDescription>{STOCK_DATE_HINT}</FieldDescription>
    </FieldBox>
  );
}

/** Two lines to say why, or anything else worth keeping. */
export function NoteField({
  label,
  placeholder,
  className,
  id,
  value,
  onValue,
}: Typed & {
  readonly label: string;
  readonly placeholder: string;
  readonly className?: string | undefined;
}) {
  return (
    <FieldBox id={id} label={label} className={className}>
      <Textarea
        id={id}
        rows={2}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onValue(e.target.value)}
      />
    </FieldBox>
  );
}
