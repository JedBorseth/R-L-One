import type { ReactNode } from "react";
import type { DialogProps } from "@/components/dialog-parts";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { Save } from "@/lib/use-save";

/**
 * A dialog that does one thing to what is on the page. It keeps what was typed when it is closed,
 * and forgets why the last try was refused.
 */
export function SaveDialog({
  open,
  onOpenChange,
  holds = false,
  dirty = false,
  className = "sm:max-w-md",
  title,
  intro,
  save,
  cancel,
  action,
  destructive = false,
  disabled = false,
  onSave,
  children,
}: DialogProps & {
  /** Stays open while it saves. */
  readonly holds?: boolean;
  /** Something is typed in it, so it asks before it is closed. */
  readonly dirty?: boolean;
  readonly className?: string;
  readonly title: ReactNode;
  /** What it is for, under the title. */
  readonly intro: ReactNode;
  readonly save: Pick<Save<never, unknown>, "busy" | "error" | "refuse">;
  /** The button that leaves. */
  readonly cancel: string;
  /** The button that saves. */
  readonly action: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly onSave: () => unknown;
  readonly children?: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (holds && save.busy) return;
        save.refuse(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className={className} dirty={dirty}>
        <DialogHead title={title}>{intro}</DialogHead>
        {children}
        <Refusal message={save.error} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          cancel={cancel}
          save={action}
          destructive={destructive}
          busy={save.busy}
          disabled={disabled}
          onSave={onSave}
        />
      </DialogContent>
    </Dialog>
  );
}
