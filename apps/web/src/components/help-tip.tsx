import { CircleHelpIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** A "?" that opens a short explanation. */
export function HelpTip({
  label,
  children,
}: {
  /** What it explains, for its accessible name: "Help: Board". */
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="help-tip"
          aria-label={`Help: ${label}`}
          className="text-muted-foreground/70 hover:text-foreground focus-visible:ring-ring/50 relative flex size-5 shrink-0 items-center justify-center rounded-full outline-none after:absolute after:-inset-1.5 focus-visible:ring-[3px]"
        >
          <CircleHelpIcon className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="text-muted-foreground w-80 space-y-2 p-3 text-xs leading-relaxed"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
