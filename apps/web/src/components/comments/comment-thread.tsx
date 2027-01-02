import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  COMMENT_KIND_LABELS,
  type Comment,
  type CommentKind,
  type CommentPosted,
  splitMentions,
} from "@rl-one/domain";
import { useRouterState } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MessageSquareIcon, PencilIcon, SendIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { WatchButton, WatcherNames } from "@/components/watching/watch-button";
import { useAccess } from "@/lib/access";
import { type CommentDraft, commentDraft, keepCommentDraft } from "@/lib/comment-drafts";
import { describeCause } from "@/lib/errors";
import { dateTime, initials, timeAgo } from "@/lib/format";
import type { StaffSuggestion } from "@/lib/staff-suggestions";
import { toastRefusal } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import {
  addCommentMutation,
  commentsKey,
  commentsQuery,
  deleteCommentMutation,
  editCommentMutation,
} from "@/rpc/comments";
import { notificationsKey } from "@/rpc/notifications";
import { MentionTextarea, mentionedIn } from "./mention-textarea";

/** What a comment that is added, changed or deleted refetches. */
const changedKeys = [commentsKey, notificationsKey];

/** The address's `#…`, without the `#`: `comment-12` when a notification was clicked. */
export const useLocationHash = () => useRouterState({ select: (s) => s.location.hash });

