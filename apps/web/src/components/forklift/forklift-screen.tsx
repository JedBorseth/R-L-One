import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  boardName,
  type ForkliftBoard,
  type ForkliftJob,
  type ForkliftMachine,
  type ForkliftRunning,
  SHEET_REQUEST_STATUS_LABELS,
  type SheetRequest,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  CalendarClockIcon,
  ForkliftIcon,
  Volume2Icon,
  VolumeOffIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { ItemFlags } from "@/components/item-flags";
import { describeFailure } from "@/components/production/status";
import { palletNumber } from "@/components/stock/pallet-columns";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { useTakesScans } from "@/lib/scans";
import { useTouchScreen } from "@/lib/touch-screen";
import { cn } from "@/lib/utils";
import {
  deliverSheetRequestAtom,
  forkliftBoardAtom,
  sheetRequestKeys,
  takeSheetRequestAtom,
} from "@/rpc/sheet-requests";
import {
  agoText,
  byUrgency,
  STATUS_TONES,
  sheetsText,
  sheetText,
  sinceText,
  timeText,
  useNow,
  whatText,
} from "./model";

const MovePalletDialog = openedLater(() =>
  import("@/components/stock/move-pallet-dialog").then((m) => m.MovePalletDialog),
);

/**
 * The Forklift screen (Trello card 1mJYpwWj): a tablet on the forklift, used while it is
 * stopped. The machines' requests at the top, most urgent first with how long each has waited,
 * then what each machine is running and what is next, the sheets to stage and the sheets not in
 * yet. Large text, a sound for a new request, no prices and no board locations.
 */
