import { useAtomValue } from "@effect/atom-react";
import { COMMENT_KIND_PERMISSIONS, type CommentKind } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { MessageSquareIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { commentCountsQuery } from "@/rpc/comments";
import { CommentThread, useLocationHash } from "./comment-thread";

/** The comments sheet, opened by `trigger`. */
function CommentsSheet({
  kind,
  recordKey,
  title,
  open,
  onOpenChange,
  trigger,
}: {
  readonly kind: CommentKind;
  readonly recordKey: string;
  readonly title: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger: React.ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-lg">
        <SheetHeader className="border-b px-6 py-5">
          <SheetTitle>Comments</SheetTitle>
          <SheetDescription>
            {title}. Type @ to mention someone; they'll be notified.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {open && <CommentThread kind={kind} recordKey={recordKey} autoFocus />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * A small comment button for a row of a list (a delivery on the schedule, a trip): an icon,
 * and the count when there are comments. The list fetches the counts once for all its rows
 * (`commentCountsQuery`) and passes each its own.
 */
export function RowCommentsButton({
  kind,
  recordKey,
  title,
  count,
  anchor,
  className,
}: {
  readonly kind: CommentKind;
  readonly recordKey: string | number;
  readonly title: string;
  readonly count: number;
  /**
   * Opens the comments when the address's `#` starts with it (`trip-12-`), as a notification
   * about this record on a page of several links.
   */
  readonly anchor?: string;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { can } = useAccess();
  const hash = useLocationHash();
  useEffect(() => {
    if (anchor && hash.startsWith(anchor)) setOpen(true);
  }, [anchor, hash]);
  if (!can(COMMENT_KIND_PERMISSIONS[kind])) return null;
  return (
    <CommentsSheet
      kind={kind}
      recordKey={String(recordKey)}
      title={title}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "h-7 gap-1 px-1.5",
            count > 0 ? "text-foreground" : "text-muted-foreground",
            className,
          )}
          aria-label={count > 0 ? `Comments on ${title} (${count})` : `Comment on ${title}`}
          onClick={(e) => e.stopPropagation()}
        >
          <MessageSquareIcon className={cn("size-3.5", count > 0 && "fill-current/15")} />
          {count > 0 && <span className="text-xs tabular-nums">{count}</span>}
        </Button>
      }
    />
  );
}

/** The most records one call counts (`CountCommentsInput`). */
const MAX_COUNTED = 1000;

/** No counts: for staff who can't open the kind of record. */
const noCounts = Atom.make(AsyncResult.success<ReadonlyArray<{ key: string; count: number }>>([]));

/**
 * Each record's comment count, fetched once for a list's `keys`; 0 for those with none, and
 * for staff who can't open the kind of record.
 */
export function useCommentCounts(
  kind: CommentKind,
  keys: ReadonlyArray<string>,
): (key: string | number) => number {
  const { can } = useAccess();
  const allowed = can(COMMENT_KIND_PERMISSIONS[kind]) && keys.length > 0;
  const result = useAtomValue(
    allowed ? commentCountsQuery(kind, keys.slice(0, MAX_COUNTED)) : noCounts,
  );
  const rows = AsyncResult.getOrElse(result, () => []);
  const map = new Map(rows.map((r) => [r.key, r.count]));
  return (key) => map.get(String(key)) ?? 0;
}
