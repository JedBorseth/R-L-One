import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { MovedOnNotice } from "@/components/keep-open";
import { GuardedContent, type GuardedProps } from "@/components/ui/guarded-content";
import { slotted } from "@/components/ui/slotted";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;

export const DialogTrigger = slotted(DialogPrimitive.Trigger, "dialog-trigger");

export const DialogClose = slotted(DialogPrimitive.Close, "dialog-close");

const corner = {
  "data-slot": "dialog-close",
  className:
    "data-[state=open]:bg-accent data-[state=open]:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  children: <XIcon />,
};

export function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: GuardedProps & { readonly showCloseButton?: boolean }) {
  return (
    <GuardedContent
      part="dialog"
      corner={showCloseButton ? corner : null}
      className={cn(
        "fixed top-[50%] left-[50%] z-50 grid *:min-w-0 max-h-[calc(100dvh-2rem)] w-full overflow-y-auto max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border bg-background p-(--dialog-p) shadow-lg duration-200 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 sm:max-w-lg",
        className,
      )}
      {...props}
    >
      <MovedOnNotice />
      {children}
    </GuardedContent>
  );
}

export const DialogHeader = slotted(
  "div",
  "dialog-header",
  "flex flex-col gap-2 text-center sm:text-left",
);

export const DialogFooter = slotted(
  "div",
  "dialog-footer",
  "flex scroll-my-4 flex-col-reverse gap-2 sm:flex-row sm:justify-end",
);

export const DialogTitle = slotted(
  DialogPrimitive.Title,
  "dialog-title",
  "text-lg leading-none font-semibold",
);

export const DialogDescription = slotted(
  DialogPrimitive.Description,
  "dialog-description",
  "text-sm text-muted-foreground",
);
