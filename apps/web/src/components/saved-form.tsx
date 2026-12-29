import { useEffect, useState } from "react";
import { useFormDirty } from "@/components/form";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { useReportEditing } from "@/lib/editing";
import { useHoldLiveUpdates } from "@/lib/live-updates";

/**
 * What a form that stays on its page (a settings form) starts from. `opened` is the form's
 * `defaultValues`, and what a save is compared with (`changedFields`); give the form `accept`
 * with the values the server answered. `SavedFormGuard` keeps it up to date.
 */
export function useSavedValues<T>(saved: T) {
  const key = JSON.stringify(saved);
  const [at, setAt] = useState({ opened: saved, key });
  return {
    opened: at.opened,
    saved,
    /** The record has changed since the form last took it. */
    behind: at.key !== key,
    accept: (form: { reset(values: T): void }, values: T) => {
      setAt({ opened: values, key });
      form.reset(values);
    },
  };
}

/**
 * Follows a change saved elsewhere while nothing is being typed in the form, holds live updates
 * while something is, and asks before leaving the page with it unsaved.
 */
export function SavedFormGuard<T>({
  form,
  values,
  what,
}: {
  readonly form: Parameters<typeof useFormDirty>[0] & {
    reset(values: T): void;
    readonly state: { readonly isDirty: boolean; readonly isDefaultValue: boolean };
  };
  readonly values: ReturnType<typeof useSavedValues<T>>;
  /** What is unsaved, in words: "The company details have". */
  readonly what: string;
}) {
  const dirty = useFormDirty(form);
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);
  const { behind, saved, accept } = values;
  useEffect(() => {
    if (behind && !dirty) accept(form, saved);
  });
  return (
    <LeaveGuard
      shouldBlock={() => form.state.isDirty && !form.state.isDefaultValue}
      withinPage
      description={`${what} changes that are not saved. Leaving now throws them away.`}
    />
  );
}
