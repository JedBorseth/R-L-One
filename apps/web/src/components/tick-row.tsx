import type { ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

/** A tick box with its words beside it. */
export function TickRow({
  id,
  checked,
  onChange,
  disabled,
  className = "items-center gap-2.5",
  labelClass = "font-normal",
  children,
}: {
  readonly id: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean | undefined;
  readonly className?: string;
  readonly labelClass?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className={`flex ${className}`}>
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(ticked) => onChange(ticked === true)}
      />
      <Label htmlFor={id} className={labelClass}>
        {children}
      </Label>
    </div>
  );
}
