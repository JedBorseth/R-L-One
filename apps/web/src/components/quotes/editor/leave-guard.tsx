import { useBlocker } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Asks before leaving a screen with unsaved changes: in the app ("Leave without saving?") and
 * on closing or reloading the tab (the browser's own prompt). `shouldBlock` is read at the
 * moment of leaving, so a screen can let its own navigations (after a save) through. Moving
 * about the same page (its tabs and its comments, which change only `?` and `#`) never asks
 * with `withinPage`.
 */
export function LeaveGuard({
  shouldBlock,
  onSave,
  withinPage = false,
  title = "Leave without saving?",
  leaveLabel = "Leave without saving",
  description = "This quote has changes that are not saved. Leaving now throws them away.",
}: {
  readonly shouldBlock: () => boolean;
  /** Saves; resolves true when it worked. Without it there is no "Save and leave". */
  readonly onSave?: (() => Promise<boolean>) | undefined;
  /** Let a navigation to the same address path through: the page stays, and so do its changes. */
  readonly withinPage?: boolean | undefined;
  readonly title?: string | undefined;
  readonly leaveLabel?: string | undefined;
  readonly description?: string | undefined;
}) {
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      !(withinPage && current.pathname === next.pathname) && shouldBlock(),
    enableBeforeUnload: () => shouldBlock(),
    withResolver: true,
  });
  const [saving, setSaving] = useState(false);
  const open = blocker.status === "blocked";
  return (
    <Dialog open={open} onOpenChange={(o) => !o && blocker.reset?.()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => blocker.reset?.()}>
            Stay
          </Button>
          <Button variant="outline" onClick={() => blocker.proceed?.()}>
            {leaveLabel}
          </Button>
          {onSave && (
            <Button
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                const ok = await onSave();
                setSaving(false);
                if (ok) blocker.proceed?.();
                else blocker.reset?.();
              }}
            >
              {saving ? "Saving…" : "Save and leave"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
