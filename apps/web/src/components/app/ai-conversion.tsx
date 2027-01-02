import type { AiConfidence, AiConversion } from "@rl-one/domain";
import { CheckIcon, SparklesIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { ConfirmDialog } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";

/**
 * Items and quotes an AI read from an old file (docs/departures.md, "AI-converted
 * items and quotes"): where they came from, and the button that marks them checked.
 */

const confidenceLabel: Record<AiConfidence, string> = {
  high: "high confidence",
  medium: "medium confidence",
  low: "low confidence",
};

/** A list row's mark for a record converted by AI that nobody has checked yet. */
export function AiUncheckedBadge() {
  return (
    <StatusBadge tone="warning">
      <span>
        AI<span data-aside="note">, not checked</span>
      </span>
    </StatusBadge>
  );
}

/** What an unchecked record is held back from, by kind. */
const heldFrom = {
  item: "It can't be approved",
  quote: "It can't be submitted, approved, sent, printed or converted",
} as const;

/**
 * The notice on an item or quote converted by AI: a warning with the file, the confidence
 * and the AI's notes until someone marks it checked, then one quiet line saying where it came
 * from and who checked it. Nothing for a record a person made.
 */
export function AiConversionNotice({
  conversion,
  what,
  canCheck,
  onCheck,
  original,
}: {
  readonly conversion: AiConversion | null;
  readonly what: keyof typeof heldFrom;
  /** Opens the file it was read from, when RL One keeps a copy (one from the old quotes). */
  readonly original?: ReactNode;
  /** The user may mark it checked. */
  readonly canCheck: boolean;
  /** Marks it checked; returns the mutation's exit so a failure shows in the dialog. */
  readonly onCheck: () => unknown;
}) {
  const [open, setOpen] = useState(false);
  if (conversion === null) return null;
  const source = <span className="font-mono break-all">{conversion.sourceFile}</span>;
  // A record from the old quotes names one file, but was read from its whole folder: size and
  // board from the docket, prices from the quote letter (docs/quote-import.md).
  const others = conversion.sourceFile.startsWith("04 Quotes/")
    ? " and any other quote letter or docket in its folder"
    : "";

  if (conversion.reviewedAt !== null) {
    return (
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <p className="text-muted-foreground flex min-w-0 flex-1 items-start gap-1.5 text-xs">
          <SparklesIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            Converted by AI from {source} on {formatDate(conversion.convertedAt)}; checked
            {conversion.reviewedByName ? ` by ${conversion.reviewedByName}` : ""} on{" "}
            {formatDate(conversion.reviewedAt)}.
          </span>
        </p>
        {original}
      </div>
    );
  }

  return (
    <section
      aria-label="AI conversion"
      className="bg-warning-soft text-warning-ink flex flex-col gap-3 rounded-xl px-4 py-3 text-sm sm:flex-row sm:items-start"
    >
      <SparklesIcon className="mt-0.5 hidden size-4 shrink-0 sm:block" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">Converted by AI, not checked yet</p>
        <p>
          Read from {source} on {formatDate(conversion.convertedAt)},{" "}
          {confidenceLabel[conversion.confidence]}. Check it against that file{others} before
          relying on it. {heldFrom[what]} until someone marks it checked.
        </p>
        {conversion.notes !== "" && (
          <p className="whitespace-pre-line opacity-90">{conversion.notes}</p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
        {original}
        {canCheck && (
          <Button
            size="sm"
            variant="outline"
            className="shrink-0 self-start sm:self-end"
            onClick={() => setOpen(true)}
          >
            <CheckIcon />
            Mark checked
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        destructive={false}
        title={`Mark this ${what} checked?`}
        description={
          <>
            Only once you have compared it with {source}
            {others} and corrected anything the AI got wrong. The {what} keeps a note of where it
            came from and that you checked it.
          </>
        }
        confirmLabel="Mark checked"
        onConfirm={onCheck}
      />
    </section>
  );
}
