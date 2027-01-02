import type { ComponentProps, ReactNode } from "react";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Refusal } from "@/components/refusal";
import type { Save } from "@/lib/use-save";

/**
 * A dialog that is one form: its name, what is filled in, why the last save was refused, and its
 * buttons, whose words say when it is saving (`saving`).
 */
export function SaveForm({
  title,
  hint,
  state,
  onSave,
  save,
  saving,
  disabled = false,
  plain = false,
  className = "grid gap-5",
  children,
  ...buttons
}: {
  readonly title?: ReactNode;
  readonly hint?: ReactNode;
  /** The save it makes (`useSave`). */
  readonly state: Pick<Save<never, unknown>, "busy" | "error">;
  readonly onSave: () => unknown;
  readonly save: string;
  readonly saving: string;
  readonly plain?: boolean;
  readonly className?: string;
} & Pick<
  ComponentProps<typeof DialogButtons>,
  "onCancel" | "quiet" | "destructive" | "disabled" | "children"
>) {
  return (
    <form
      noValidate
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        // The dialog can sit inside another form (order entry).
        e.stopPropagation();
        void onSave();
      }}
    >
      {title !== undefined && <DialogHead title={title}>{hint}</DialogHead>}
      {children}
      <Refusal message={state.error} plain={plain} />
      <DialogButtons
        {...buttons}
        locked={state.busy}
        save={state.busy ? saving : save}
        disabled={state.busy || disabled}
      />
    </form>
  );
}
