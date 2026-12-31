import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  canUploadAttachments,
  FLOOR_PROBLEM_NOTE_MAX,
  FLOOR_PROBLEM_STATUS_LABELS,
  FLOOR_PROBLEM_TYPE_HINTS,
  FLOOR_PROBLEM_TYPE_LABELS,
  FLOOR_PROBLEM_TYPES,
  type FloorJob,
  type FloorProblem,
  type FloorProblemType,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import {
  CameraIcon,
  CirclePauseIcon,
  CirclePlayIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  PROBLEM_STATUS_TONES,
  problemProgress,
  problemTitle,
} from "@/components/floor-problems/model";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { uploadAttachmentFile } from "@/rpc/attachments";
import {
  floorProblemKeys,
  machineFloorProblemsQuery,
  reportFloorProblemAtom,
} from "@/rpc/floor-problems";
import { lastKnown } from "./live";
import { Alert, bigButton, card, Flag, FloorDialog } from "./touch";

/**
 * The Problem button (Trello card 118): the operator tells the office something is wrong
 * without leaving the machine. They pick the kind, say whether the machine is still running,
 * and add a photo if it helps; the job, machine and operator are filled in. Below the button,
 * each problem on this job shows Sent, Seen (by whom) or Fixed, with the office's reply.
 * Nothing shows while the line is not switched on for problems (Setup › Machines).
 */
export function ProblemButton({
  job,
  operatorCode,
  onStopped,
}: {
  readonly job: FloorJob;
  readonly operatorCode: string | null;
  /** Sent with the machine stopped: its clock should be timing downtime. */
  readonly onStopped?: (() => void) | undefined;
}) {
  const { canCall } = useAccess();
  const state = lastKnown(useAtomValue(machineFloorProblemsQuery(job.machineCode)))?.value;
  const [open, setOpen] = useState(false);
  if (!state?.on || !canCall("reportFloorProblem")) return null;
  const mine = state.problems.filter((p) => p.woNo === job.woNo);

  return (
    <section aria-label="Problems" className={cn(card, "space-y-3 p-5")}>
      <Button
        variant="outline"
        className={cn(
          bigButton,
          "border-critical-ink/40 text-critical-ink h-20 w-full text-xl hover:text-critical-ink",
        )}
        onClick={() => setOpen(true)}
      >
        <TriangleAlertIcon className="size-7" />
        Problem
      </Button>
      {mine.length > 0 && (
        <ul className="divide-border divide-y" aria-label="Problems reported">
          {mine.map((p) => (
            <ProblemRow key={p.id} problem={p} />
          ))}
        </ul>
      )}
      {open && (
        <ProblemDialog
          job={job}
          operatorCode={operatorCode}
          onClose={() => setOpen(false)}
          onSent={(stopped) => {
            setOpen(false);
            if (stopped) onStopped?.();
          }}
        />
      )}
    </section>
  );
}

/** One problem as the operator sees it: where it stands and the office's reply. */
function ProblemRow({ problem: p }: { readonly problem: FloorProblem }) {
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3 text-lg">
      <Flag tone={PROBLEM_STATUS_TONES[p.status]}>{FLOOR_PROBLEM_STATUS_LABELS[p.status]}</Flag>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{problemTitle(p)}</span>
        <span className="text-muted-foreground block text-base">{problemProgress(p)}</span>
        {p.reply && (
          <span className="bg-info-soft text-info-ink mt-1 block rounded-lg px-3 py-2 text-lg font-medium">
            “{p.reply}”{p.repliedByName && <> · {p.repliedByName}</>}
          </span>
        )}
      </span>
    </li>
  );
}

