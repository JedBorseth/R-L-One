import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  boardName,
  type FloorJob,
  type RequestSheetsInput,
  SHEET_REQUEST_STATUS_LABELS,
  type SheetRequest,
  type SheetRequestLead,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ForkliftIcon, PackageIcon, Trash2Icon, TruckIcon } from "lucide-react";
import { useState } from "react";
import { STATUS_TONES, sheetText, timeText, whatText } from "@/components/forklift/model";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { jobSheetQuery } from "@/rpc/production";
import {
  cancelSheetRequestAtom,
  machineSheetRequestsQuery,
  requestSheetsAtom,
  sheetRequestKeys,
} from "@/rpc/sheet-requests";
import { lastKnown } from "./live";
import { Alert, bigButton, card, Flag, FloorDialog } from "./touch";

/** Steps that are not a machine: issuing material and booking to stock. */
const NOT_MACHINES = new Set(["ISM", "BTS"]);

const LEADS: ReadonlyArray<{ readonly minutes: SheetRequestLead; readonly label: string }> = [
  { minutes: 0, label: "Need now" },
  { minutes: 15, label: "In 15 min" },
  { minutes: 30, label: "In 30 min" },
];

const OTHER_TRIPS = [
  { what: "pallet_pickup", label: "Pick up pallets", icon: TruckIcon },
  { what: "empty_pallets", label: "Empty pallets", icon: PackageIcon },
  { what: "scrap", label: "Scrap removal", icon: Trash2Icon },
] as const;

/**
 * Request sheets (Trello card 1mJYpwWj): one tap asks the forklift driver for the job's next
 * load, now or in 15 or 30 minutes, with the sheet size, grade and quantity taken from the job.
 * A later step asks for the work of the machine before instead. Shows each request's status
 * (Requested, On the way, Delivered) and lets the operator cancel it. Nothing shows while the
 * line is not switched on for requests (Setup › Machines), so the tablet is unchanged.
 */
