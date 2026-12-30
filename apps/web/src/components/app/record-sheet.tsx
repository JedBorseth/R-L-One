import {
  type AttachmentKind,
  type CommentKind,
  canViewAttachments,
  HISTORY_KIND_PERMISSIONS,
  type HistoryKind,
} from "@rl-one/domain";
import { PaperclipIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { RecordFiles } from "@/components/app/record-files";
import { RowCommentsButton } from "@/components/comments/comments-button";
import { RecordHistory } from "@/components/history/history-sheet";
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

/**
 * A record's files and history in a side sheet, for one that is a row or a card instead of a
 * page (a trip, a CRM task, a return to a supplier). A record with a page shows them on its
 * tabs (`RecordTabs`).
 */
export function RecordSheetButton({
  kind,
  recordKey,
  title,
}: {
  readonly kind: HistoryKind & AttachmentKind;
  readonly recordKey: string | number;
  /** The record's name, as its buttons and sheet call it ("Trip RT-12"). */
  readonly title: string;
}) {
  const [open, setOpen] = useState(false);
  const { can } = useAccess();
  if (!can(HISTORY_KIND_PERMISSIONS[kind])) return null;
  const files = canViewAttachments(kind, can);
  const what = files ? "Files and history" : "History";
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground h-7 px-1.5"
          aria-label={`${what} of ${title}`}
          title={what}
          onClick={(e) => e.stopPropagation()}
        >
          <PaperclipIcon className="size-3.5" />
        </Button>
      </SheetTrigger>
      <SheetContent
        className="w-full gap-0 sm:max-w-xl"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <SheetHeader className="border-b px-6 py-5">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{what}</SheetDescription>
        </SheetHeader>
        {open && (
          <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-6 py-4">
            <RecordFiles kind={kind} recordKey={String(recordKey)} />
            <Panel title="History" description="Who changed what, newest first">
              <RecordHistory kind={kind} recordKey={String(recordKey)} />
            </Panel>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The comments, files and history of a record that is a row of a list, as two small buttons. */
export function RowRecordButtons({
  comments,
  ...record
}: {
  readonly kind: CommentKind & HistoryKind & AttachmentKind;
  readonly recordKey: string | number;
  readonly title: string;
  /** How many comments it has (`useCommentCounts`). */
  readonly comments: number;
  /** Opens its comments when the address's `#` starts with it (`RowCommentsButton`). */
  readonly anchor: string;
}) {
  const { kind, recordKey, title } = record;
  return (
    <span className="inline-flex items-center">
      <RowCommentsButton {...record} count={comments} />
      <RecordSheetButton kind={kind} recordKey={recordKey} title={title} />
    </span>
  );
}
