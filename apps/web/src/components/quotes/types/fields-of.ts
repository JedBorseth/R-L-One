import type { CalcColumn, MachineFigures } from "@rl-one/domain/quoting";
import { fedBy, fedHint } from "./machine-code-field.tsx";
import { startingHint } from "./starting-rate.tsx";

type KeysOf<T, V> = { [K in keyof T]-?: T[K] extends V ? K : never }[keyof T] & string;

/** `v`, or 0 when it is no number. */
export const numberOf = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The column with the largest quantity: what a form's hints show. */
export const topColumn = (columns: ReadonlyArray<CalcColumn>): CalcColumn | null =>
  columns.reduce<CalcColumn | null>((a, c) => (a === null || c.qty > a.qty ? c : a), null);

/** A size, price or count typed in place of a worked-out one; blank or 0 goes back to that one. */
export const positive = (v: number | null) => (v && v > 0 ? v : null);
/** A whole number, 1 or more. */
export const countOf = (v: number | null) => Math.max(1, Math.round(v ?? 1));

/**
 * The boxes for the fields of `value`, by name: each gives a box what it shows and what typing in
 * it changes. `<NumberInput label="Waste" suffix="%" {...f.num("wastePct")} />`
 */
export const fieldsOf = <T extends object>(value: T, set: (patch: Partial<T>) => void) => {
  const change = (key: keyof T, next: unknown) => set({ [key]: next } as Partial<T>);
  return {
    value,
    set,
    /** Text, inches or a choice: what the box gives is kept as it is. */
    of: <K extends keyof T>(key: K) => ({
      value: value[key],
      onChange: (next: T[K]) => change(key, next),
    }),
    tick: (key: KeysOf<T, boolean>) => ({
      checked: value[key] as boolean,
      onChange: (on: boolean) => change(key, on),
    }),
    /** A number, 0 or more. */
    num: (key: KeysOf<T, number>, blank = 0) => ({
      value: value[key] as number,
      min: 0,
      onChange: (v: number | null) => change(key, v ?? blank),
    }),
    /** A number that can be left blank. */
    orBlank: (key: KeysOf<T, number | null | undefined>) => ({
      value: (value[key] ?? null) as number | null,
      min: 0,
      allowBlank: true,
      onChange: (v: number | null) => change(key, v),
    }),
    /** A number whose blank, or 0, stands for a worked-out one. */
    orAuto: (key: KeysOf<T, number | null>) => ({
      value: value[key] as number | null,
      min: 0,
      allowBlank: true,
      onChange: (v: number | null) => change(key, positive(v)),
    }),
  };
};

export type FieldsOf<T extends object> = ReturnType<typeof fieldsOf<T>>;

/** The fields of the object at `key`, whose other fields stay as they are. */
export const within = <T extends object, K extends keyof T>(
  { value, set }: Pick<FieldsOf<T>, "value" | "set">,
  key: K,
) =>
  fieldsOf(value[key] as T[K] & object, (patch) =>
    set({ [key]: { ...value[key], ...patch } } as unknown as Partial<T>),
  );

/**
 * `fieldsOf` a rate table, as `useMachineFedRates` shows it: a rate says when it is still the one
 * in `start`, and can't be typed while the machine `from` gives it.
 */
export const ratesOf = <T extends object>(
  shown: T,
  start: T | undefined,
  set: (patch: Partial<T>) => void,
) => {
  const fields = fieldsOf(shown, set);
  return {
    ...fields,
    rate: (
      key: KeysOf<T, number>,
      {
        from = null,
        gives = "rate",
        hint,
      }: {
        readonly from?: MachineFigures | null;
        readonly gives?: "rate" | "setup" | "speed";
        readonly hint?: string;
      } = {},
    ) => {
      const fed = fedBy(from, gives);
      return {
        ...fields.num(key),
        disabled: fed,
        hint: fed ? fedHint(from) : startingHint(shown[key], start?.[key], hint),
      };
    },
  };
};

const patched = <T>(list: ReadonlyArray<T>, i: number, patch: Partial<T>): ReadonlyArray<T> =>
  list.map((x, j) => (j === i ? { ...x, ...patch } : x));

/** The rows of a list: what changes, moves and removes each. */
export const rowsOf = <T extends object>(
  list: ReadonlyArray<T>,
  set: (next: ReadonlyArray<T>) => void,
) => {
  const moveTo = (i: number, to: number) => () =>
    set(list.toSpliced(i, 1).toSpliced(to, 0, ...list.slice(i, i + 1)));
  return {
    add: (...rows: ReadonlyArray<T>) => set([...list, ...rows]),
    change: (i: number, patch: Partial<T>) => set(patched(list, i, patch)),
    replace: (i: number, row: T) => set(list.with(i, row)),
    /** The boxes of row `i`. */
    fields: (i: number) => fieldsOf(list[i] as T, (patch) => set(patched(list, i, patch))),
    /** `LineItem`'s buttons. */
    onRemove: (i: number) => () => set(list.filter((_, j) => j !== i)),
    moves: (i: number) => ({
      onUp: i > 0 ? moveTo(i, i - 1) : undefined,
      onDown: i < list.length - 1 ? moveTo(i, i + 1) : undefined,
    }),
  };
};
