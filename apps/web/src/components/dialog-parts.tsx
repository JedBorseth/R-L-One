import { Loader2Icon } from "lucide-react";
import type { ComponentProps, FormEvent, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The parts every dialog is made of. `framed` is for a dialog without padding of its own
 * (`DialogContent className="gap-0 p-0"`): its head and buttons are ruled off from what is between.
 */

/** A dialog's name and the line under it. */
export function DialogHead({
  title,
  framed = false,
  children,
}: {
  readonly title: ReactNode;
  readonly framed?: boolean;
  /** What the dialog is for. */
  readonly children?: ReactNode;
}) {
  return (
    <DialogHeader className={framed ? "border-b px-6 pt-6 pb-4" : undefined}>
      <DialogTitle>{title}</DialogTitle>
      {children && <DialogDescription>{children}</DialogDescription>}
    </DialogHeader>
  );
}

/** A dialog's buttons: one that leaves, and one that saves the form it is in (or runs `onSave`). */
export function DialogButtons({
  onCancel,
  cancel = "Cancel",
  save,
  busy = false,
  disabled = false,
  onSave,
  destructive = false,
  framed = false,
  className,
  children,
}: {
  readonly onCancel?: (() => void) | undefined;
  readonly cancel?: string;
  readonly save?: ReactNode;
  /** Spins, and can't be pressed again. */
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly onSave?: (() => unknown) | undefined;
  readonly destructive?: boolean;
  readonly framed?: boolean;
  readonly className?: string;
  /** Anything before the two: another button, a note. */
  readonly children?: ReactNode;
}) {
  return (
    <DialogFooter className={framed ? "bg-muted/30 border-t px-6 py-4" : className}>
      {children}
      {onCancel && (
        <Button type="button" variant={framed ? "ghost" : "outline"} onClick={onCancel}>
          {cancel}
        </Button>
      )}
      {save && (
        <Button
          type={onSave ? "button" : "submit"}
          variant={destructive ? "destructive" : "default"}
          disabled={busy || disabled}
          onClick={onSave && (() => void onSave())}
        >
          {busy && <Loader2Icon className="animate-spin" />}
          {save}
        </Button>
      )}
    </DialogFooter>
  );
}

/**
 * A dialog about one thing: open while `on` has a value, its content made new for each, so a form
 * inside starts from that value every time it opens.
 */
export function DialogFor<T>({
  on,
  onClose,
  children,
  ...content
}: {
  readonly on: T | null | undefined;
  readonly onClose: () => void;
  readonly children: (value: T) => ReactNode;
} & Omit<ComponentProps<typeof DialogContent>, "children">) {
  return (
    <Dialog open={on != null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent {...content}>{on != null && children(on)}</DialogContent>
    </Dialog>
  );
}

/** A form's `onSubmit` that only runs `submit`: no page load, and nothing for a form round it. */
export const submits = (submit: () => unknown) => (event: FormEvent) => {
  event.preventDefault();
  event.stopPropagation();
  void submit();
};
