import { cn } from "@/lib/utils";

/**
 * The tick beside a plate, die or tooling charge whose cost isn't known yet: the quote prints
 * "to be confirmed" in place of an amount, and converting asks for it.
 */
export function ToConfirm({
  what,
  checked,
  onChange,
  className,
}: {
  /** What is to be confirmed, for the tick's name: "Plates". */
  readonly what: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly className?: string | undefined;
}) {
  return (
    <label
      title="The quote prints “to be confirmed” in place of an amount. Nothing is billed until you enter it."
      className={cn(
        "text-muted-foreground inline-flex items-center gap-1.5 text-xs whitespace-nowrap",
        className,
      )}
    >
      <input
        type="checkbox"
        aria-label={`${what} to be confirmed`}
        className="accent-foreground size-3.5"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      To be confirmed
    </label>
  );
}

/** A value with its `toConfirm` flag set or taken off (left out, so it saves as it was). */
export const withToConfirm = <T extends { readonly toConfirm?: true }>(
  value: T,
  on: boolean,
): T => {
  const { toConfirm: _, ...rest } = value;
  return { ...rest, ...(on ? { toConfirm: true as const } : {}) } as T;
};
