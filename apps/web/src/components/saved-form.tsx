import { useEffect, useState } from "react";
import { useFormDirty } from "@/components/form";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { useReportEditing } from "@/lib/editing";
import { useHoldLiveUpdates } from "@/lib/live-updates";

/**
 * What a settings form starts from: `opened` is its `defaultValues`, and what a save is compared
 * with (`changedFields`). Give `accept` what the server answered.
 */
export function useSavedValues<T>(saved: T) {
  const key = JSON.stringify(saved);
  const [at, setAt] = useState({ opened: saved, key });
  return {
    opened: at.opened,
    saved,
    behind: at.key !== key,
    accept: (form: { reset(values: T): void }, values: T) => {
      setAt({ opened: values, key });
      form.reset(values);
    },
  };
}

/**
 * Follows a change saved elsewhere unless something is being typed, and asks before leaving the
 * page with it unsaved.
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
  /** As in "The company details have". */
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
