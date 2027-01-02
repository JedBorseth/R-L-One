import { StaffEmail } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { type ComponentProps, type ReactNode, useEffect, useId, useState } from "react";
import { Choice } from "@/components/choice";
import { ListHead } from "@/components/data-table/frozen";
import { DateInput } from "@/components/date-input";
import { Labelled } from "@/components/field-box";
import { StaffInput } from "@/components/staff-input";
import { TickBox } from "@/components/tick-box";
import { Input } from "@/components/ui/input";
import { label as labelOf } from "@/lib/format";

/**
 * The row of filter controls above a list. It stays in view as the list scrolls
 * (`data-table/frozen.tsx`) unless `frozen` is false: for controls that are not a list's.
 */
export function FilterBar({
  children,
  frozen = true,
  stackOnPhone = false,
}: {
  children: ReactNode;
  frozen?: boolean;
  /** On a phone, a filter under the other instead of one row that scrolls: for one or two. */
  stackOnPhone?: boolean;
}) {
  const row = (
    <div
      data-slot="filter-bar"
      data-filter-row={stackOnPhone ? undefined : ""}
      className="flex flex-wrap items-end gap-3 compact:items-center compact:gap-x-4 compact:gap-y-1.5"
    >
      {children}
    </div>
  );
  return frozen ? <ListHead>{row}</ListHead> : row;
}

/** A text filter that reports its value after typing pauses, so each keystroke isn't a query. */
export function SearchFilter({
  label,
  value,
  onChange,
  placeholder,
  className = "w-full sm:w-64",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const [last, setLast] = useState(value);
  /** What this box has just reported: it coming back is no news, and more may be typed by then. */
  const [reported, setReported] = useState<string | null>(null);
  if (value !== last) {
    setLast(value);
    setReported(null);
    if (value !== reported) setDraft(value);
  }
  useEffect(() => {
    if (draft === value) return;
    const timer = setTimeout(() => {
      setReported(draft);
      onChange(draft);
    }, 300);
    return () => clearTimeout(timer);
  }, [draft, value, onChange]);
  return (
    <Labelled tight id={id} label={label} className={className}>
      <Input
        id={id}
        value={draft}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
      />
    </Labelled>
  );
}

const isStaffEmail = Schema.is(StaffEmail);

/**
 * A filter on a member of staff by email, suggesting the staff who have signed in. Typing
 * part of a name only narrows the suggestions: the list filters on a whole email, or none.
 */
export function StaffFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  return (
    <Labelled tight id={id} label={label} className="w-full sm:w-64">
      <StaffInput
        id={id}
        fill="email"
        value={draft}
        placeholder="Name or email"
        onChange={(next) => {
          setDraft(next);
          const email = next.trim();
          if (email === "") onChange(undefined);
          else if (isStaffEmail(email)) onChange(email);
        }}
      />
    </Labelled>
  );
}

/** A filter on one of a fixed set of values; "All" clears it. */
export function SelectFilter<T extends string>({
  label,
  value,
  options,
  onChange,
  allLabel = "All",
}: {
  label: string;
  value: T | undefined;
  options: ReadonlyArray<T | readonly [T, string]>;
  onChange: (value: T | undefined) => void;
  allLabel?: string;
}) {
  const id = useId();
  return (
    <Labelled tight id={id} label={label}>
      <Choice
        id={id}
        className="w-44"
        value={value ?? "__all"}
        options={[
          ["__all", allLabel],
          ...options.map((o) => (typeof o === "string" ? ([o, labelOf(o)] as const) : o)),
        ]}
        onChange={(next) => onChange(next === "__all" ? undefined : next)}
      />
    </Labelled>
  );
}

/** A yes/no filter as a checkbox. */
export const CheckboxFilter = (
  props: Required<Pick<ComponentProps<typeof TickBox>, "label" | "checked" | "onChange">>,
) => <TickBox className="h-(--control-h)" {...props} />;

/** A date filter. */
export function DateFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  return (
    <Labelled tight id={id} label={label}>
      <DateInput id={id} className="w-40" value={value} onChange={onChange} />
    </Labelled>
  );
}
