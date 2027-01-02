import { Loader2Icon } from "lucide-react";
import type { ComponentProps, ComponentType, FormEvent, ReactNode } from "react";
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
 * What every dialog is made of. `framed` is for one without padding of its own (`DialogContent
 * className="gap-0 p-0"`): its head and buttons are ruled off.
 */

export interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function DialogHead({
  title,
  framed = false,
  children,
}: {
  readonly title: ReactNode;
  readonly framed?: boolean;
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
 * `before`, the one that leaves, `children`, then one that saves the form it is in or runs
 * `onSave`.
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
  before,
  children,
}: {
  readonly onCancel: () => unknown;
  readonly cancel?: ReactNode;
  readonly locked?: boolean;
  readonly quiet?: boolean;
  readonly save?: ReactNode;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly onSave?: (() => unknown) | undefined;
  readonly destructive?: boolean;
  readonly framed?: boolean;
  readonly className?: string;
  readonly before?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <DialogFooter className={framed ? "bg-muted/30 border-t px-6 py-4" : className}>
      {before}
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

/** Open while `on` has a value, its content made new for each. */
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

type Props<P, Own extends PropertyKey> = Omit<P, Own> & {
  readonly onOpenChange: (open: boolean) => void;
};

const inDialog = <P extends { readonly onDone: () => void }>(
  on: unknown,
  className: string,
  Body: ComponentType<P>,
  { onOpenChange, ...props }: Props<P, "onDone">,
) => {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={on} onClose={close} className={className}>
      {() => <Body {...(props as unknown as P)} onDone={close} />}
    </DialogFor>
  );
};

/**
 * The dialog a `Body` goes in, open while the prop `about` names isn't null. `Body` is new each
 * time.
 */
export const dialogAbout =
  <K extends string, P extends { readonly [Key in K]: unknown } & { readonly onDone: () => void }>(
    about: K,
    className: string,
    Body: ComponentType<P>,
  ) =>
  (props: Props<P, K | "onDone"> & { readonly [Key in K]: P[Key] | null }) =>
    inDialog(props[about], className, Body, props as unknown as Props<P, "onDone">);

/** `dialogAbout` for one opened by `open`. */
export const dialogWhen =
  <P extends { readonly onDone: () => void }>(className: string, Body: ComponentType<P>) =>
  ({ open, ...props }: Props<P, "onDone"> & { readonly open: boolean }) =>
    inDialog(open || null, className, Body, props as unknown as Props<P, "onDone">);

/** A form's `onSubmit` that runs `submit` in place of loading a page. */
export const submits = (submit: () => unknown) => (event: FormEvent) => {
  event.preventDefault();
  void submit();
};
