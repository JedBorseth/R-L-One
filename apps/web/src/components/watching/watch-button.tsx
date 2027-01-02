import { COMMENT_KIND_LABELS, type CommentKind } from "@rl-one/domain";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLoaded } from "@/lib/use-loaded";
import { cn } from "@/lib/utils";
import { recordWatchQuery } from "@/rpc/watching";
import { StarMark, useSetStars } from "./stars";

interface WatchedRecordProps {
  readonly kind: CommentKind;
  /** The record as its page names it (a code, an item number or a document number). */
  readonly recordKey: string;
  readonly className?: string;
}

/** "you, ZZ One, ZZ Two and 3 others". */
const listNames = (names: ReadonlyArray<string>) => {
  const shown = names.length > 4 ? names.slice(0, 3) : names;
  const rest = names.length - shown.length;
  const parts = rest > 0 ? [...shown, `${rest} others`] : shown;
  return parts.length < 2
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
};

/**
 * Watches a record, or stops (docs/notifications.md): whoever watches it is told about its new
 * comments and key changes. The star is the one lists show (`stars.tsx`). A job whose order the
 * user watches says so, and stopping there stops the order. Only for staff who may open the
 * kind of record.
 */
export function WatchButton({
  kind,
  recordKey,
  className,
  iconOnPhone = false,
}: WatchedRecordProps & {
  /** Shows only the star on a phone, where it shares a narrow row. */
  readonly iconOnPhone?: boolean;
}) {
  const watch = useLoaded(recordWatchQuery(kind, recordKey));
  const [saving, setSaving] = useState<boolean | null>(null);
  const throughOrderNo = watch?.throughOrderNo ?? null;
  const own = watch?.watching ?? false;
  const watching = saving ?? (own || throughOrderNo !== null);
  const setStars = useSetStars();

  /** Followed only because its order is. */
  const throughOrder = watching && !own && throughOrderNo !== null;

  const toggle = async () => {
    setSaving(!watching);
    await setStars(
      [
        ...(own || !watching ? [{ kind, key: recordKey }] : []),
        ...(watching && throughOrderNo !== null
          ? [{ kind: "salesOrder" as const, key: String(throughOrderNo) }]
          : []),
      ],
      !watching,
    );
    setSaving(null);
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "h-7 shrink-0 gap-1.5 px-2",
            !watching && "text-muted-foreground",
            className,
          )}
          disabled={watch === null || saving !== null}
          onClick={() => void toggle()}
        >
          <StarMark on={watching} />
          <span className={cn(iconOnPhone && "max-sm:sr-only")}>
            {!watching ? "Watch" : throughOrder ? "Watching order" : "Watching"}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {throughOrder
          ? `You watch order ${throughOrderNo}, so you hear when this job starts and is completed. Click to stop watching the order.`
          : watching
            ? "You hear about new comments and key changes. Click to stop."
            : `Hear about new comments and key changes to this ${COMMENT_KIND_LABELS[kind]}`}
      </TooltipContent>
    </Tooltip>
  );
}

/** Who watches a record, in words; nothing while nobody does. */
export function WatcherNames({ kind, recordKey, className }: WatchedRecordProps) {
  const watch = useLoaded(recordWatchQuery(kind, recordKey));
  const names = [
    ...(watch?.watching ? ["you"] : []),
    ...(watch?.others.map((person) => person.name || person.email) ?? []),
  ];
  if (names.length === 0) return null;
  return (
    <p className={cn("text-muted-foreground min-w-0 text-xs", className)}>
      Watched by {listNames(names)}
    </p>
  );
}
