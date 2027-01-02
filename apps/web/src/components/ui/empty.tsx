import type { ComponentProps } from "react";
import { slotted } from "@/components/ui/slotted";

export const Empty = slotted(
  "div",
  "empty",
  "flex min-w-0 flex-1 flex-col items-center justify-center gap-6 rounded-lg border-dashed p-6 text-center text-balance md:p-12 compact:gap-2 compact:p-3",
);

export const EmptyHeader = slotted(
  "div",
  "empty-header",
  "flex max-w-sm flex-col items-center gap-2 text-center",
);

export function EmptyMedia({
  variant,
  ...props
}: ComponentProps<"div"> & { readonly variant: "icon" }) {
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      className="mb-2 flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-6 compact:hidden"
      {...props}
    />
  );
}

export const EmptyTitle = slotted("div", "empty-title", "text-lg font-medium tracking-tight");

export const EmptyDescription = slotted(
  "div",
  "empty-description",
  "text-sm/relaxed text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
);

export const EmptyContent = slotted(
  "div",
  "empty-content",
  "flex w-full max-w-sm min-w-0 flex-col items-center gap-4 text-sm text-balance",
);
