import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { COMMENT_KIND_LABELS, type CommentKind, type RecordWatch } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { EyeIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { describeExit } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { recordWatchQuery, setRecordWatchMutation, watchesKey } from "@/rpc/watching";

interface WatchedRecordProps {
  readonly kind: CommentKind;
  /** The record as its page names it (a code, an item number or a document number). */
  readonly recordKey: string;
  readonly className?: string;
}

const useRecordWatch = (kind: CommentKind, recordKey: string): RecordWatch | undefined =>
  AsyncResult.getOrElse(useAtomValue(recordWatchQuery(kind, recordKey)), () => undefined);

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
 * comments and key changes. Only for staff who may open the kind of record.
 */
export function WatchButton({
  kind,
  recordKey,
  className,
  iconOnPhone = false,
}: WatchedRecordProps & {
  /** Shows only the eye on a phone, where it shares a narrow row. */
  readonly iconOnPhone?: boolean;
}) {
  const watch = useRecordWatch(kind, recordKey);
  const save = useAtomSet(setRecordWatchMutation, { mode: "promiseExit" });
  const [saving, setSaving] = useState<boolean | null>(null);
  const watching = saving ?? watch?.watching ?? false;

  const toggle = async () => {
    setSaving(!watching);
    const exit = await save({
      payload: { kind, key: recordKey, watching: !watching },
      reactivityKeys: [watchesKey],
    });
    setSaving(null);
    if (Exit.isFailure(exit)) toast.error(describeExit(exit) ?? "Could not save. Try again.");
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
          disabled={watch === undefined || saving !== null}
          onClick={() => void toggle()}
        >
          <EyeIcon className={cn(watching && "text-brand")} />
          <span className={cn(iconOnPhone && "max-sm:sr-only")}>
            {watching ? "Watching" : "Watch"}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {watching
          ? "You hear about new comments and key changes. Click to stop."
          : `Hear about new comments and key changes to this ${COMMENT_KIND_LABELS[kind]}`}
      </TooltipContent>
    </Tooltip>
  );
}

/** Who watches a record, in words; nothing while nobody does. */
export function WatcherNames({ kind, recordKey, className }: WatchedRecordProps) {
  const watch = useRecordWatch(kind, recordKey);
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
