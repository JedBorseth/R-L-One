import { type ComponentProps, type ReactNode, useId } from "react";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

interface Labels {
  readonly label: ReactNode;
  /** The line under the box. */
  readonly hint?: ReactNode;
  /** The box's id; one of its own when left out. */
  readonly id?: string | undefined;
}

/** A box with its name above and a hint below. `children` draws the box with the id it is given. */
export function FieldBox({
  label,
  hint,
  id,
  className,
  children,
}: Labels & {
  readonly className?: string | undefined;
  readonly children: (id: string) => ReactNode;
}) {
  const made = useId();
  return (
    <Field className={className}>
      <FieldLabel htmlFor={id ?? made}>{label}</FieldLabel>
      {children(id ?? made)}
      {hint && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}

/** `FieldBox` round an `Input`, which takes the other props; `onValue` is given what it holds. */
export function InputField({
  label,
  hint,
  id,
  fieldClass,
  onValue,
  ...input
}: Labels & {
  readonly fieldClass?: string | undefined;
  readonly onValue: (value: string) => void;
} & Omit<ComponentProps<typeof Input>, "id" | "onChange">) {
  return (
    <FieldBox label={label} hint={hint} id={id} className={fieldClass}>
      {(box) => <Input id={box} onChange={(e) => onValue(e.target.value)} {...input} />}
    </FieldBox>
  );
}
