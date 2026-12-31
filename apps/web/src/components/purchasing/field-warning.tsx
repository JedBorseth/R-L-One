import { cn } from "@/lib/utils";

/** A word under a field it warns about; nothing without one. */
export function FieldWarning({
  text,
  className = "max-w-40",
}: {
  readonly text: string | null;
  readonly className?: string;
}) {
  if (text === null) return null;
  return (
    <span
      role="status"
      className={cn("text-warning-ink block text-xs whitespace-normal", className)}
    >
      {text}
    </span>
  );
}
