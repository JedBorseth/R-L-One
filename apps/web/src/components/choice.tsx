import { type ComponentProps, type ReactNode, useId } from "react";
import { FieldBox } from "@/components/field-box";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** A choice: its value and what it says, or the value alone when that is what it says. */
export type Option<T extends string> = T | readonly [value: T, label: ReactNode];
type Maybe<T> = T | false | null | undefined;

/** A select with its choices: everything but these props goes to the trigger (id, size, aria-label). */
export function Choice<T extends string>({
  value,
  onChange,
  options,
  none,
  placeholder = none,
  disabled,
  ...trigger
}: {
  readonly value: T | undefined;
  readonly onChange: (value: T) => void;
  /** In order; a choice that is false or null is left out. */
  readonly options: ReadonlyArray<Maybe<Option<T>>>;
  /** What nothing picked means, for a choice that may stay empty (`Select`). */
  readonly none?: string | undefined;
  readonly placeholder?: string | undefined;
} & Omit<ComponentProps<typeof SelectTrigger>, "value" | "onChange" | "children">) {
  return (
    <Select
      none={none}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(next as T)}
    >
      <SelectTrigger {...trigger}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => {
          if (!option) return null;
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

/** `FieldBox` round a `Choice` of its width, which takes the other props. */
export function ChoiceField<T extends string>({
  label,
  hint,
  fieldClass,
  ...choice
}: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly fieldClass?: string | undefined;
} & Omit<ComponentProps<typeof Choice<T>>, "id">) {
  const id = useId();
  return (
    <FieldBox id={id} label={label} hint={hint} className={fieldClass}>
      <Choice id={id} className="w-full" {...choice} />
    </FieldBox>
  );
}
