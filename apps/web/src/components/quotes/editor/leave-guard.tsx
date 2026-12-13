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
 * Asks before leaving a quote with unsaved changes: in the app ("Leave without saving?") and
 * on closing or reloading the tab (the browser's own prompt). `shouldBlock` is read at the
 * moment of leaving, so a screen can let its own navigations (after a save) through.
 */
export function LeaveGuard({
  shouldBlock,
  onSave,
}: {
  readonly shouldBlock: () => boolean;
  /** Saves; resolves true when it worked. */
  readonly onSave: () => Promise<boolean>;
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
          <DialogDescription>
            This quote has changes that are not saved. Leaving now throws them away.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => blocker.reset?.()}>
            Stay
          </Button>
          <Button variant="outline" onClick={() => blocker.proceed?.()}>
            Leave without saving
          </Button>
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
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
