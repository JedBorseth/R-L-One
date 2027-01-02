import { type ComponentProps, type ReactNode, useId } from "react";
import { Labelled } from "@/components/field-box";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** The fields of the set-up dialogs (roll grades, inks, pallet sizes), close to their names. */

interface Named {
  readonly label: string;
  readonly hint?: string;
}

/** `children` is given the id of the box the label is for. */
export function TightField({
  label,
  hint,
  children,
}: Named & { readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <Labelled tight id={id} label={label}>
      {children(id)}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </Labelled>
  );
}

export function TightInput({
  label,
  hint,
  onValue,
  ...input
}: Named & { readonly onValue: (value: string) => void } & Omit<
    ComponentProps<typeof Input>,
    "id" | "onChange"
  >) {
  return (
    <TightField label={label} {...(hint && { hint })}>
      {(id) => (
        <Input id={id} autoComplete="off" onChange={(e) => onValue(e.target.value)} {...input} />
      )}
    </TightField>
  );
}

interface Ticked {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

export function LabelTick({ label, checked, onChange }: Ticked) {
  return (
    <Label className="flex items-center gap-2 font-normal">
      <Checkbox checked={checked} onCheckedChange={(ticked) => onChange(ticked === true)} />
      {label}
    </Label>
  );
}

/** A tick with what it does in a line under its name. */
export function HintedTick({
  id,
  label,
  hint,
  checked,
  onChange,
  className = "gap-2",
}: Ticked & { readonly id?: string; readonly hint: string; readonly className?: string }) {
  const made = useId();
  return (
    <div className={`flex items-start ${className}`}>
      <Checkbox
        id={id ?? made}
        checked={checked}
        onCheckedChange={(ticked) => onChange(ticked === true)}
      />
      <div className="grid gap-0.5">
        <Label htmlFor={id ?? made}>{label}</Label>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
    </div>
  );
}

/** An amount as typed: undefined when blank, NaN when unreadable or below 0. */
export const amountOf = (text: string): number | undefined => {
  const t = text.replace(/[$,]/g, "").trim();
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
};

/** An amount to start a box from: blank for none. */
export const amountText = (n: number | null | undefined) => (n ? String(n) : "");
