import { useAtomValue } from "@effect/atom-react";
import { FLOOR_NOTICE_DAYS, type FloorNoticeStatus, type Machine } from "@rl-one/domain";
import { isHandWork } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MegaphoneIcon } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { DialogHead, submits } from "@/components/dialog-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { dateTime } from "@/lib/format";
import { toastRefusal } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import {
  floorKey,
  floorNoticesAtom,
  sendFloorNoticeAtom,
  withdrawFloorNoticeAtom,
} from "@/rpc/floor";
import { machinesAtom } from "@/rpc/production";

/** The machines with a tablet: one per planning line, hand work aside, as the floor picks them. */
const useFloorLines = () =>
  AsyncResult.getOrElse(useAtomValue(machinesAtom), () => []).filter(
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
          <DialogHead title="Notice to the floor">
            It pops up on every machine's tablet, or on the ones you pick, and stays until somebody
            there closes it. It stops showing when you withdraw it, or after {FLOOR_NOTICE_DAYS}{" "}
            days.
          </DialogHead>
          {canCall("sendFloorNotice") && <SendForm />}
          <NoticeList notices={notices} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** One of the machines to send to, in when `on`. */
const Target = ({
  on,
  ...button
}: { readonly on: boolean } & Pick<
  ComponentProps<typeof Button>,
  "title" | "className" | "onClick" | "children"
>) => <Button size="sm" variant={on ? "default" : "outline"} aria-pressed={on} {...button} />;

function SendForm() {
  const { run, busy } = useSave(sendFloorNoticeAtom, [floorKey], toastRefusal);
  const lines = useFloorLines();
  const [message, setMessage] = useState("");
  // Empty: every machine.
  const [chosen, setChosen] = useState<ReadonlyArray<string>>([]);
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
      onSubmit={submits(async () => {
        if (text === "" || busy) return;
        const sent = await run({
          message: text,
          ...(chosen.length > 0 ? { machineCodes: chosen } : {}),
        });
        if (!sent) return;
        setMessage("");
        setChosen([]);
        toast.success(`Sent to ${toWhom}`);
      })}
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
          <Target on={chosen.length === 0} onClick={() => setChosen([])}>
            Every machine
          </Target>
          {lines.map(({ code, description }) => {
            const on = chosen.includes(code);
            return (
              <Target
                key={code}
                on={on}
                title={description}
                className="font-mono"
                onClick={() => setChosen(on ? chosen.filter((c) => c !== code) : [...chosen, code])}
              >
                {code}
              </Target>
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
  const lines = useFloorLines();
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
  const withdraw = useSave(withdrawFloorNoticeAtom, [floorKey], toastRefusal);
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
            disabled={withdraw.busy}
            onClick={() => withdraw.run({ noticeId: notice.id })}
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
