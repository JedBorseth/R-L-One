import type { ReferenceCode } from "@rl-one/domain";
import { AlertCircleIcon, XIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Pieces sized for a thumb in a glove: nothing here is under 48 px tall. */

export const bigButton =
  "h-16 rounded-xl px-6 text-lg font-semibold [&_svg:not([class*='size-'])]:size-6";

/** One choice out of a short list, as buttons; pressing the chosen one clears it. */
export function ChoiceButtons({
  label,
  codes,
  value,
  onChange,
}: {
  readonly label: string;
  readonly codes: ReadonlyArray<ReferenceCode>;
  readonly value: string | null;
  readonly onChange: (code: string | null) => void;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-base font-medium">{label}</legend>
      <div className="grid grid-cols-2 gap-3">
        {codes.map((c) => (
          <Button
            key={c.code}
            type="button"
            variant={value === c.code ? "default" : "outline"}
            aria-pressed={value === c.code}
            className="h-14 rounded-xl text-base whitespace-normal"
            onClick={() => onChange(value === c.code ? null : c.code)}
          >
            {c.description || c.code}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

export function QuantityInput({
  label,
  hint,
  value,
  onChange,
  autoFocus = false,
}: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id} className="text-base">
        {label}
      </Label>
      <Input
        id={id}
        autoFocus={autoFocus}
        autoComplete="off"
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 9))}
        className="h-16 text-3xl font-semibold tabular md:text-3xl"
      />
      {hint && <p className="text-muted-foreground text-sm">{hint}</p>}
    </div>
  );
}

export function Alert({
  children,
  onDismiss,
  className,
}: {
  readonly children: ReactNode;
  readonly onDismiss?: () => void;
  readonly className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "bg-critical-soft text-critical-ink flex items-center gap-3 rounded-xl px-4 py-3 text-base font-medium",
        className,
      )}
    >
      <AlertCircleIcon className="size-5 shrink-0" />
      <span className="flex-1">{children}</span>
      {onDismiss && (
        <Button variant="ghost" className="size-12" aria-label="Dismiss" onClick={onDismiss}>
          <XIcon />
        </Button>
      )}
    </div>
  );
}
