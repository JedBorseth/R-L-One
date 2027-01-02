import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

/** A warning across the top of a page, `label` naming it for screen readers. */
export function PageWarning({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      className="bg-warning-soft text-warning-ink flex items-start gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}

/** What is wrong with what is about to go out, a line each; nothing with none. */
export function WarningList({ children }: { readonly children: ReadonlyArray<ReactNode> }) {
  return children.length === 0 ? null : (
    <div
      role="alert"
      className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <div className="grid gap-0.5">{children}</div>
    </div>
  );
}

/** What is wrong, where there is no save to refuse (`Refusal`). */
export function ErrorBar({ children }: { readonly children: ReactNode }) {
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}
