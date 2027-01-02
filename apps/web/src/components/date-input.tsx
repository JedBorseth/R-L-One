import { type ComponentProps, useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";

/**
 * A date box whose value is in the address. What is typed is kept here, so the address catching up
 * never puts the old date back. `wait` holds a typed date back that long (or until Enter, or
 * leaving), for a page that starts afresh on each day. Half typed it stops no save
 * (`lib/unread-number.ts`).
 */
export function DateInput({
  value,
  onChange,
  wait = 0,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange" | "onBlur" | "onKeyDown" | "type"> & {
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
      }}
      onBlur={() => {
        flush();
        // A page always on some day keeps it when the box is emptied.
        if (typed === "") setTyped(value ?? "");
      }}
      {...props}
    />
  );
}
