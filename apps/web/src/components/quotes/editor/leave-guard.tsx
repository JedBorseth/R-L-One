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
 * moment of leaving, so a screen can let its own navigations (after a save) through.
 */
export function LeaveGuard({
  shouldBlock,
  onSave,
  description = "This quote has changes that are not saved. Leaving now throws them away.",
}: {
  readonly shouldBlock: () => boolean;
  /** Saves; resolves true when it worked. Without it there is no "Save and leave". */
  readonly onSave?: (() => Promise<boolean>) | undefined;
  readonly description?: string | undefined;
}) {
  const blocker = useBlocker({
    shouldBlockFn: () => shouldBlock(),
    enableBeforeUnload: () => shouldBlock(),
    withResolver: true,
  });
  const [saving, setSaving] = useState(false);
  const open = blocker.status === "blocked";
  return (
    <Dialog open={open} onOpenChange={(o) => !o && blocker.reset?.()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Leave without saving?</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => blocker.reset?.()}>
            Stay
          </Button>
          <Button variant="outline" onClick={() => blocker.proceed?.()}>
            Leave without saving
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
