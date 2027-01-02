import { XIcon } from "lucide-react";
import { Dialog as SheetPrimitive } from "radix-ui";
import { GuardedContent, type GuardedProps } from "@/components/ui/guarded-content";
import { slotted } from "@/components/ui/slotted";
import { cn } from "@/lib/utils";

export const Sheet = SheetPrimitive.Root;

export const SheetTrigger = slotted(SheetPrimitive.Trigger, "sheet-trigger");

const sides = {
  right:
    "inset-y-0 right-0 h-full w-3/4 border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm",
  left: "inset-y-0 left-0 h-full w-3/4 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm",
};

const corner = {
  className: "data-[state=open]:bg-secondary",
  children: <XIcon className="size-4" />,
};

export function SheetContent({
  className,
  side = "right",
  ...props
}: GuardedProps & { readonly side?: keyof typeof sides }) {
  return (
    <GuardedContent
      part="sheet"
      corner={corner}
      className={cn(
        "fixed z-50 flex flex-col gap-4 bg-background shadow-lg transition ease-in-out data-[state=closed]:animate-out data-[state=closed]:duration-300 data-[state=open]:animate-in data-[state=open]:duration-500",
        sides[side],
        className,
      )}
      {...props}
    />
  );
}

export const SheetHeader = slotted("div", "sheet-header", "flex flex-col gap-1.5 p-4");

export const SheetFooter = slotted(
  "div",
  "sheet-footer",
  "mt-auto scroll-my-4 flex flex-col gap-2 p-4",
);

export const SheetTitle = slotted(
  SheetPrimitive.Title,
  "sheet-title",
  "font-semibold text-foreground",
);

export const SheetDescription = slotted(
  SheetPrimitive.Description,
  "sheet-description",
  "text-sm text-muted-foreground",
);
