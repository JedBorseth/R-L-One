import { ScrollArea as ScrollAreaPrimitive } from "radix-ui";
import type * as React from "react";
import { slotted } from "@/components/ui/slotted";
import { cn } from "@/lib/utils";

export function ScrollArea({
  className,
  children,
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Root>) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={cn("relative", className)}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        className="size-full rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1"
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}

const ScrollBar = slotted(
  ScrollAreaPrimitive.ScrollAreaScrollbar,
  "scroll-area-scrollbar",
  "flex touch-none p-px transition-colors select-none h-full w-2.5 border-l border-l-transparent",
  {
    children: (
      <ScrollAreaPrimitive.ScrollAreaThumb
        data-slot="scroll-area-thumb"
        className="relative flex-1 rounded-full bg-border"
      />
    ),
  },
);
