import { slotted } from "@/components/ui/slotted";

export const Card = slotted(
  "div",
  "card",
  "flex flex-col gap-6 rounded-xl border bg-card py-6 text-card-foreground shadow-sm compact:gap-3 compact:rounded-md compact:py-3",
);

export const CardContent = slotted("div", "card-content", "px-6 compact:px-3");

export const CardFooter = slotted(
  "div",
  "card-footer",
  "flex items-center px-6 [.border-t]:pt-6 compact:px-3",
);