export function RequestSheetsButton({ job }: { readonly job: FloorJob }) {
  const { canCall } = useAccess();
  const state = lastKnown(useAtomValue(machineSheetRequestsQuery(job.machineCode)))?.value;
  const sheetResult = useAtomValue(jobSheetQuery(job.woNo));
  const sheet = lastKnown(sheetResult)?.value ?? null;
  const [open, setOpen] = useState(false);
  if (!state?.on || !canCall("requestSheets")) return null;

  // What to ask for depends on the step before: nothing is said until that is known.
  if (sheet === null && job.step?.no !== 1 && !AsyncResult.isFailure(sheetResult)) {
    return <Skeleton className="h-30 rounded-2xl" />;
  }

  // A later step needs what the machine before it made, not new sheets.
  const before = sheet?.operations
    .filter((o) => o.seq < job.seq && o.outsideProcess === null && !NOT_MACHINES.has(o.machineCode))
    .at(-1);
  const fromMachine = before?.machineCode ?? null;
  const board = job.board ?? null;
  const canLoad = fromMachine !== null || board !== null;
  const sheets =
    board && board.sheetsRequired > 0
      ? job.plannedQty > 0
        ? Math.ceil(
            (board.sheetsRequired * Math.min(job.remainingQty, job.plannedQty)) / job.plannedQty,
          )
        : board.sheetsRequired
      : null;
  const mine = state.requests.filter(
    (r) => r.operationId === job.operationId || (r.operationId === null && isOpen(r)),
  );
  const waiting = mine.some(
    (r) => r.operationId === job.operationId && r.status === "requested" && isLoad(r),
  );
  const title = fromMachine ? `Request work from ${fromMachine}` : "Request sheets";
  const loadText = fromMachine
    ? `${formatInteger(job.remainingQty)} from ${fromMachine}`
    : [
        sheets !== null ? `${formatInteger(sheets)} sheets` : null,
        sheetText(
          board?.sheetWidth16ths ?? job.sheetWidth16ths,
          board?.sheetLength16ths ?? job.sheetLength16ths,
        ),
        board ? boardName(board.grade, board.fluteCode) : null,
      ]
        .filter(Boolean)
        .join(" · ");

  return (
    <section aria-label="Forklift" className={cn(card, "space-y-3 p-5")}>
      <Button
        className={cn(bigButton, "h-20 w-full text-xl")}
        variant={waiting ? "outline" : "default"}
        onClick={() => setOpen(true)}
      >
        <ForkliftIcon className="size-7" />
        {canLoad ? (waiting ? "Waiting for the forklift" : title) : "Call the forklift"}
      </Button>
      {mine.length > 0 && (
        <ul className="divide-border divide-y" aria-label="Requests">
          {mine.map((r) => (
            <RequestRow key={r.id} request={r} />
          ))}
        </ul>
      )}
      {open && (
        <RequestDialog
          job={job}
          title={canLoad ? title : "Call the forklift"}
          loadText={canLoad ? loadText : null}
          waiting={waiting}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}

const isOpen = (r: SheetRequest) => r.status === "requested" || r.status === "on_the_way";
const isLoad = (r: SheetRequest) => r.kind === "sheets" || r.kind === "work";

function RequestDialog({
  job,
  title,
  loadText,
  waiting,
  onClose,
}: {
  readonly job: FloorJob;
  readonly title: string;
  /** What the load is; null when the job has nothing to bring (other trips only). */
  readonly loadText: string | null;
  /** A load for the step is still waiting for a driver. */
  readonly waiting: boolean;
  readonly onClose: () => void;
}) {
  const request = useAtomSet(requestSheetsAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async (
    what: RequestSheetsInput["what"],
    inMinutes: SheetRequestLead,
    key: string,
  ) => {
    setBusy(key);
    setError(null);
    const exit = await request({
      payload: { machineCode: job.machineCode, what, operationId: job.operationId, inMinutes },
      reactivityKeys: sheetRequestKeys,
    });
    setBusy(null);
    if (Exit.isSuccess(exit)) onClose();
    else setError(describeFailure(exit));
  };

  return (
    <FloorDialog
      title={title}
      description={
        <>
          Job <span className="font-mono">{job.woNo}</span>
          {loadText && <> · {loadText}</>}
        </>
      }
      onClose={onClose}
    >
      {error && <Alert>{error}</Alert>}
      {loadText !== null &&
        (waiting ? (
          <p className="bg-warning-soft text-warning-ink rounded-xl px-4 py-3 text-lg font-medium">
            A load for this job is waiting for a driver. Ask for the next one once it is on the way.
          </p>
        ) : (
          <fieldset>
            <legend className="mb-2 text-base font-medium">When do you need it?</legend>
            <div className="grid grid-cols-3 gap-3">
              {LEADS.map((lead) => (
                <Button
                  key={lead.minutes}
                  className={cn(bigButton, "h-20 text-xl")}
                  variant={lead.minutes === 0 ? "default" : "outline"}
                  disabled={busy !== null}
                  onClick={() => send("load", lead.minutes, `load-${lead.minutes}`)}
                >
                  {lead.label}
                </Button>
              ))}
            </div>
          </fieldset>
        ))}
      <fieldset>
        <legend className="mb-2 text-base font-medium">
          {loadText === null ? "What do you need?" : "Something else"}
        </legend>
        <div className="grid grid-cols-3 gap-3">
          {OTHER_TRIPS.map((trip) => (
            <Button
              key={trip.what}
              variant="outline"
              className={cn(bigButton, "h-auto min-h-16 px-3 whitespace-normal")}
              disabled={busy !== null}
              onClick={() => send(trip.what, 0, trip.what)}
            >
              <trip.icon />
              {trip.label}
            </Button>
          ))}
        </div>
      </fieldset>
    </FloorDialog>
  );
}

/** One request: what, its status and who has it, and Cancel while it is open. */
function RequestRow({ request: r }: { readonly request: SheetRequest }) {
  const cancel = useAtomSet(cancelSheetRequestAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const detail =
    r.status === "delivered" && r.deliveredAt
      ? `Delivered ${timeText(r.deliveredAt)}${r.deliveredByName ? ` by ${r.deliveredByName}` : ""}`
      : r.status === "on_the_way"
        ? `${r.takenByName ?? "A driver"} has it`
        : r.status === "cancelled"
          ? `Cancelled${r.cancelledAt ? ` ${timeText(r.cancelledAt)}` : ""}`
          : `Asked ${timeText(r.requestedAt)}${
              r.neededAt.getTime() - r.requestedAt.getTime() >= 60_000
                ? `, for ${timeText(r.neededAt)}`
                : ""
            }`;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-lg">
      <Flag tone={STATUS_TONES[r.status]}>{SHEET_REQUEST_STATUS_LABELS[r.status]}</Flag>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{whatText(r)}</span>
        <span className="text-muted-foreground block text-base">{detail}</span>
        {error && <span className="text-critical-ink block text-base">{error}</span>}
      </span>
      {isOpen(r) && (
        <Button
          variant="outline"
          className={cn(bigButton, "h-14 px-5")}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const exit = await cancel({
              payload: { requestId: r.id },
              reactivityKeys: sheetRequestKeys,
            });
            setBusy(false);
            if (!Exit.isSuccess(exit)) setError(describeFailure(exit));
          }}
        >
          Cancel
        </Button>
      )}
    </li>
  );
}
