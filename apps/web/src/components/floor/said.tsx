import { CircleCheckIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { bigButton } from "./touch";

/** What a button just did, with a button to press next when there is one. */
export interface Said {
  readonly message: string;
  readonly action?: { readonly label: string; readonly onClick: () => void } | undefined;
}

/** How long it stays: longer when there is something to press. */
const SHOWN_MS = 8_000;
const SHOWN_WITH_ACTION_MS = 30_000;

/** The last thing said on the machine's screen; it goes by itself. */
export const useSaid = () => {
  const [said, setSaid] = useState<Said | null>(null);
  useEffect(() => {
    if (said === null) return;
    const id = setTimeout(() => setSaid(null), said.action ? SHOWN_WITH_ACTION_MS : SHOWN_MS);
    return () => clearTimeout(id);
  }, [said]);
  return { said, say: setSaid, clear: useCallback(() => setSaid(null), []) };
};

/**
 * Said under the list or the job, in a place of its own: a toast lay over the clock and Search,
 * or over the buttons, for as long as it was up.
 */
export function SaidNotice({
  said,
  onDismiss,
}: {
  readonly said: Said | null;
  readonly onDismiss: () => void;
}) {
  return (
    <div role="status" aria-label="Just done" className="empty:hidden mx-4 my-2 wide:mr-3">
      {said !== null && (
        <div className="bg-success-soft text-success-ink flex items-center gap-3 rounded-2xl px-4 py-2 text-lg font-medium">
          <CircleCheckIcon className="size-6 shrink-0" />
          <span className="min-w-0 flex-1">{said.message}</span>
          {said.action && (
            <Button
              type="button"
              className={`${bigButton} h-14`}
              onClick={() => {
                said.action?.onClick();
                onDismiss();
              }}
            >
              {said.action.label}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            className="size-14 shrink-0"
            aria-label="Dismiss"
            onClick={onDismiss}
          >
            <XIcon className="size-6" />
          </Button>
        </div>
      )}
    </div>
  );
}
