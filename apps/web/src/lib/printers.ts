import { useState } from "react";

/**
 * The printer a device prints each kind of paper to (Trello cards 102 and 103), remembered in
 * the browser: on a machine's tablet that is the machine's printer, in the office the user's
 * own. A web page can't choose the printer itself, so the print pages name it beside Print as
 * a reminder of what to pick in the print window; a tablet set up for kiosk printing prints
 * straight to its default printer (skills/rl-one, Shop floor).
 */
export type PrinterUse = "jobSheet" | "tag";

export const PRINTER_USE_LABEL: Record<PrinterUse, string> = {
  jobSheet: "job sheets",
  tag: "production tags",
};

const key = (use: PrinterUse) => `rl-one:printer:${use}`;

/** Storage can be blocked, so every access may fail. */
const attempt = <A>(f: () => A): A | null => {
  try {
    return f();
  } catch {
    return null;
  }
};

export const preferredPrinter = (use: PrinterUse): string | null =>
  attempt(() => localStorage.getItem(key(use)))?.trim() || null;

export const setPreferredPrinter = (use: PrinterUse, name: string | null) =>
  attempt(() =>
    name?.trim() ? localStorage.setItem(key(use), name.trim()) : localStorage.removeItem(key(use)),
  );

/** The device's printer for `use`, and a setter that remembers it. */
export const usePreferredPrinter = (use: PrinterUse) => {
  const [name, setName] = useState(() => preferredPrinter(use));
  return [
    name,
    (next: string | null) => {
      setPreferredPrinter(use, next);
      setName(preferredPrinter(use));
    },
  ] as const;
};
