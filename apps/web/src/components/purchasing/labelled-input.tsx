import { type ComponentProps, type ReactNode, useId } from "react";
import { Labelled } from "@/components/field-box";
import { Input } from "@/components/ui/input";

/** `Labelled`, tight, round an `Input`, which takes the other props. */
export function LabelledInput({
  label,
  className,
  onValue,
  ...input
}: {
  readonly label: ReactNode;
  /** For the two together. */
  readonly className?: string;
  readonly onValue: (value: string) => void;
} & Omit<ComponentProps<typeof Input>, "id" | "onChange" | "className">) {
  const id = useId();
  return (
    <Labelled tight id={id} label={label} className={className}>
      <Input id={id} onChange={(e) => onValue(e.target.value)} {...input} />
    </Labelled>
  );
}
