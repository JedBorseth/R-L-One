import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

/** Null while all is well. */
const MovedOn = createContext<string | null>(null);

const SAID =
  "This record changed while you had it open, and this can no longer be done to it. What you typed is still here to copy.";

/**
 * Shows a dialog while its action is allowed, and keeps it, saying what happened, when that stops:
 * somebody else issuing the invoice took the box away with everything typed in it. The server still
 * refuses the save.
 */
export function KeepOpen({
  when,
  open,
  movedOn = SAID,
  children,
}: {
  readonly when: boolean;
  readonly open: boolean;
  readonly movedOn?: string;
  readonly children: ReactNode;
}) {
  if (!when && !open) return null;
  return <MovedOn value={when ? null : movedOn}>{children}</MovedOn>;
}

/** Waits a moment: a person's own save ends the action too, and the box closes right after. */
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
