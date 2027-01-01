import { type ComponentProps, useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";

/**
 * A date box whose value lives in the page's address. The date typed is kept here, so the
 * address catching up never puts the old one back; `onChange` gets undefined once the box is
 * emptied. `wait` holds a typed date back that many milliseconds (or until Enter, or leaving the
 * box), for a page that starts afresh on each day.
 *
 * It only picks what the page shows, so left half typed it stops no save there
 * (`lib/unread-number.ts`).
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
  const [typed, setTyped] = useState(value ?? "");
  const pending = useRef<{ readonly timer: number; readonly send: () => void } | null>(null);
  useEffect(() => {
    if (document.activeElement !== box.current) setTyped(value ?? "");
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
      data-shows-only
      value={typed}
      onChange={(event) => {
        const next = event.currentTarget.value;
        setTyped(next);
        take(next === "" ? undefined : next);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") flush();
        onKeyDown?.(event);
      }}
      onBlur={(event) => {
        flush();
        // A page that is always on some day keeps it when the box is emptied.
        if (typed === "") setTyped(value ?? "");
        onBlur?.(event);
      }}
      {...props}
    />
  );
}
