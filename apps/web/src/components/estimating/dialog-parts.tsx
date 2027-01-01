/** Sentinel for "no value" in a select (Radix selects cannot hold an empty string). */
export const NONE = "_none";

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
