import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * What usually comes next for a record, under its header, with a button that goes there: an
 * order with stock ready to ship, received goods whose invoice isn't matched yet. A page shows
 * at most one, and only to those who can do it. It offers; it never takes anyone there itself.
 */
export function NextStep({
  icon: Icon,
  children,
  action,
}: {
  readonly icon: LucideIcon;
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-label="Next step"
      className="bg-info-soft text-info-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}
