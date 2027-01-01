import type { ComponentProps, ReactNode } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** A choice: its value and what it says, or the value alone when that is what it says. */
export type Option<T extends string> = T | readonly [value: T, label: ReactNode];

/** A select with its choices: everything but these props goes to the trigger (id, size, aria-label). */
export function Choice<T extends string>({
  value,
  onChange,
  options,
  placeholder,
  disabled,
  children,
  ...trigger
}: {
  readonly value: T | undefined;
  readonly onChange: (value: T) => void;
  readonly options: ReadonlyArray<Option<T>>;
  readonly placeholder?: string;
  /** Choices that need more than a label, before the others. */
  readonly children?: ReactNode;
} & Omit<ComponentProps<typeof SelectTrigger>, "value" | "onChange" | "children">) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger {...trigger}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {children}
        {options.map((option) => {
          const [key, label] = typeof option === "string" ? [option, option] : option;
          return (
            <SelectItem key={key} value={key}>
              {label}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
