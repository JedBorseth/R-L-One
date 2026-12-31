import { useAtomSet } from "@effect/atom-react";
import type { DespatchDetail } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import { FilesIcon, Loader2Icon, XIcon } from "lucide-react";
import { type DragEvent, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { date } from "@/lib/format";
import { cn } from "@/lib/utils";
import { lookUpDespatchAtom } from "@/rpc/despatch";
import { customerSeesByDefault } from "./proof-customer-tick";
import { bolNumbersIn, type Match, matchOf } from "./proof-files";
import { ACCEPT_ATTRIBUTE, useProofUpload } from "./proof-upload";

/** The most files taken at once: each is a scan or a photo, sent one after the other. */
const MAX_FILES = 100;

interface ProofFile {
  readonly id: number;
  readonly file: File;
  /** The BOL number typed for it; null while the name decides. */
  readonly typed: string | null;
  /** Why the last upload of it failed. */
  readonly error: string | null;
}

/** "Upload signed BOLs…": many scans at once, each to the BOL whose number its name holds. */
export function ProofsDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      {open && <ProofsForm busy={busy} onBusyChange={setBusy} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

const numbersOf = (f: ProofFile): ReadonlyArray<number> =>
  f.typed === null
    ? bolNumbersIn(f.file.name)
    : /^\d{1,9}$/.test(f.typed.trim())
      ? [Number(f.typed)]
      : [];

function ProofsForm({
  busy,
  onBusyChange,
  onDone,
}: {
  readonly busy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onDone: () => void;
}) {
  const lookUp = useAtomSet(lookUpDespatchAtom, { mode: "promiseExit" });
  const upload = useProofUpload();
  const input = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);
  const asked = useRef(new Set<number>());
  const [files, setFiles] = useState<ReadonlyArray<ProofFile>>([]);
  const [known, setKnown] = useState<ReadonlyMap<number, DespatchDetail | null>>(new Map());
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState<number | null>(null);

  // Every number a file may belong to is looked up once, one after the other.
  useEffect(() => {
    const wanted = files.flatMap(numbersOf).filter((no) => !asked.current.has(no));
    for (const no of wanted) asked.current.add(no);
    void (async () => {
      for (const despatchNo of new Set(wanted)) {
        const exit = await lookUp({ payload: { despatchNo } });
        if (Exit.isSuccess(exit)) {
          setKnown((prev) => new Map(prev).set(despatchNo, exit.value));
        } else if (isNotFound(exit.cause)) {
          setKnown((prev) => new Map(prev).set(despatchNo, null));
        } else {
          // Asked again the next time the list changes.
          asked.current.delete(despatchNo);
          setProblem(`Couldn't look up BOL ${despatchNo}: ${mutationErrorMessage(exit.cause)}`);
        }
      }
    })();
  }, [files, lookUp]);

  const add = (added: ReadonlyArray<File>) => {
    setProblem(null);
    const room = MAX_FILES - files.length;
    if (added.length > room)
      setProblem(`Up to ${MAX_FILES} files at a time: ${added.length - room} left out.`);
    setFiles((prev) => [
      ...prev,
      ...added
        .slice(0, room)
        .map((file) => ({ id: nextId.current++, file, typed: null, error: null })),
    ]);
  };
  const change = (id: number, patch: Partial<ProofFile>) =>
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));

  // One proof a BOL: a second file for the same one waits for a person to choose.
  const taken = new Set<number>();
  const rows = files.map((f): { readonly file: ProofFile; readonly match: Match } => {
    const match = matchOf({ name: f.file.name, typed: f.typed }, known);
    if (match.kind !== "ready") return { file: f, match };
    const no = match.bol.despatchNo;
    if (taken.has(no))
      return {
        file: f,
        match: { kind: "problem", message: `Another file here is for BOL ${no} already.` },
      };
    taken.add(no);
    return { file: f, match };
  });
  const ready = rows.flatMap(({ file, match }) =>
    match.kind === "ready" ? [{ file, bol: match.bol }] : [],
  );

  const send = async () => {
    setProblem(null);
    onBusyChange(true);
    const saved = new Set<number>();
    let failed = 0;
    try {
      for (const { file, bol } of ready) {
        setSending(file.id);
        const error = await upload(bol.despatchNo, file.file, customerSeesByDefault(bol)).catch(
          (e) => (e instanceof Error ? e.message : "Couldn't save it"),
        );
        if (error === null) saved.add(file.id);
        else {
          failed += 1;
          change(file.id, { error });
        }
      }
    } finally {
      setSending(null);
      onBusyChange(false);
    }
    if (saved.size > 0)
      toast.success(
        saved.size === 1 ? "1 proof of delivery saved" : `${saved.size} proofs of delivery saved`,
      );
    const left = files.length - saved.size;
    if (failed === 0 && left === 0) return onDone();
    setFiles((prev) => prev.filter((f) => !saved.has(f.id)));
  };

  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if (busy || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDragging(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (busy || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(false);
      add(Array.from(e.dataTransfer.files));
    },
  };

  return (
    <DialogContent
      className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl"
      dirty={files.length > 0}
      {...dropProps}
    >
      <DialogHeader>
        <DialogTitle>Upload signed BOLs</DialogTitle>
        <DialogDescription>
          Each file goes to the BOL whose number is in its name, such as “BOL 41234.pdf”. Check them
          before you save.
        </DialogDescription>
      </DialogHeader>
      <div
        className={cn(
          "flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4",
          dragging && "border-primary bg-primary/5",
        )}
      >
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          aria-label="Signed BOL files"
          tabIndex={-1}
          onChange={(e) => {
            add(Array.from(e.currentTarget.files ?? []));
            e.currentTarget.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <FilesIcon />
          Choose files
        </Button>
        <p className="text-muted-foreground text-xs">
          Or drop them here. PDF, JPEG, PNG or WebP, one file a BOL.
        </p>
      </div>
      {rows.length > 0 && (
        <ul aria-label="Files to save" className="divide-y rounded-lg border text-sm">
          {rows.map(({ file: f, match }) => (
            <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <div className="min-w-0 flex-1 basis-52">
                <p className="truncate font-medium" title={f.file.name}>
                  {f.file.name}
                </p>
                <p
                  className={cn(
                    "text-xs",
                    match.kind === "problem" ? "text-warning-ink" : "text-muted-foreground",
                  )}
                >
                  {match.kind === "ready"
                    ? `${match.bol.customerName} · shipped ${date(match.bol.despatchDate)}`
                    : match.kind === "looking"
                      ? "Looking for its BOL…"
                      : match.message}
                </p>
                {f.error && (
                  <p role="alert" className="text-critical-ink text-xs">
                    {f.error}
                  </p>
                )}
              </div>
              {sending === f.id && <Loader2Icon className="size-4 animate-spin" />}
              <Input
                aria-label={`BOL number for ${f.file.name}`}
                className="tabular h-8 w-28"
                inputMode="numeric"
                placeholder="BOL number"
                disabled={busy}
                value={f.typed ?? (match.kind === "ready" ? String(match.bol.despatchNo) : "")}
                onChange={(e) => change(f.id, { typed: e.currentTarget.value, error: null })}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={`Remove ${f.file.name}`}
                disabled={busy}
                onClick={() => setFiles((prev) => prev.filter((other) => other.id !== f.id))}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 && (
        <p className="text-muted-foreground text-xs">
          Customers can open theirs from their order-status page, except for goods a supplier
          shipped straight to them. Change that on the BOL.
        </p>
      )}
      {problem && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-md px-3 py-2 text-sm">
          {problem}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onDone}>
          Close
        </Button>
        <Button type="button" disabled={busy || ready.length === 0} onClick={() => void send()}>
          {busy && <Loader2Icon className="animate-spin" />}
          {ready.length === 0
            ? "Save"
            : ready.length === 1
              ? "Save 1 file"
              : `Save ${ready.length} files`}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

const isNotFound = (cause: Cause.Cause<unknown>): boolean => {
  const error = Cause.squash(cause);
  return (
    typeof error === "object" && error !== null && "_tag" in error && error._tag === "NotFound"
  );
};