function ProblemDialog({
  job,
  operatorCode,
  onClose,
  onSent,
}: {
  readonly job: FloorJob;
  readonly operatorCode: string | null;
  readonly onClose: () => void;
  readonly onSent: (stopped: boolean) => void;
}) {
  const { can } = useAccess();
  const report = useAtomSet(reportFloorProblemAtom, { mode: "promiseExit" });
  const [type, setType] = useState<FloorProblemType | null>(null);
  const [stopped, setStopped] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const preview = usePreview(photo);
  const canPhoto = canUploadAttachments("job", can);

  const send = async () => {
    if (type === null || stopped === null) return;
    setError(null);
    let attachmentId: number | undefined;
    if (photo) {
      setBusy("Sending the photo…");
      const extension = photo.name.includes(".") ? photo.name.split(".").pop() : "jpg";
      const uploaded = await uploadAttachmentFile(
        {
          kind: "job",
          key: String(job.woNo),
          fileName: `Problem job ${job.woNo} ${FLOOR_PROBLEM_TYPE_LABELS[type]}.${extension}`,
          note: `${FLOOR_PROBLEM_TYPE_LABELS[type]} problem reported at ${job.machineCode}`,
        },
        photo,
      );
      if (!uploaded.ok) {
        setBusy(null);
        setError(`The photo didn't send: ${uploaded.message} Take it again, or remove it.`);
        return;
      }
      attachmentId = uploaded.attachment.id;
    }
    setBusy("Sending…");
    const exit = await report({
      payload: {
        machineCode: job.machineCode,
        operationId: job.operationId,
        type,
        stopped,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(attachmentId === undefined ? {} : { attachmentId }),
        ...(operatorCode ? { operatorCode } : {}),
      },
      reactivityKeys: floorProblemKeys,
    });
    setBusy(null);
    if (Exit.isSuccess(exit)) onSent(stopped);
    else setError(describeFailure(exit));
  };

  return (
    <FloorDialog
      title={type === null ? "What's the problem?" : `${FLOOR_PROBLEM_TYPE_LABELS[type]} problem`}
      description={
        <>
          Job <span className="font-mono">{job.woNo}</span> · {job.machineCode}
        </>
      }
      onClose={onClose}
      dirty={type !== null}
      busy={busy !== null}
    >
      {error && <Alert>{error}</Alert>}
      {type === null ? (
        <div className="grid grid-cols-2 gap-3">
          {FLOOR_PROBLEM_TYPES.map((t) => (
            <Button
              key={t}
              variant="outline"
              className={cn(
                bigButton,
                "h-auto min-h-24 flex-col items-start gap-1 px-4 py-3 text-left whitespace-normal",
              )}
              onClick={() => setType(t)}
            >
              <span className="text-xl">{FLOOR_PROBLEM_TYPE_LABELS[t]}</span>
              <span className="text-muted-foreground text-base font-normal">
                {FLOOR_PROBLEM_TYPE_HINTS[t]}
              </span>
            </Button>
          ))}
        </div>
      ) : (
        <>
          <fieldset>
            <legend className="mb-2 text-base font-medium">Can you keep running?</legend>
            <div className="grid grid-cols-2 gap-3">
              <Button
                variant={stopped === false ? "default" : "outline"}
                aria-pressed={stopped === false}
                className={cn(bigButton, "h-20 text-xl")}
                onClick={() => setStopped(false)}
              >
                <CirclePlayIcon className="size-7" />
                Still running
              </Button>
              <Button
                variant={stopped === true ? "destructive" : "outline"}
                aria-pressed={stopped === true}
                className={cn(bigButton, "h-20 text-xl")}
                onClick={() => setStopped(true)}
              >
                <CirclePauseIcon className="size-7" />
                Stopped
              </Button>
            </div>
          </fieldset>

          {canPhoto && (
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={camera}
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                aria-label="Photo of the problem"
                onChange={(e) => {
                  setPhoto(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
              {preview ? (
                <>
                  <img
                    src={preview}
                    alt="What will be sent"
                    className="h-24 w-32 rounded-xl border object-cover"
                  />
                  <Button
                    variant="outline"
                    className={cn(bigButton, "h-16")}
                    onClick={() => camera.current?.click()}
                  >
                    <CameraIcon />
                    Take it again
                  </Button>
                  <Button
                    variant="outline"
                    className={cn(bigButton, "h-16")}
                    onClick={() => setPhoto(null)}
                  >
                    <XIcon />
                    Remove
                  </Button>
                </>
              ) : (
                <Button
                  variant="outline"
                  className={cn(bigButton, "h-16")}
                  onClick={() => camera.current?.click()}
                >
                  <CameraIcon />
                  Add a photo
                </Button>
              )}
            </div>
          )}

          <div className="grid gap-2">
            <Label htmlFor="problem-note" className="text-base font-medium">
              Note (if it helps)
            </Label>
            <Textarea
              id="problem-note"
              value={note}
              maxLength={FLOOR_PROBLEM_NOTE_MAX}
              rows={2}
              className="text-lg"
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap gap-3">
            <Button
              variant="outline"
              className={cn(bigButton, "h-20")}
              disabled={busy !== null}
              onClick={() => {
                setType(null);
                setStopped(null);
              }}
            >
              Back
            </Button>
            <Button
              className={cn(bigButton, "h-20 flex-1 text-xl")}
              disabled={stopped === null || busy !== null}
              onClick={send}
            >
              {busy ?? (stopped === null ? "Running or stopped?" : "Send to the office")}
            </Button>
          </div>
        </>
      )}
    </FloorDialog>
  );
}

/** A picture's address to show it before it is sent, let go when it changes. */
function usePreview(file: File | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return url;
}
