import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

/** What to say on top of a box whose record moved on under it; null while all is well. */
const MovedOn = createContext<string | null>(null);

const SAID =
  "This record changed while you had it open, and this can no longer be done to it. What you typed is still here to copy.";

/**
 * Shows a dialog while its action is allowed, and keeps it when that stops with the dialog open.
 * Somebody else issuing the invoice, or cancelling the order, used to take the box away with
 * everything typed in it. Now the box stays and says what happened. The server still refuses the
 * save.
 */
export function KeepOpen({
  when,
  open,
  movedOn = SAID,
  children,
}: {
  /** Whether the record, as it is now, allows the action. */
  readonly when: boolean;
  readonly open: boolean;
  /** What to say when it no longer does. */
  readonly movedOn?: string;
  readonly children: ReactNode;
}) {
  if (!when && !open) return null;
  return <MovedOn value={when ? null : movedOn}>{children}</MovedOn>;
}

/**
 * The notice itself, shown by `DialogContent`. It waits a moment: a person's own save also ends
 * the action, and the box closes by itself right after.
 */
export function MovedOnNotice() {
  const said = useContext(MovedOn);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (said === null) {
      setLate(false);
      return;
    }
    const timer = setTimeout(() => setLate(true), 1200);
    return () => clearTimeout(timer);
  }, [said]);
  if (said === null || !late) return null;
  return (
    <p
      role="alert"
      data-testid="moved-on"
      className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm"
    >
      {said}
    </p>
  );
}
