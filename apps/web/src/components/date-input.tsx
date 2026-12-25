import { type ComponentProps, useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";

/** A day somebody can mean: while the year is typed the box passes through 0002, 0020 and 0202. */
const isWholeDate = (text: string) => /^[12]\d{3}-\d{2}-\d{2}$/.test(text);

/**
 * A date box whose value lives in the page's address. What is being typed is kept here, so the
 * address catching up never wipes a half-typed date; `onChange` gets whole dates only, and
 * undefined once the box is emptied. `wait` holds a typed date back that many milliseconds
 * (or until Enter, or leaving the box), for a page that starts afresh on each day.
 */
export function DateInput({
  value,
  onChange,
  wait = 0,
  onBlur,
  onKeyDown,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange" | "type"> & {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
  readonly wait?: number;
}) {
  const box = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(value ?? "");
  const pending = useRef<{ readonly timer: number; readonly send: () => void } | null>(null);
  useEffect(() => {
    if (document.activeElement !== box.current) setDraft(value ?? "");
  }, [value]);
  useEffect(() => () => window.clearTimeout(pending.current?.timer), []);

  const flush = () => {
    if (pending.current === null) return;
    window.clearTimeout(pending.current.timer);
    const { send } = pending.current;
    pending.current = null;
    send();
  };
  const take = (next: string | undefined) => {
    window.clearTimeout(pending.current?.timer);
    pending.current = null;
    if (next === value) return;
    if (wait === 0) return onChange(next);
    pending.current = { timer: window.setTimeout(flush, wait), send: () => onChange(next) };
  };

  return (
    <Input
      ref={box}
      type="date"
      value={draft}
      onChange={(event) => {
        const typed = event.target;
        setDraft(typed.value);
        if (isWholeDate(typed.value)) take(typed.value);
        // Empty while part of it is typed is not a cleared box.
        else if (typed.value === "" && !typed.validity.badInput) take(undefined);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") flush();
        onKeyDown?.(event);
      }}
      onBlur={(event) => {
        flush();
        const left = event.currentTarget.value;
        if (
          !isWholeDate(left) &&
          value !== undefined &&
          (left !== "" || event.currentTarget.validity.badInput)
        ) {
          setDraft(value);
        }
        onBlur?.(event);
      }}
      {...props}
    />
  );
}
