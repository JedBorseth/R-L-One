import { type ComponentProps, type ReactNode, useId } from "react";
import { Labelled } from "@/components/field-box";
import { Input } from "@/components/ui/input";

/** `Labelled`, tight unless told, round an `Input`, which takes the other props; `children` go under it. */
export function LabelledInput({
  label,
  tight = true,
  className,
  inputClass,
  onValue,
  children,
  ...input
}: {
  readonly label: ReactNode;
  readonly tight?: boolean;
  readonly className?: string;
  readonly inputClass?: string;
  readonly onValue: (value: string) => void;
} & Omit<ComponentProps<typeof Input>, "id" | "onChange" | "className">) {
  const id = useId();
  return (
    <Labelled tight={tight} id={id} label={label} className={className}>
      <Input id={id} className={inputClass} onChange={(e) => onValue(e.target.value)} {...input} />
      {children}
    </Labelled>
  );
}
