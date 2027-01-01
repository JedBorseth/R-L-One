import { TriangleAlertIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A warning under a box that stops nothing, read out as it appears. `inRow` is for a box in a
 * table's row, which stays one line: a mark beside the box, the words in its tooltip.
 */
export function FieldWarning({
  text,
  className = "max-w-40",
  inRow = false,
}: {
  readonly text: string | null;
  readonly className?: string;
  readonly inRow?: boolean;
}) {
  if (text === null) return null;
  if (inRow) {
    return (
      <span role="status" title={text} className="text-warning-ink ml-1 inline-block align-middle">
        <TriangleAlertIcon className="size-4" />
        <span className="sr-only">{text}</span>
      </span>
    );
  }
  return (
    <span
      role="status"
      className={cn("text-warning-ink block text-xs whitespace-normal", className)}
    >
      {text}
    </span>
  );
}
