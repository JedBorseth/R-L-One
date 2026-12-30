import type * as React from "react";
import { cn } from "@/lib/utils";

/** Sets an input's value as typing would, so React's `onChange` sees it. */
export const typeInto = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

/**
 * A date box takes "26" for the year as the year 26, and every screen then shows it as 2026.
 * Leaving the box, or Enter in it, makes it the year meant.
 */
const fixYear = (input: HTMLInputElement) => {
  const short = /^00(\d\d-\d\d-\d\d)$/.exec(input.value);
  if (short) typeInto(input, `20${short[1]}`);
};

function Input({ className, type, onBlur, onKeyDown, ...props }: React.ComponentProps<"input">) {
  const isDate = type === "date";
  return (
    <input
      type={type}
      onBlur={(event) => {
        if (isDate) fixYear(event.currentTarget);
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        if (isDate && event.key === "Enter") fixYear(event.currentTarget);
        onKeyDown?.(event);
      }}
      data-slot="input"
      className={cn(
        "h-(--control-h) w-full min-w-0 rounded-md border border-input bg-transparent px-(--control-px) py-(--control-py) text-base shadow-xs transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30",
        "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