export function ForkliftScreen() {
  useTouchScreen();
  const result = useAtomValue(forkliftBoardAtom);
  const board = AsyncResult.isSuccess(result)
    ? result.value
    : AsyncResult.isFailure(result) && result.previousSuccess._tag === "Some"
      ? result.previousSuccess.value.value
      : null;
  const { can, canCall } = useAccess();
  /** Move a pallet is open: on the pallet whose tag was scanned, or asking for one. */
  const [moving, setMoving] = useState<{ readonly palletId: number | null } | null>(null);
  const canMove = canCall("movePallet");
  // A load tag scanned here is a pallet to move, without opening the window first.
  useTakesScans((code) => {
    const palletId = canMove ? palletNumber(code) : null;
    return palletId === null ? null : () => setMoving({ palletId });
  });
  const [sound, setSound] = useSound();
  useChime(board, sound);

  return (
    <main className="bg-background min-h-dvh touch-manipulation p-4 text-lg sm:p-6">
      <header className="mb-5 flex flex-wrap items-center gap-3">
        <Button variant="outline" size="lg" className="h-14" asChild>
          <Link to="/" aria-label="Leave the Forklift screen">
            <ArrowLeftIcon />
          </Link>
        </Button>
        <h1 className="text-3xl font-semibold tracking-[-0.02em]">Forklift</h1>
        {board && <span className="text-muted-foreground">{formatDate(board.today)}</span>}
        <div className="ml-auto flex flex-wrap gap-3">
          {can("stock.view") && (
            <Button variant="outline" size="lg" className="h-14 text-lg" asChild>
              <Link to="/expected-deliveries/forklift">
                <CalendarClockIcon />
                Deliveries coming in
              </Link>
            </Button>
          )}
          {canMove && (
            <Button
              variant="outline"
              size="lg"
              className="h-14 text-lg"
              onClick={() => setMoving({ palletId: null })}
            >
              <ForkliftIcon />
              Move a pallet
            </Button>
          )}
          <Button
            variant={sound ? "outline" : "default"}
            size="lg"
            className="h-14 text-lg"
            aria-pressed={sound}
            onClick={() => setSound(!sound)}
          >
            {sound ? <Volume2Icon /> : <VolumeOffIcon />}
            {sound ? "Sound on" : "Turn sound on"}
          </Button>
        </div>
      </header>
      <MovePalletDialog
        open={moving !== null}
        onOpenChange={(open) => !open && setMoving(null)}
        startWith={moving?.palletId ?? undefined}
        touch
      />
      {board === null ? (
        AsyncResult.isFailure(result) ? (
          <p className="text-critical-ink">The Forklift screen could not be loaded. Try again.</p>
        ) : (
          <div className="space-y-4" role="status" aria-label="Loading">
            <Skeleton className="h-40 rounded-2xl" />
            <Skeleton className="h-[50dvh] rounded-2xl" />
          </div>
        )
      ) : (
        <div className="space-y-8">
          <Requests requests={board.requests} />
          <Machines machines={board.machines} />
          <Staging machines={board.machines} />
        </div>
      )}
    </main>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  readonly title: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-4">
        <h2 className="text-2xl font-semibold">{title}</h2>
        {aside && <span className="text-muted-foreground text-base">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** The job in a line: number, customer, item and its flags. */
function JobLine({
  woNo,
  customerName,
  partNo,
  flagIds,
}: {
  readonly woNo: number | null;
  readonly customerName: string | null;
  readonly partNo: string | null;
  readonly flagIds: ReadonlyArray<number>;
}) {
  if (woNo === null) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>
        Job <span className="font-mono font-semibold">{woNo}</span>
      </span>
      <span className="min-w-0 truncate">{customerName ?? "Stock job"}</span>
      {partNo && <span className="text-muted-foreground font-mono">{partNo}</span>}
      <ItemFlags ids={flagIds} variant="touch" />
    </span>
  );
}

function Requests({ requests }: { readonly requests: ReadonlyArray<SheetRequest> }) {
  const now = useNow();
  const sorted = useMemo(() => [...requests].sort(byUrgency), [requests]);
  const waiting = requests.filter((r) => r.status === "requested").length;
  return (
    <Section
      title="Requests"
      aside={waiting === 0 ? "Nothing waiting" : `${waiting} waiting for a driver`}
    >
      {sorted.length === 0 ? (
        <p className="bg-muted text-muted-foreground rounded-2xl p-6 text-xl">
          No requests. The machines ask from their tablets.
        </p>
      ) : (
        <ul className="space-y-3">
          {sorted.map((r) => (
            <RequestCard key={r.id} request={r} now={now} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function RequestCard({
  request: r,
  now,
}: {
  readonly request: SheetRequest;
  readonly now: number;
}) {
  const { canCall } = useAccess();
  const take = useAtomSet(takeSheetRequestAtom, { mode: "promiseExit" });
  const deliver = useAtomSet(deliverSheetRequestAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = r.status === "requested" || r.status === "on_the_way";
  const canAct = canCall("takeSheetRequest");
  const late = open && r.neededAt.getTime() <= now;
  const act = async (which: "take" | "deliver") => {
    setBusy(true);
    setError(null);
    const call = which === "take" ? take : deliver;
    const exit = await call({ payload: { requestId: r.id }, reactivityKeys: sheetRequestKeys });
    setBusy(false);
    if (!Exit.isSuccess(exit)) setError(describeFailure(exit));
  };
  return (
    <li
      aria-label={`Request from ${r.machineCode}`}
      className={cn(
        "bg-card text-card-foreground shadow-card flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border-l-8 p-4",
        r.status === "requested"
          ? late
            ? "border-l-critical-ink"
            : "border-l-warning-ink"
          : r.status === "on_the_way"
            ? "border-l-info-ink"
            : "border-l-transparent opacity-60",
      )}
    >
      <div className="w-28 shrink-0">
        <p className="font-mono text-3xl font-semibold">{r.machineCode}</p>
        <p className="text-muted-foreground truncate text-base">{r.machineDescription}</p>
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-2xl font-semibold">{whatText(r)}</p>
        <JobLine
          woNo={r.woNo}
          customerName={r.customerName}
          partNo={r.partNo}
          flagIds={r.flagIds}
        />
        <p className="text-muted-foreground text-base">
          <StatusBadge tone={STATUS_TONES[r.status]} className="mr-2 align-middle text-sm">
            {SHEET_REQUEST_STATUS_LABELS[r.status]}
          </StatusBadge>
          {r.status === "requested" && (
            <>
              Waiting {agoText(r.requestedAt, now)}
              {r.neededAt.getTime() > now ? (
                <>, needed at {timeText(r.neededAt)}</>
              ) : (
                <span className={cn(late && "text-critical-ink font-medium")}>, needed now</span>
              )}
            </>
          )}
          {r.status === "on_the_way" && (
            <>
              {r.takenByName ?? "A driver"} took it {r.takenAt && sinceText(r.takenAt, now)} · asked{" "}
              {sinceText(r.requestedAt, now)}
            </>
          )}
          {r.status === "delivered" && r.deliveredAt && (
            <>
              Delivered {timeText(r.deliveredAt)}
              {r.deliveredByName && <> by {r.deliveredByName}</>}
            </>
          )}
          {r.status === "cancelled" && (
            <>
              Cancelled {r.cancelledAt && timeText(r.cancelledAt)}
              {r.cancelledByName && <> by {r.cancelledByName}</>}
            </>
          )}
        </p>
        {error && <p className="text-critical-ink text-base font-medium">{error}</p>}
      </div>
      {open && canAct && (
        <div className="flex shrink-0 gap-3">
          {r.status === "requested" && (
            <Button
              variant="outline"
              className="h-16 rounded-xl px-6 text-xl font-semibold"
              disabled={busy}
              onClick={() => act("take")}
            >
              Got it
            </Button>
          )}
          <Button
            className="bg-success hover:bg-success/90 h-16 rounded-xl px-6 text-xl font-semibold text-black"
            disabled={busy}
            onClick={() => act("deliver")}
          >
            Delivered
          </Button>
        </div>
      )}
    </li>
  );
}

const TIMER_LABELS: Record<ForkliftRunning["kind"], string> = {
  setup: "Setting up",
  run: "Running",
  down: "Down",
};

/** "1,250 sheets · 48″ × 80″ · ECT 32 C", or "800 from GL1" on a later step. */
const loadText = (job: ForkliftJob) =>
  job.fromMachineCode !== null
    ? `${formatInteger(job.remainingQty)} from ${job.fromMachineCode}`
    : [
        job.sheetsNeeded !== null ? sheetsText(job.sheetsNeeded) : null,
        sheetText(job.sheetWidth16ths, job.sheetLength16ths),
        job.board ? boardName(job.board.grade, job.board.fluteCode) : null,
      ]
        .filter(Boolean)
        .join(" · ");

function Machines({ machines }: { readonly machines: ReadonlyArray<ForkliftMachine> }) {
  return (
    <Section
      title="Machines"
      aside="What is left is a guide: it is only as good as the counts booked."
    >
      {machines.length === 0 ? (
        <p className="text-muted-foreground">Nothing is running or planned.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {machines.map((m) => (
            <MachineCard key={m.machineCode} machine={m} />
          ))}
        </div>
      )}
    </Section>
  );
}

function MachineCard({ machine: m }: { readonly machine: ForkliftMachine }) {
  return (
    <article
      aria-label={`Machine ${m.machineCode}`}
      className="bg-card text-card-foreground shadow-card space-y-3 rounded-2xl p-4"
    >
      <header className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="font-mono text-2xl font-semibold">{m.machineCode}</h3>
        <span className="text-muted-foreground">{m.description}</span>
        {m.requestsOn && (
          <StatusBadge tone="info" className="ml-auto text-sm">
            Takes requests
          </StatusBadge>
        )}
      </header>
      {m.running.length === 0 ? (
        <p className="text-muted-foreground">Nothing running</p>
      ) : (
        m.running.map((r) => (
          <div key={r.job.operationId} className="bg-muted/60 space-y-1 rounded-xl p-3">
            <p className="text-base font-medium">
              {r.paused ? "Paused" : TIMER_LABELS[r.kind]} · {r.operatorName}
            </p>
            <JobLine
              woNo={r.job.woNo}
              customerName={r.job.customerName}
              partNo={r.job.partNo}
              flagIds={r.job.flagIds}
            />
            <p className="text-xl font-semibold tabular">
              About {formatInteger(r.job.remainingQty)} left
              <span className="text-muted-foreground text-base font-normal">
                {" "}
                of {formatInteger(r.job.plannedQty)}
                {r.job.sheetsNeeded !== null && <>, ~{sheetsText(r.job.sheetsNeeded)}</>}
              </span>
            </p>
          </div>
        ))
      )}
      {m.next.length > 0 && (
        <div>
          <h4 className="text-muted-foreground text-base font-medium">Next</h4>
          <ol className="divide-border divide-y">
            {m.next.slice(0, 2).map((job) => (
              <li key={job.operationId} className="space-y-0.5 py-2">
                <JobLine
                  woNo={job.woNo}
                  customerName={job.customerName}
                  partNo={job.partNo}
                  flagIds={job.flagIds}
                />
                <p className="font-semibold">{loadText(job) || "No board"}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
    </article>
  );
}

/** A first step that needs board: what the forklift brings to the machine. */
const needsSheets = (job: ForkliftJob) =>
  job.fromMachineCode === null && job.board !== null && job.board.state !== "not_needed";

function Staging({ machines }: { readonly machines: ReadonlyArray<ForkliftMachine> }) {
  const upcoming = machines.flatMap((m) =>
    m.next.filter(needsSheets).map((job) => ({ machine: m.machineCode, job })),
  );
  const stage = upcoming.filter((u) => u.job.board!.inStock && u.job.deliveredAt === null);
  const notIn = upcoming.filter((u) => !u.job.board!.inStock);
  return (
    <div className="grid gap-8 xl:grid-cols-2">
      <Section title="Stage next" aside="Sheets in, not yet delivered to the machine">
        <JobTable rows={stage} empty="Nothing to stage." />
      </Section>
      <Section title="Not in yet" aside="Next jobs still waiting on board">
        <JobTable rows={notIn} empty="Every next job's board is in." eta />
      </Section>
    </div>
  );
}

function JobTable({
  rows,
  empty,
  eta = false,
}: {
  readonly rows: ReadonlyArray<{ readonly machine: string; readonly job: ForkliftJob }>;
  readonly empty: string;
  readonly eta?: boolean;
}) {
  if (rows.length === 0) return <p className="text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-hidden rounded-xl border">
      {/* On a phone each job is a block of its own lines, inside the screen. */}
      <table className="w-full text-left max-sm:block">
        <thead className="bg-muted/50 text-muted-foreground text-base max-sm:hidden">
          <tr>
            <th className="px-3 py-2 font-medium">Machine</th>
            <th className="px-3 py-2 font-medium">Job</th>
            <th className="px-3 py-2 font-medium">Sheets</th>
            <th className="px-3 py-2 font-medium">{eta ? "Expected" : "Runs"}</th>
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {rows.map(({ machine, job }) => (
            <tr
              key={job.operationId}
              className="border-t align-top max-sm:flex max-sm:flex-wrap max-sm:gap-x-4 max-sm:gap-y-1 max-sm:p-3 max-sm:first:border-t-0 max-sm:*:p-0"
            >
              <td className="px-3 py-3 font-mono text-xl font-semibold">{machine}</td>
              <td className="px-3 py-3 max-sm:w-full max-sm:min-w-0">
                <JobLine
                  woNo={job.woNo}
                  customerName={job.customerName}
                  partNo={job.partNo}
                  flagIds={job.flagIds}
                />
              </td>
              <td className="px-3 py-3 font-semibold">{loadText(job) || "—"}</td>
              <td className="px-3 py-3 whitespace-nowrap">
                {eta ? <EtaText job={job} /> : formatDate(job.plannedOn)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EtaText({ job }: { readonly job: ForkliftJob }) {
  const eta = job.boardEta;
  if (!eta) {
    return (
      <span className="text-critical-ink font-medium">
        {job.board?.state === "to_order" ? "Not ordered" : "No date"}
      </span>
    );
  }
  return (
    <span className="space-y-0.5">
      <span className="block font-semibold">
        {formatDate(eta.etaOn)}
        {eta.etaPart && <> {eta.etaPart.toUpperCase()}</>}
      </span>
      <span className="text-muted-foreground block text-base">
        {eta.confirmed ? "Confirmed" : "Not confirmed"} · PO {eta.poNo}
      </span>
    </span>
  );
}

const SOUND_KEY = "rl-one.forklift.sound";

/** Whether the tablet chimes for a new request, kept on the device. */
function useSound(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(SOUND_KEY) === "on";
    } catch {
      return false;
    }
  });
  return [
    on,
    (next) => {
      setOn(next);
      try {
        localStorage.setItem(SOUND_KEY, next ? "on" : "off");
      } catch {}
      // A browser plays sound only after a tap: this one unlocks it.
      if (next) chime();
    },
  ];
}

let audio: AudioContext | null = null;

/** Two short rising tones. */
function chime() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const start = audio.currentTime;
    [660, 880].forEach((frequency, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.frequency.value = frequency;
      const at = start + i * 0.18;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.4, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      osc.connect(gain).connect(audio!.destination);
      osc.start(at);
      osc.stop(at + 0.17);
    });
  } catch {
    // No sound on this device: the screen still shows the request.
  }
}

/** Chimes when a request appears that was not on the screen before. */
function useChime(board: ForkliftBoard | null, sound: boolean) {
  const seen = useRef<Set<number> | null>(null);
  useEffect(() => {
    if (!board) return;
    const waiting = board.requests.filter((r) => r.status === "requested").map((r) => r.id);
    const before = seen.current;
    seen.current = new Set([...(before ?? []), ...waiting]);
    if (before && sound && waiting.some((id) => !before.has(id))) chime();
  }, [board, sound]);
}
