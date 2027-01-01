import * as React from "react";
import { DateBox } from "@/components/ui/date-box";
import { answering, PlainInput, type Problems } from "@/components/ui/plain-input";

const split = (value: string) => ({ day: value.slice(0, 10), time: value.slice(11, 16) });
const join = ({ day, time }: { readonly day: string; readonly time: string }) =>
  day === "" || time === "" ? "" : `${day}T${time}`;

/**
 * A moment: `<Input type="datetime-local">`, as a date box and a time box, because the date in the
 * browser's own one misreads what is typed as its date box does (`date-box.tsx`). The label is the
 * date's. The screen hears "2027-01-15T14:05", or "" while either half is empty.
 */
export function DateTimeBox({
  value,
  min,
  max,
  onChange,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "onBlur" | "onKeyDown"> & Problems) {
  const held = String(value ?? "");
  // Kept apart, so that emptying one half doesn't lose the other.
  const [parts, setParts] = React.useState({ ...split(held), given: held });
  const now = held === parts.given ? parts : { ...split(held), given: held };
  const lowest = split(String(min ?? ""));
  const highest = split(String(max ?? ""));

  const change = (
    event: React.ChangeEvent<HTMLInputElement>,
    half: { readonly day: string } | { readonly time: string },
  ) => {
    const next = { ...now, ...half };
    const given = join(next);
    setParts({ ...next, given });
    const box = answering(event.currentTarget, { value: given });
    onChange?.(answering(event, { target: box, currentTarget: box }));
  };

  return (
    <div className="flex gap-2">
      <DateBox
        {...props}
        className={className}
        value={now.day}
        min={lowest.day || undefined}
        max={highest.day || undefined}
        onChange={(event) => change(event, { day: event.currentTarget.value })}
      />
      <PlainInput
        type="time"
        aria-label="At what time"
        className="w-36 shrink-0"
        disabled={props.disabled}
        readOnly={props.readOnly}
        required={props.required}
        value={now.time}
        min={now.day === lowest.day ? lowest.time : undefined}
        max={now.day === highest.day ? highest.time : undefined}
        onChange={(event) => change(event, { time: event.currentTarget.value })}
      />
    </div>
  );
}
