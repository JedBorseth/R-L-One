import { Avatar as AvatarPrimitive } from "radix-ui";
import { slotted } from "@/components/ui/slotted";

export const Avatar = slotted(
  AvatarPrimitive.Root,
  "avatar",
  "group/avatar relative flex size-8 shrink-0 overflow-hidden rounded-full select-none data-[size=lg]:size-10 data-[size=sm]:size-6",
  { "data-size": "default" },
);

export const AvatarFallback = slotted(
  AvatarPrimitive.Fallback,
  "avatar-fallback",
  "flex size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground group-data-[size=sm]/avatar:text-xs",
);
