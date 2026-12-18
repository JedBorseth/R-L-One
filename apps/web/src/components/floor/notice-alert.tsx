import { useAtomSet } from "@effect/atom-react";
import { BUSINESS_TIME_ZONE, type FloorNotice } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import { MegaphoneIcon } from "lucide-react";
import { useState } from "react";
import { describeFailure } from "@/components/production/status";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { closeFloorNoticeAtom, floorKey } from "@/rpc/floor";
import { Alert, bigButton } from "./touch";

const isNotFound = (failure: unknown) =>
  typeof failure === "object" &&
  failure !== null &&
  "_tag" in failure &&
  failure._tag === "NotFound";

const sentAt = new Intl.DateTimeFormat("en-CA", {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: BUSINESS_TIME_ZONE,
});

/**
 * A notice from planning, over everything on the tablet until somebody presses Got it: a
 * touch outside or Escape does not close it. The oldest shows first, one at a time.
 */
export function NoticeAlert({
  notices,
  machineCode,
  operatorCode,
}: {
  readonly notices: ReadonlyArray<FloorNotice>;
  /** The tablet's line. */
  readonly machineCode: string;
  /** Who is running the machine, if anyone said. */
  readonly operatorCode: string | null;
}) {
  const close = useAtomSet(closeFloorNoticeAtom, { mode: "promiseExit" });
  // Closed here, so it goes at once rather than at the next fetch.
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = notices.filter((n) => !closed.has(n.id));
  const notice = open[0];
  if (!notice) return null;

  const gotIt = async () => {
    setBusy(true);
    setError(null);
    const exit = await close({
      payload: {
        noticeId: notice.id,
        machineCode,
        ...(operatorCode !== null ? { operatorCode } : {}),
      },
      reactivityKeys: [floorKey],
    });
    setBusy(false);
    // Withdrawn meanwhile: it is gone anyway.
    if (Exit.isSuccess(exit) || isNotFound(Cause.squash(exit.cause))) {
      setClosed((ids) => new Set([...ids, notice.id]));
    } else setError(describeFailure(exit));
  };

  return (
    <AlertDialog open>
      <AlertDialogContent
        onEscapeKeyDown={(event) => event.preventDefault()}
        className="border-warning-ink/40 bg-warning-soft text-warning-ink touch-manipulation gap-6 rounded-2xl border-4 p-6 select-none sm:max-w-2xl sm:p-8"
      >
        <div className="flex items-start gap-4">
          <MegaphoneIcon className="size-10 shrink-0" />
          <div className="min-w-0 space-y-1">
            <AlertDialogTitle className="text-3xl font-semibold tracking-[-0.02em]">
              Notice from planning
              {open.length > 1 && (
                <span className="text-xl font-medium"> · 1 of {open.length}</span>
              )}
            </AlertDialogTitle>
            <p className="text-lg opacity-85">
              {notice.sentBy || "Planning"} · {sentAt.format(notice.sentAt)}
            </p>
          </div>
        </div>
        <AlertDialogDescription className="text-foreground text-2xl leading-snug font-medium whitespace-pre-wrap">
          {notice.message}
        </AlertDialogDescription>
        {error && <Alert>{error}</Alert>}
        <Button className={cn(bigButton, "h-20 text-2xl")} disabled={busy} onClick={gotIt}>
          Got it
        </Button>
      </AlertDialogContent>
    </AlertDialog>
  );
}
