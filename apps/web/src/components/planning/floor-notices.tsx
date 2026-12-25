import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { FLOOR_NOTICE_DAYS, type FloorNoticeStatus, type Machine } from "@rl-one/domain";
import { isHandWork } from "@rl-one/domain/literals";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MegaphoneIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import {
  floorKey,
  floorNoticesAtom,
  sendFloorNoticeAtom,
  withdrawFloorNoticeAtom,
} from "@/rpc/floor";
import { machinesAtom } from "@/rpc/production";

/** The machines with a tablet: one per planning line, hand work aside, as the floor picks them. */
const floorLines = (machines: ReadonlyArray<Machine>) =>
  machines.filter(
    (m) => m.active && m.planningResourceCode === null && !isHandWork(m.capabilities),
  );

/**
 * Tells every machine's tablet something at once: it pops up over the tablet until somebody
 * there closes it. Planning sees which tablets have.
 */
export function FloorNoticesButton() {
  const { canCall } = useAccess();
  const [open, setOpen] = useState(false);
  const notices = AsyncResult.getOrElse(useAtomValue(floorNoticesAtom), () => []);
  if (!canCall("floorNotices")) return null;
  return (
    <>
      <Button variant="outline" size="sm" className="h-8" onClick={() => setOpen(true)}>
        <MegaphoneIcon />
        Notice to the floor
        {notices.length > 0 && (
          <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-xs tabular">
            {notices.length}
          </span>
        )}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Notice to the floor</DialogTitle>
            <DialogDescription>
              It pops up on every machine's tablet, or on the ones you pick, and stays until
              somebody there closes it. It stops showing when you withdraw it, or after{" "}
              {FLOOR_NOTICE_DAYS} days.
            </DialogDescription>
          </DialogHeader>
          {canCall("sendFloorNotice") && <SendForm />}
          <NoticeList notices={notices} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function SendForm() {
  const send = useAtomSet(sendFloorNoticeAtom, { mode: "promiseExit" });
  const lines = floorLines(AsyncResult.getOrElse(useAtomValue(machinesAtom), () => []));
  const [message, setMessage] = useState("");
  // Empty: every machine.
  const [chosen, setChosen] = useState<ReadonlyArray<string>>([]);
  const [busy, setBusy] = useState(false);
  const text = message.trim();
  useDirtyDialog(text !== "");
  const toWhom =
    chosen.length === 0
      ? "every machine"
      : chosen.length === 1
        ? chosen[0]!
        : `${chosen.length} machines`;
  return (
    <form
      className="space-y-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (text === "" || busy) return;
        setBusy(true);
        const exit = await send({
          payload: { message: text, ...(chosen.length > 0 ? { machineCodes: chosen } : {}) },
          reactivityKeys: [floorKey],
        });
        setBusy(false);
        if (Exit.isSuccess(exit)) {
          setMessage("");
          setChosen([]);
          toast.success(`Sent to ${toWhom}`);
        } else toast.error(describeExit(exit));
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor="floor-notice-message" className="text-sm font-medium">
          Message
        </label>
        <Textarea
          id="floor-notice-message"
          value={message}
          maxLength={1000}
          rows={3}
          placeholder="e.g. Forklift is down until 10:00. Don't start jobs that need board brought in."
          onChange={(event) => setMessage(event.target.value)}
        />
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">Send to</legend>
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={chosen.length === 0 ? "default" : "outline"}
            aria-pressed={chosen.length === 0}
            onClick={() => setChosen([])}
          >
            Every machine
          </Button>
          {lines.map((m) => {
            const on = chosen.includes(m.code);
            return (
              <Button
                key={m.code}
                type="button"
                size="sm"
                variant={on ? "default" : "outline"}
                aria-pressed={on}
                title={m.description}
                className="font-mono"
                onClick={() =>
                  setChosen(on ? chosen.filter((c) => c !== m.code) : [...chosen, m.code])
                }
              >
                {m.code}
              </Button>
            );
          })}
        </div>
      </fieldset>
      <div className="flex justify-end">
        <Button type="submit" disabled={text === "" || busy}>
          <MegaphoneIcon />
          Send to {toWhom}
        </Button>
      </div>
    </form>
  );
}

function NoticeList({ notices }: { readonly notices: ReadonlyArray<FloorNoticeStatus> }) {
  const machines = AsyncResult.getOrElse(useAtomValue(machinesAtom), () => []);
  const lines = floorLines(machines);
  if (notices.length === 0) {
    return <p className="text-muted-foreground text-sm">No notice is showing on the floor.</p>;
  }
  return (
    <section aria-label="Showing on the floor" className="space-y-2">
      <h3 className="text-sm font-medium">Showing on the floor</h3>
      <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-md border">
        {notices.map((notice) => (
          <NoticeRow key={notice.id} notice={notice} lines={lines} />
        ))}
      </ul>
    </section>
  );
}

function NoticeRow({
  notice,
  lines,
}: {
  readonly notice: FloorNoticeStatus;
  readonly lines: ReadonlyArray<Machine>;
}) {
  const { canCall } = useAccess();
  const withdraw = useAtomSet(withdrawFloorNoticeAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const closed = new Set(notice.reads.map((r) => r.machineCode));
  const waiting = lines.filter(
    (m) => !closed.has(m.code) && (notice.machineCodes?.includes(m.code) ?? true),
  );
  return (
    <li className="space-y-2 p-3 text-sm">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium whitespace-pre-wrap">{notice.message}</p>
          <p className="text-muted-foreground text-xs">
            {notice.sentBy || "Someone"} · {dateTime(notice.sentAt)} · to{" "}
            {notice.machineCodes === null ? "every machine" : notice.machineCodes.join(", ")}
          </p>
        </div>
        {canCall("withdrawFloorNotice") && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const exit = await withdraw({
                payload: { noticeId: notice.id },
                reactivityKeys: [floorKey],
              });
              setBusy(false);
              if (Exit.isFailure(exit)) toast.error(describeExit(exit));
            }}
          >
            Withdraw
          </Button>
        )}
      </div>
      <p>
        <span className="font-medium">
          Closed on {notice.reads.length} of {notice.reads.length + waiting.length} tablets
        </span>
        {waiting.length > 0 && (
          <span className="text-muted-foreground">
            {" "}
            · still showing on{" "}
            {waiting.map((m, i) => (
              <span key={m.code}>
                {i > 0 && ", "}
                <Code>{m.code}</Code>
              </span>
            ))}
          </span>
        )}
      </p>
      {notice.reads.length > 0 && (
        <ul className="text-muted-foreground space-y-0.5 text-xs">
          {notice.reads.map((r) => (
            <li key={r.machineCode}>
              <Code>{r.machineCode}</Code> · {r.operatorName ?? r.readBy} · {dateTime(r.readAt)}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
