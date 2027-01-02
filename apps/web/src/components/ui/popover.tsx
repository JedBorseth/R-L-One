import { Popover as PopoverPrimitive } from "radix-ui";
import type * as React from "react";
import { slotted } from "@/components/ui/slotted";
import { keepWhereItWent, useSettledFocus } from "@/lib/settle-focus";
import { cn } from "@/lib/utils";

export const Popover = PopoverPrimitive.Root;

export const PopoverTrigger = slotted(PopoverPrimitive.Trigger, "popover-trigger");

export function PopoverContent({
  className,
  align = "center",
  onCloseAutoFocus,
  ...props
}: Omit<React.ComponentProps<typeof PopoverPrimitive.Content>, "ref">) {
  const settled = useSettledFocus<HTMLDivElement>();
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        ref={settled}
        data-slot="popover-content"
        align={align}
        sideOffset={4}
        className={cn(
          "z-50 w-72 origin-(--radix-popover-content-transform-origin) rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-hidden data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          className,
        )}
        {...props}
        onCloseAutoFocus={keepWhereItWent(onCloseAutoFocus)}
      />
    </PopoverPrimitive.Portal>
  );
}

export const PopoverAnchor = slotted(PopoverPrimitive.Anchor, "popover-anchor");

export const PopoverHeader = slotted("div", "popover-header", "flex flex-col gap-1 text-sm");

export const PopoverTitle = slotted("div", "popover-title", "font-medium");

export const PopoverDescription = slotted("p", "popover-description", "text-muted-foreground");
