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

/** What opens and closes a dialog: its caller holds whether it is open. */
export interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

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
      {children !== undefined && <DialogDescription>{children}</DialogDescription>}
    </DialogHeader>
  );
}

/**
 * A dialog's buttons: one that leaves, then `children` (a button of another kind), then one that
 * saves the form it is in, or runs `onSave`.
 */
export function DialogButtons({
  onCancel,
  cancel = "Cancel",
  locked = false,
  quiet = false,
  save,
  busy = false,
  disabled = false,
  onSave,
  destructive = false,
  framed = false,
  className,
  children,
}: {
  readonly onCancel: () => unknown;
  readonly cancel?: ReactNode;
  /** The leaving button can't be pressed. */
  readonly locked?: boolean;
  /** The leaving button has no border. */
  readonly quiet?: boolean;
  readonly save?: ReactNode;
  /** The saving button spins, and can't be pressed again. */
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly onSave?: (() => unknown) | undefined;
  readonly destructive?: boolean;
  readonly framed?: boolean;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  return (
    <DialogFooter className={framed ? "bg-muted/30 border-t px-6 py-4" : className}>
      <Button
        variant={framed || quiet ? "ghost" : "outline"}
        disabled={locked}
        onClick={() => void onCancel()}
      >
        {cancel}
      </Button>
      {children}
      {save !== undefined && (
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

/** A form's `onSubmit` that runs `submit` in place of loading a page. */
export const submits = (submit: () => unknown) => (event: FormEvent) => {
  event.preventDefault();
  void submit();
};
