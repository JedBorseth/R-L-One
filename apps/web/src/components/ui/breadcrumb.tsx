import { ChevronRight } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { slotted } from "@/components/ui/slotted";
import { cn } from "@/lib/utils";

export const Breadcrumb = slotted("nav", "breadcrumb", undefined, { "aria-label": "breadcrumb" });

export const BreadcrumbList = slotted(
  "ol",
  "breadcrumb-list",
  "flex flex-wrap items-center gap-1.5 text-sm break-words text-muted-foreground sm:gap-2.5",
);

export const BreadcrumbItem = slotted("li", "breadcrumb-item", "inline-flex items-center gap-1.5");

export function BreadcrumbLink({
  asChild,
  className,
  ...props
}: ComponentProps<"a"> & {
  asChild?: boolean;
}) {
  const Comp = asChild ? Slot.Root : "a";

  return (
    <Comp
      data-slot="breadcrumb-link"
      className={cn("transition-colors hover:text-foreground", className)}
      {...props}
    />
  );
}

export const BreadcrumbPage = slotted("span", "breadcrumb-page", "font-normal text-foreground", {
  "aria-current": "page",
});

export const BreadcrumbSeparator = slotted("li", "breadcrumb-separator", "[&>svg]:size-3.5", {
  role: "presentation",
  "aria-hidden": "true",
  children: <ChevronRight />,
});
