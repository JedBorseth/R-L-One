import { type AnyFormApi, useStore } from "@tanstack/react-form";
import { UsersIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { changedFields } from "@/lib/changed-fields";
import { formatNumber } from "@/lib/format";
import { noteLiveChange } from "@/lib/live-queries";
import { mergeEdits, openedWith, sameValue } from "@/lib/shared-edit";

interface FieldText<T> {
  readonly name: string;
  readonly show?: (value: T) => string;
}

/**
 * For a form on a record two people can have open at once. The record keeps coming in live: a
 * field the other person saved is put in the form where nothing was typed, and one both changed is
 * shown (`notice`) for whoever is typing to choose. The save sends what the form opened with
 * (`sending`), and the server refuses it if any of that has changed since, so nobody's change is
 * wiped without a word (docs/live-updates.md, "Two people on one record").
 */
export function useSharedEdit<R extends object, V extends object>({
  record,
  valuesOf,
  values,
  onValues,
  fields,
}: {
  /** The record as it stands, straight from its query. */
  readonly record: R;
  /** The form's fields as `record` has them. */
  readonly valuesOf: (record: R) => V;
  /** What the form holds. */
  readonly values: V;
  /** Puts fields someone else changed into the form. */
  readonly onValues: (changed: Partial<V>) => void;
  /**
   * What each field is called and, for one whose value reads as itself or can be put in words,
   * how the notice shows it.
   */
  readonly fields:
    | { readonly [K in keyof V]: FieldText<V[K]> }
    | ((key: keyof V) => FieldText<V[keyof V]>);
}) {
  const [opened, setOpened] = useState(record);
  const base = valuesOf(opened);
  const now = valuesOf(record);
  const merged = mergeEdits(base, values, now);
  const waiting = merged.clashes.length > 0;

  const put = (next: V) => {
    const changed = (Object.keys(next) as Array<keyof V>).filter(
      (key) => !sameValue(next[key], values[key]),
    );
    if (changed.length > 0) {
      onValues(Object.fromEntries(changed.map((key) => [key, next[key]])) as Partial<V>);
    }
    setOpened(record);
  };
  const putRef = useRef(put);
  putRef.current = put;
  const mergedRef = useRef(merged);
  mergedRef.current = merged;
  // Nothing to ask about: the other person's changes go straight in.
  useEffect(() => {
    if (record !== opened && !waiting) putRef.current(mergedRef.current.values);
  }, [record, opened, waiting]);

  return {
    /** The record this form's values started from. */
    opened,
    base,
    /** Whether the form differs from the record it started from. */
    dirty: !sameValue(values, base),
    /**
     * What to save: of the payload the form makes (`payloadOf`), only the fields that differ from
     * the payload it opened with, and the record's own values of those as `opened`. `kept` names
     * the record's field where it isn't called what the payload calls it.
     */
    changes: <P extends object>(
      payloadOf: (values: V) => P,
      kept: { readonly [K in keyof P]?: keyof R } = {},
    ): Partial<P> & { readonly opened: Record<string, unknown> } => {
      const changed = changedFields(payloadOf(values), payloadOf(base));
      const names = Object.keys(changed).map((key) => kept[key as keyof P] ?? (key as keyof R));
      return { ...changed, opened: openedWith(opened, names) };
    },
    /** Call when a save is refused: someone may have just saved, so the record is fetched again. */
    refused: noteLiveChange,
    notice: waiting ? (
      <div
        role="alert"
        className="bg-warning-soft text-warning-ink grid gap-2.5 rounded-lg px-3 py-2.5 text-sm"
      >
        <div className="flex items-start gap-2">
          <UsersIcon className="mt-0.5 size-4 shrink-0" />
          <div className="grid min-w-0 gap-1">
            <p>Someone else saved this while you had it open. What you typed is still here.</p>
            <ul className="grid gap-0.5">
              {merged.clashes.map((key) => {
                const { name, show }: FieldText<V[typeof key]> =
                  typeof fields === "function" ? fields(key) : fields[key];
                const theirs = show?.(now[key]);
                return (
                  <li key={String(key)} className="break-words">
                    <span className="font-medium">{name}</span>
                    {theirs === undefined
                      ? " is not what it was"
                      : `: theirs is ${theirs || "blank"}`}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pl-6">
          <Button type="button" size="sm" variant="outline" onClick={() => put(merged.values)}>
            Keep what I typed
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const theirs = Object.fromEntries(merged.clashes.map((key) => [key, now[key]]));
              put({ ...merged.values, ...theirs });
            }}
          >
            Use theirs
          </Button>
        </div>
      </div>
    ) : null,
  };
}

/** A form field's name as its label reads: "maxSheetWidth" is "Max sheet width". */
const labelOf = (key: string) => {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, (_, before: string, next: string) => `${before} ${next}`)
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A field's value in the notice; undefined for one that can't be put in a few words. */
const inAWord = (value: unknown): string | undefined => {
  if (value === undefined || value === null) return "";
  if (typeof value === "boolean") return value ? "ticked" : "not ticked";
  if (typeof value === "number") return formatNumber(value);
  // A list's "None" choice.
  if (typeof value === "string") return value.startsWith("__") ? "" : value;
  return undefined;
};

/**
 * `useSharedEdit` for a form made with `useAppForm`: it reads and fills the form itself. `record`
 * is undefined while the form adds a new one, which nobody else can have open. `names` is for the
 * fields whose label isn't their name in words.
 */
export function useSharedForm<R extends object, V extends object>(
  form: AnyFormApi,
  {
    record,
    valuesOf,
    names = {},
  }: {
    readonly record: R | undefined;
    readonly valuesOf: (record: R | undefined) => V;
    readonly names?: { readonly [K in keyof V]?: string };
  },
) {
  const values = useStore(form.store, (state) => state.values as V);
  const [adding] = useState(() => ({}) as R);
  return useSharedEdit<R, V>({
    record: record ?? adding,
    valuesOf: (r) => valuesOf(r === adding ? undefined : r),
    values,
    onValues: (changed) => {
      for (const [name, value] of Object.entries(changed)) form.setFieldValue(name, value as never);
    },
    fields: (key) => ({
      name: names[key] ?? labelOf(String(key)),
      // One that reads as nothing in words shows only that it changed.
      ...(inAWord(valuesOf(record)[key]) === undefined
        ? {}
        : { show: (value: V[keyof V]) => inAWord(value) ?? "" }),
    }),
  });
}
