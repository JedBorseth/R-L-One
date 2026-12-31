import { type ComponentProps, useId } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** How close to its limit a field says how much is left. */
const NEAR = 50;

/**
 * A text field with a limit that says so: how many characters are used once it is nearly full, and
 * a warning when it is full, since the browser cuts what is typed or pasted past `maxLength`
 * without a word. For text that prints for a customer or the plant.
 */
export function CountedInput({
  value,
  maxLength,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "maxLength"> & {
  readonly value: string;
  readonly maxLength: number;
}) {
  const id = useId();
  const near = value.length > maxLength - NEAR;
  const full = value.length >= maxLength;
  return (
    <>
      <Input
        {...props}
        value={value}
        maxLength={maxLength}
        aria-describedby={near ? id : props["aria-describedby"]}
      />
      {near && (
        <p
          id={id}
          role="status"
          className={cn("text-xs", full ? "text-warning-ink font-medium" : "text-muted-foreground")}
        >
          {full
            ? `Full at ${maxLength} characters: anything past that is cut off. Check how it ends.`
            : `${value.length} of ${maxLength} characters`}
        </p>
      )}
    </>
  );
}
