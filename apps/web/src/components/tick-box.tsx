import { type ComponentProps, type ReactNode, useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** A tick box with its name beside it and, under that, a `note` on what it does. */
export function TickBox({
  label,
  note,
  className,
  boxClassName,
  labelClassName,
  onChange,
  id: ownId,
  ...box
}: {
  readonly label: ReactNode;
  readonly note?: ReactNode;
  /** For the two together. */
  readonly className?: string;
  readonly boxClassName?: string;
  readonly labelClassName?: string;
  readonly onChange: (ticked: boolean) => void;
} & Pick<
  ComponentProps<typeof Checkbox>,
  "id" | "ref" | "checked" | "disabled" | "aria-label" | "aria-invalid" | "aria-describedby"
>) {
  const madeId = useId();
  const id = ownId ?? madeId;
  return (
    <div className={cn("flex gap-2", note ? "items-start text-sm" : "items-center", className)}>
      <Checkbox
        id={id}
        className={boxClassName}
        onCheckedChange={(ticked) => onChange(ticked === true)}
        {...box}
      />
      <Label htmlFor={id} className={cn("font-normal", note && "block", labelClassName)}>
        {label}
        {note && <span className="text-muted-foreground block text-xs">{note}</span>}
      </Label>
    </div>
  );
}

/** A tick box inside its own label, for one in a notice or a table. */
export function TickLabel({
  className = "text-sm",
  onChange,
  children,
  ...box
}: {
  readonly className?: string;
  readonly onChange: (ticked: boolean) => void;
  readonly children: ReactNode;
} & Pick<
  ComponentProps<typeof Checkbox>,
  "checked" | "disabled" | "aria-label" | "aria-describedby"
>) {
  return (
    <Label className={cn("font-normal", className)}>
      <Checkbox onCheckedChange={(ticked) => onChange(ticked === true)} {...box} />
      {children}
    </Label>
  );
}
