import type { ComponentProps, ReactNode } from "react";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Refusal } from "@/components/refusal";
import type { Save } from "@/lib/use-save";

/** A dialog that is one form. Its button says when it is saving (`saving`). */
export function SaveForm({
  title,
  hint,
  state,
  onSave,
  save,
  saving,
  children,
  ...buttons
}: {
  readonly title?: ReactNode;
  readonly hint?: ReactNode;
  readonly state: Pick<Save<never, unknown>, "busy" | "error">;
  readonly onSave: () => unknown;
  readonly save: string;
  readonly saving: string;
} & Pick<ComponentProps<typeof DialogButtons>, "onCancel" | "quiet" | "destructive" | "children">) {
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        // The dialog can sit inside another form (order entry).
        e.stopPropagation();
        void onSave();
      }}
    >
      {title !== undefined && <DialogHead title={title}>{hint}</DialogHead>}
      {children}
      <Refusal message={state.error} />
      <DialogButtons
        {...buttons}
        locked={state.busy}
        save={state.busy ? saving : save}
        disabled={state.busy}
      />
    </form>
  );
}
