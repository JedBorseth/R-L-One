import type { SalesOrder, SalesOrderLine } from "@rl-one/domain";
import { InfoIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useId } from "react";
import type { DialogProps } from "@/components/dialog-parts";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

/** What the order dialogs share. */

export interface OrderDialogProps extends DialogProps {
  readonly order: SalesOrder;
}
export interface LineDialogProps extends DialogProps {
  readonly line: SalesOrderLine;
}

/** `words` starting with a capital, to be a sentence. */
export const capital = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** One choice of a `RadioGroup` with its name beside it. */
export function RadioRow({
  className,
  boxClass,
  labelClass,
  children,
  ...item
}: { readonly boxClass?: string; readonly labelClass?: string } & Omit<
  ComponentProps<typeof RadioGroupItem>,
  "id"
>) {
  const id = useId();
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <RadioGroupItem id={id} className={boxClass} {...item} />
      <Label htmlFor={id} className={labelClass}>
        {children}
      </Label>
    </div>
  );
}

/** A tick box with a line on what it does under its name, which pressing doesn't tick it. */
export function TickWithHint({
  label,
  hint,
  checked,
  onChange,
}: {
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox id={id} checked={checked} onCheckedChange={(ticked) => onChange(ticked === true)} />
      <div className="grid gap-0.5">
        <Label htmlFor={id} className="font-normal">
          {label}
        </Label>
        {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
      </div>
    </div>
  );
}

/** A shaded box of a dialog, `name`d for a screen reader, its `title` on top. */
export function ShadedBox({
  name,
  title = name,
  children,
}: {
  readonly name: string;
  readonly title?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="bg-muted/40 grid gap-2.5 rounded-lg border px-4 py-3">
      <legend className="sr-only">{name}</legend>
      <div className="text-sm font-medium">{title}</div>
      {children}
    </fieldset>
  );
}

/** A small line with an "i" before it. */
export const InfoLine = ({ children }: { readonly children: ReactNode }) => (
  <p className="text-muted-foreground flex gap-1.5 text-xs">
    <InfoIcon className="mt-px size-3.5 shrink-0" />
    {children}
  </p>
);
