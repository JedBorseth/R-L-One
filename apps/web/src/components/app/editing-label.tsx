import { PencilIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { editingText, useOtherEditors } from "@/lib/editing";
import { cn } from "@/lib/utils";

/** "… is editing…" while somebody else has unsaved changes on this page; otherwise nothing. */
export function EditingLabel({ className, ...props }: ComponentProps<"output">) {
  const names = useOtherEditors();
  if (names.length === 0) return null;
  return (
    <output
      data-slot="editing-label"
      title={names.join(", ")}
      className={cn(
        "bg-warning-soft text-warning-ink inline-flex h-6 min-w-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium print:hidden",
        className,
      )}
      {...props}
    >
      <PencilIcon className="size-3 shrink-0 motion-safe:animate-pulse" aria-hidden />
      <span className="truncate">{editingText(names)}</span>
    </output>
  );
}

/** The same above an open dialog or sheet, whose backdrop dims the one in the page's header. */
export const EditingLabelOverDialog = (props: ComponentProps<"output">) => (
  <EditingLabel
    {...props}
    className="pointer-events-none fixed top-1 left-1/2 z-[60] max-w-[calc(100vw-2rem)] -translate-x-1/2 shadow-md"
  />
);
