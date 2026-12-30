import { type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";

/** One of several emails looked over one after another: which, and what comes next. */
export interface EmailStep {
  /** From 1. */
  readonly at: number;
  readonly of: number;
  /** On to the next: this one was sent, or skipped. */
  readonly next: (sent: boolean) => void;
}

/**
 * Several emails, one after another, each previewed and sent (or skipped) on its own: nothing
 * goes that nobody looked at. `children` shows the email of one of `items`, which are taken as
 * they are when it opens; `onClose` follows the last one, or stopping before it.
 */
export function EmailSteps<T>({
  items: given,
  onClose,
  children,
}: {
  readonly items: ReadonlyArray<T>;
  /** `finished`: every one was sent or skipped. */
  readonly onClose: (finished: boolean) => void;
  readonly children: (item: T, step: EmailStep, stop: () => void) => ReactNode;
}) {
  const [items] = useState(given);
  const [at, setAt] = useState(0);
  const sent = useRef(0);
  const item = items[at];
  if (item === undefined) return null;
  const close = (finished: boolean) => {
    if (items.length > 1) {
      const left = items.length - sent.current;
      toast.info(
        `${sent.current} of ${items.length} emails sent${left > 0 ? `, ${left} not sent` : ""}`,
      );
    }
    onClose(finished);
  };
  const next = (wasSent: boolean) => {
    if (wasSent) sent.current += 1;
    if (at + 1 < items.length) setAt(at + 1);
    else close(true);
  };
  return children(item, { at: at + 1, of: items.length, next }, () => close(false));
}

/**
 * Documents in the emails they go in: one for each account, in the order given, and never more
 * than `most` in one.
 */
export const emailsByAccount = <T,>(
  documents: ReadonlyArray<T>,
  account: (document: T) => string,
  most: number,
): ReadonlyArray<ReadonlyArray<T>> => {
  const groups = new Map<string, Array<T>>();
  for (const d of documents) {
    const group = groups.get(account(d));
    if (group) group.push(d);
    else groups.set(account(d), [d]);
  }
  return [...groups.values()].flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / most) }, (_, i) =>
      group.slice(i * most, (i + 1) * most),
    ),
  );
};
