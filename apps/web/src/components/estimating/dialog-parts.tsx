import { AlertCircleIcon } from "lucide-react";

/** Sentinel for "no value" in a select (Radix selects cannot hold an empty string). */
export const NONE = "_none";

/** The server's refusal, shown above a dialog's buttons. */
export function ServerError({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}

/** Select options for the flutes, keeping `current` when it is no longer offered. */
export function fluteOptions(
  flutes: ReadonlyArray<{ readonly code: string; readonly description: string }>,
  current: string | null,
) {
  const options = flutes.map((f) => ({
    value: f.code,
    label: f.description ? `${f.code} · ${f.description}` : f.code,
  }));
  if (current && !flutes.some((f) => f.code === current)) {
    options.unshift({ value: current, label: current });
  }
  return options;
}