/** The comment the address points at (`#comment-12`, `#trip-4-comment-12`), if any. */
const linkedComment = (hash: string) => {
  const match = /(?:^#?|-)comment-(\d+)$/.exec(hash);
  return match ? Number(match[1]) : null;
};

/** Says who a comment's mentions didn't reach. */
const reportNotNotified = (posted: CommentPosted, kind: CommentKind) => {
  if (posted.notNotified.length === 0) return;
  const names = posted.notNotified.join(", ");
  const wasnt = posted.notNotified.length === 1 ? "wasn't" : "weren't";
  toast.warning(`${names} can't open this ${COMMENT_KIND_LABELS[kind]}, so ${wasnt} notified.`);
};

/**
 * A record's comments, oldest first, and a box to add one (docs/notifications.md). Each person
 * can change or delete their own.
 */
export function CommentThread({
  kind,
  recordKey,
  className,
  autoFocus = false,
  watchButton = true,
}: {
  readonly kind: CommentKind;
  readonly recordKey: string;
  readonly className?: string;
  readonly autoFocus?: boolean;
  /** False where the page has a Watch button of its own (`RecordTabs`). */
  readonly watchButton?: boolean;
}) {
  const result = useAtomValue(commentsQuery(kind, recordKey));
  return (
    <div className={cn("flex min-h-0 flex-col gap-3", className)} data-testid="comment-thread">
      <div className="flex items-center justify-between gap-2 empty:hidden">
        <WatcherNames kind={kind} recordKey={recordKey} />
        {watchButton && <WatchButton kind={kind} recordKey={recordKey} className="-mr-1 ml-auto" />}
      </div>
      {AsyncResult.builder(result)
        .onInitial(() => (
          <div className="grid gap-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ))
        .onFailure((cause) => <p className="text-destructive text-sm">{describeCause(cause)}</p>)
        .onSuccess((comments) => <CommentList comments={comments} kind={kind} />)
        .render()}
      <Composer
        key={`${kind} ${recordKey}`}
        kind={kind}
        recordKey={recordKey}
        autoFocus={autoFocus}
      />
    </div>
  );
}

function CommentList({
  comments,
  kind,
}: {
  readonly comments: ReadonlyArray<Comment>;
  readonly kind: CommentKind;
}) {
  const linked = linkedComment(useLocationHash());
  const mayMention = useAccess().canCall("listStaffDirectory");
  const scrolledTo = useRef<number | null>(null);
  const present = linked !== null && comments.some((c) => c.id === linked);
  useEffect(() => {
    if (linked === null || !present || scrolledTo.current === linked) return;
    scrolledTo.current = linked;
    document.getElementById(`comment-${linked}`)?.scrollIntoView({ block: "center" });
  }, [linked, present]);

  if (comments.length === 0) {
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-1 rounded-md border border-dashed px-4 py-6 text-center text-sm">
        <MessageSquareIcon className="size-5" />
        <p className="text-foreground font-medium">No comments yet</p>
        <p className="text-xs">
          {mayMention
            ? "Leave a note or ask a question. Type @ to mention someone and they'll be notified."
            : "Leave a note or ask a question. R&L Packaging is notified."}
        </p>
      </div>
    );
  }
  return (
    <ol className="grid gap-3" aria-label="Comments">
      {comments.map((comment) => (
        <CommentItem
          key={comment.id}
          comment={comment}
          kind={kind}
          highlighted={comment.id === linked}
        />
      ))}
    </ol>
  );
}

function CommentItem({
  comment,
  kind,
  highlighted,
}: {
  readonly comment: Comment;
  readonly kind: CommentKind;
  readonly highlighted: boolean;
}) {
  const { user } = useAccess();
  const mine = comment.authorEmail.toLowerCase() === user.email.toLowerCase();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const remove = useAtomSet(deleteCommentMutation, { mode: "promiseExit" });

  return (
    <li
      id={`comment-${comment.id}`}
      data-testid="comment"
      className={cn(
        "flex scroll-mt-24 gap-2.5 rounded-md px-1 py-1 transition-colors",
        highlighted && "bg-warning-soft/60 ring-warning/40 ring-1",
      )}
    >
      <span
        aria-hidden
        className="bg-muted text-muted-foreground mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-[0.7rem] font-semibold"
      >
        {initials(comment.authorName || comment.authorEmail)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-medium">{comment.authorName || comment.authorEmail}</span>
          <time
            className="text-muted-foreground text-xs"
            dateTime={comment.createdAt.toISOString()}
            title={dateTime(comment.createdAt)}
          >
            {timeAgo(comment.createdAt)}
          </time>
          {comment.editedAt && (
            <span className="text-muted-foreground text-xs" title={dateTime(comment.editedAt)}>
              (edited)
            </span>
          )}
          {mine && !editing && (
            <span className="ml-auto flex gap-0.5">
              {(
                [
                  ["Edit comment", PencilIcon, setEditing],
                  ["Delete comment", Trash2Icon, setConfirming],
                ] as const
              ).map(([label, Icon, open]) => (
                <Button
                  key={label}
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground size-6"
                  aria-label={label}
                  onClick={() => open(true)}
                >
                  <Icon className="size-3.5" />
                </Button>
              ))}
            </span>
          )}
        </div>
        {editing ? (
          <EditComment comment={comment} kind={kind} onDone={() => setEditing(false)} />
        ) : (
          <p className="text-sm break-words whitespace-pre-wrap">
            {splitMentions(comment.body, comment.mentions).map((part, i) => (
              <span
                key={i}
                className={
                  part.mention ? "bg-info-soft text-info-ink rounded px-0.5 font-medium" : undefined
                }
              >
                {part.text}
              </span>
            ))}
          </p>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Delete this comment?"
        description="It goes for everyone, with the notifications it sent."
        confirmLabel="Delete comment"
        onConfirm={() => remove({ payload: { id: comment.id }, reactivityKeys: changedKeys })}
      />
    </li>
  );
}

function EditComment({
  comment,
  kind,
  onDone,
}: {
  readonly comment: Comment;
  readonly kind: CommentKind;
  readonly onDone: () => void;
}) {
  const [body, setBody] = useState(comment.body);
  const [picked, setPicked] = useState<ReadonlyArray<StaffSuggestion>>(comment.mentions);
  const edit = useSave(editCommentMutation, changedKeys, toastRefusal);

  const save = async () => {
    const text = body.trim();
    if (text === "" || edit.busy) return;
    const saved = await edit.run({
      id: comment.id,
      body: text,
      mentions: mentionedIn(text, picked).map((p) => p.email),
    });
    if (!saved) return;
    reportNotNotified(saved.value, kind);
    onDone();
  };

  return (
    <div className="mt-1 grid gap-2">
      <MentionTextarea
        aria-label="Edit comment"
        value={body}
        onChange={setBody}
        picked={picked}
        onPick={(p) => setPicked((all) => [...all, p])}
        onSubmit={() => void save()}
        autoFocus
        maxLength={4000}
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onDone} disabled={edit.busy}>
          Cancel
        </Button>
        <Button size="sm" onClick={() => void save()} disabled={edit.busy || body.trim() === ""}>
          Save
        </Button>
      </div>
    </div>
  );
}

function Composer({
  kind,
  recordKey,
  autoFocus,
}: {
  readonly kind: CommentKind;
  readonly recordKey: string;
  readonly autoFocus: boolean;
}) {
  const mayMention = useAccess().canCall("listStaffDirectory");
  const draftKey = `${kind} ${recordKey}`;
  const [draft, setDraft] = useState(() => commentDraft(draftKey));
  const { body, picked } = draft;
  const latest = useRef(draft);
  const change = (patch: Partial<CommentDraft>) => {
    latest.current = { ...latest.current, ...patch };
    keepCommentDraft(draftKey, latest.current);
    setDraft(latest.current);
  };
  const add = useSave(addCommentMutation, changedKeys, toastRefusal);

  const send = async () => {
    const text = body.trim();
    if (text === "" || add.busy) return;
    const saved = await add.run({
      kind,
      key: recordKey,
      body: text,
      mentions: mentionedIn(text, picked).map((p) => p.email),
      ...(draft.unanswered === text ? { again: true } : {}),
    });
    if (!saved) return change({ unanswered: text });
    // Words typed while it was sending stay in the box.
    const now = latest.current.body;
    change({
      body: now.startsWith(body) ? now.slice(body.length).trimStart() : now,
      unanswered: undefined,
    });
    reportNotNotified(saved.value, kind);
  };

  return (
    <div className="grid gap-2">
      <MentionTextarea
        aria-label="Add a comment"
        placeholder={mayMention ? "Write a comment… type @ to mention someone" : "Write a comment…"}
        value={body}
        onChange={(next) => change({ body: next })}
        picked={picked}
        onPick={(p) => change({ picked: [...latest.current.picked, p] })}
        onSubmit={() => void send()}
        autoFocus={autoFocus}
        maxLength={4000}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground hidden text-xs sm:inline">Ctrl+Enter to send</span>
        <Button
          size="sm"
          className="ml-auto"
          onClick={() => void send()}
          disabled={add.busy || body.trim() === ""}
        >
          <SendIcon />
          Comment
        </Button>
      </div>
    </div>
  );
}
