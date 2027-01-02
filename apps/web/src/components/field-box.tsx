import { type ComponentProps, type ReactNode, useId } from "react";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface Named {
  readonly label: ReactNode;
  /** The id of the box the label is for. */
  readonly id: string;
  readonly className?: string | undefined;
}

/** A box, or anything else, with its name above; `tight` brings the two closer. */
export function Labelled({
  label,
  id,
  tight = false,
  className,
  children,
}: Named & { readonly tight?: boolean; readonly children: ReactNode }) {
  return (
    <div className={cn("grid", tight ? "gap-1.5" : "gap-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/** `Labelled` the way `FieldGroup` lays its fields out, with a line under the box. */
export function FieldBox({
  label,
  hint,
  id,
  className,
  children,
}: Named & { readonly hint?: ReactNode; readonly children: ReactNode }) {
  return (
    <Field className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {hint !== undefined && <FieldDescription>{hint}</FieldDescription>}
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
}: {
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  /** One is made when left out. */
  readonly id?: string | undefined;
  readonly fieldClass?: string | undefined;
  readonly onValue: (value: string) => void;
} & Omit<ComponentProps<typeof Input>, "id" | "onChange">) {
  const made = useId();
  return (
    <FieldBox label={label} hint={hint} id={id ?? made} className={fieldClass}>
      <Input id={id ?? made} onChange={(e) => onValue(e.target.value)} {...input} />
    </FieldBox>
  );
}
