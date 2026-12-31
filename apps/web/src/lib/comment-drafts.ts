import type { StaffSuggestion } from "@/lib/staff-suggestions";

/** A comment being written. */
export interface CommentDraft {
  readonly body: string;
  /** Staff picked from the `@` list. */
  readonly picked: ReadonlyArray<StaffSuggestion>;
  /** The comment sent whose answer never came: sending it again must not post it twice. */
  readonly unanswered?: string | undefined;
}

/** Comments being written, by record: looking at another tab or screen must not lose one. */
const drafts = new Map<string, CommentDraft>();

const EMPTY: CommentDraft = { body: "", picked: [] };

export const commentDraft = (key: string): CommentDraft => drafts.get(key) ?? EMPTY;

export const keepCommentDraft = (key: string, draft: CommentDraft): void => {
  if (draft.body === "") drafts.delete(key);
  else drafts.set(key, draft);
};

/** Whether any comment is half written. */
export const hasCommentDrafts = (): boolean => drafts.size > 0;

/** Forgets them all, when somebody signs out. */
export const clearCommentDrafts = (): void => drafts.clear();
