import { Dialog as DialogPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { EditingLabelOverDialog } from "@/components/app/editing-label";
import { DirtyContext, SavingContext, useDirtyGuard } from "@/components/confirm";
import { useGiveBack } from "@/lib/give-back";
import { cn } from "@/lib/utils";

export type GuardedProps = ComponentProps<typeof DialogPrimitive.Content> & {
  /** Unsaved changes: Escape, a click outside and × ask before closing (`useDirtyGuard`). */
  readonly dirty?: boolean;
};

/** What `DialogContent` and `SheetContent` are: a window over the page that loses nothing typed. */
export function GuardedContent({
  part,
  corner,
  dirty = false,
  onOpenAutoFocus,
  onEscapeKeyDown,
  onInteractOutside,
  onCloseAutoFocus,
  children,
  ...props
}: GuardedProps & {
  readonly part: "dialog" | "sheet";
  /** The × in its corner: its own look, and the icon. Null for a window without one. */
  readonly corner: ComponentProps<typeof DialogPrimitive.Close> | null;
}) {
  const back = useGiveBack(onCloseAutoFocus);
  const guard = useDirtyGuard(dirty, { onOpenAutoFocus, onEscapeKeyDown, onInteractOutside });
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        data-slot={`${part}-overlay`}
        className="fixed inset-0 z-50 bg-black/50 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0"
      />
      <DialogPrimitive.Content
        data-slot={`${part}-content`}
        {...props}
        {...guard.contentProps}
        onCloseAutoFocus={back.onCloseAutoFocus}
      >
        <DirtyContext value={guard.report}>
          <SavingContext value={guard.reportSaving}>{children}</SavingContext>
        </DirtyContext>
        <DialogPrimitive.Close ref={guard.closeRef} hidden tabIndex={-1} aria-hidden />
        {back.mark}
        {guard.reportEditing}
        {guard.discardDialog}
        {corner && (
          <DialogPrimitive.Close
            {...corner}
            data-corner-close=""
            onClick={guard.onCloseClick}
            className={cn(
              "absolute top-4 right-4 rounded-xs opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none",
              corner.className,
            )}
          >
            {corner.children}
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
      <EditingLabelOverDialog />
    </DialogPrimitive.Portal>
  );
}
