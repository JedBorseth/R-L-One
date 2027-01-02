import { type LucideIcon, TriangleAlertIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const bar = "flex items-start gap-3 rounded-lg px-3.5 py-3 text-sm";
/** The warning bar's look, for a `fieldset` that asks something. */
export const warningBar = cn("bg-warning-soft text-warning-ink", bar);

/** A coloured bar in a shipping dialog, with an icon before what it says. */
export function Notice({
  stops = false,
  icon: Icon = TriangleAlertIcon,
  children,
  ...div
}: {
  /** Nothing ships until it is put right. */
  readonly stops?: boolean;
  readonly icon?: LucideIcon;
} & Omit<ComponentProps<"div">, "className">) {
  return (
    <div className={stops ? cn("bg-critical-soft text-critical-ink", bar) : warningBar} {...div}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      {children}
    </div>
  );
}
