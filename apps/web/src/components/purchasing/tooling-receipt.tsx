import type { InUseCondition, PurchaseOrderLine, ToolingReceiptInput } from "@rl-one/domain";
import { CameraIcon, Loader2Icon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { uploadAttachmentFile } from "@/rpc/attachments";

/**
 * What the receiver checks when a die or plate set arrives on a tooling PO (Trello card 114):
 * the number marked on it, the shelf it goes on, whether it matches the CAD or artwork (with a
 * note or photo when it doesn't) and its condition. A repair asks only for the check and the
 * condition: its shelf is known. All of it goes on the die or plate record.
 */

export interface ToolCheck {
  readonly number: string;
  readonly location: string;
  /** "" until the receiver says. */
  readonly matches: "" | "yes" | "no";
  readonly note: string;
  readonly condition: InUseCondition;
}

/** A tooling line's check as the dialog opens: its number and the tool's shelf, if known. */
export const toolCheckOf = (line: PurchaseOrderLine): ToolCheck => ({
  number: line.tooling?.toolingId === null ? (line.tooling?.number ?? "") : "",
  location: line.tooling?.toolLocation ?? "",
  matches: "",
  note: "",
  condition: "good",
});

const drawingOf = (line: PurchaseOrderLine) => (line.tooling?.kind === "die" ? "CAD" : "artwork");

/** All that is missing from a line's check before it can be received; null when nothing. */
export const toolCheckProblem = (line: PurchaseOrderLine, check: ToolCheck): string | null => {
  const t = line.tooling;
  if (!t) return null;
  const missing = [
    ...(t.toolingId === null && check.number.trim() === ""
      ? [`enter the ${t.kind === "die" ? "die" : "plate"} number marked on it`]
      : []),
    ...(!t.repair && check.location.trim() === "" ? ["enter the shelf it goes on"] : []),
    ...(check.matches === "" ? [`say whether it matches the ${drawingOf(line)}`] : []),
  ];
  if (missing.length === 0) return null;
  return `Line ${line.lineNo}: ${missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}`}.`;
};

/** The check as the receipt sends it. */
export const toolCheckInput = (line: PurchaseOrderLine, check: ToolCheck): ToolingReceiptInput => ({
  ...(line.tooling?.toolingId === null && check.number.trim() !== ""
    ? { number: check.number.trim() }
    : {}),
  ...(check.location.trim() !== "" ? { location: check.location.trim() } : {}),
  matches: check.matches === "yes",
  ...(check.note.trim() !== "" ? { note: check.note.trim() } : {}),
  condition: check.condition,
});

const conditionLabels: Record<InUseCondition, string> = {
  good: "Good",
  worn: "Worn",
  damaged: "Damaged",
};

/** Said beside a field the receipt can't be saved without. */
const Needed = () => <span className="text-muted-foreground font-normal">(needed)</span>;

export function ToolingReceiptFields({
  poNo,
  line,
  check,
  onChange,
}: {
  readonly poNo: number;
  readonly line: PurchaseOrderLine;
  readonly check: ToolCheck;
  readonly onChange: (check: ToolCheck) => void;
}) {
  const t = line.tooling;
  const ids = { number: useId(), location: useId(), condition: useId(), note: useId() };
  const photo = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  if (!t) return null;
  const set = (patch: Partial<ToolCheck>) => onChange({ ...check, ...patch });
  const what = t.kind === "die" ? "Die" : "Plate";
  const drawing = drawingOf(line);
  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    const result = await uploadAttachmentFile(
      {
        kind: "purchaseOrder",
        key: String(poNo),
        fileName: file.name.slice(-200),
        note: `At receiving: does not match the ${drawing}`,
        poLineId: String(line.id),
      },
      file,
    );
    setUploading(false);
    setPhotoNote(result.ok ? `${file.name} added: it goes on the record` : result.message);
    if (photo.current) photo.current.value = "";
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of fields inside the line's grid row
    <div
      role="group"
      aria-label={`Check of line ${line.lineNo}`}
      className="bg-muted/40 col-span-full ml-[3rem] grid gap-3 rounded-lg p-3 sm:grid-cols-4"
    >
      {t.toolingId === null ? (
        <label className="grid gap-1 text-xs font-medium" htmlFor={ids.number}>
          <span>
            {what} number <Needed />
          </span>
          <Input
            id={ids.number}
            required
            autoComplete="off"
            maxLength={30}
            value={check.number}
            onChange={(e) => set({ number: e.target.value })}
            className="h-8"
          />
        </label>
      ) : (
        <div className="grid gap-1 text-xs font-medium">
          {what} number
          <span className="font-mono text-sm font-normal">{t.number}</span>
        </div>
      )}
      {t.repair ? (
        <div className="grid gap-1 text-xs font-medium">
          Shelf
          <span className="text-sm font-normal">{t.toolLocation || "—"}</span>
        </div>
      ) : (
        <label className="grid gap-1 text-xs font-medium" htmlFor={ids.location}>
          <span>
            Shelf location <Needed />
          </span>
          <Input
            id={ids.location}
            required
            autoComplete="off"
            maxLength={60}
            placeholder="e.g. Shelf 12 B"
            value={check.location}
            onChange={(e) => set({ location: e.target.value })}
            className="h-8"
          />
        </label>
      )}
      <fieldset className="grid gap-1 text-xs font-medium">
        <legend className="mb-1">
          Matches the {drawing}? <Needed />
        </legend>
        <div className="flex gap-1">
          {(["yes", "no"] as const).map((answer) => (
            <button
              key={answer}
              type="button"
              aria-pressed={check.matches === answer}
              aria-label={`Line ${line.lineNo} ${answer === "yes" ? "matches" : "does not match"} the ${drawing}`}
              onClick={() => set({ matches: answer })}
              className={cn(
                "h-8 flex-1 rounded-md border px-3 text-sm font-medium",
                check.matches === answer &&
                  (answer === "yes"
                    ? "bg-success-soft text-success-ink border-transparent"
                    : "bg-critical-soft text-critical-ink border-transparent"),
              )}
            >
              {answer === "yes" ? "Yes" : "No"}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="grid gap-1 text-xs font-medium" htmlFor={ids.condition}>
        Condition
        <Select
          value={check.condition}
          onValueChange={(v) => set({ condition: v as InUseCondition })}
        >
          <SelectTrigger id={ids.condition} className="h-8 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(conditionLabels) as Array<InUseCondition>).map((c) => (
              <SelectItem key={c} value={c}>
                {conditionLabels[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      <label className="grid gap-1 text-xs font-medium sm:col-span-3" htmlFor={ids.note}>
        {check.matches === "no" ? "What doesn't match" : "Note"}
        <Input
          id={ids.note}
          autoComplete="off"
          maxLength={500}
          placeholder={check.matches === "no" ? "e.g. Hand hole missing" : "Optional"}
          value={check.note}
          onChange={(e) => set({ note: e.target.value })}
          className="h-8"
        />
      </label>
      <div className="grid content-end gap-1 text-xs">
        <input
          ref={photo}
          type="file"
          accept=".jpg,.jpeg,.png,.heic,.webp,.pdf"
          className="sr-only"
          tabIndex={-1}
          aria-label={`Photo for line ${line.lineNo}`}
          onChange={(e) => void addPhoto(e.target.files?.[0])}
        />
        <button
          type="button"
          disabled={uploading}
          onClick={() => photo.current?.click()}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-3 text-sm"
        >
          {uploading ? (
            <Loader2Icon className="size-4 animate-spin" />
          ) : (
            <CameraIcon className="size-4" />
          )}
          Add photo
        </button>
      </div>
      {photoNote && <p className="text-muted-foreground text-xs sm:col-span-4">{photoNote}</p>}
      {check.matches === "no" && (
        <p className="text-critical-ink text-xs sm:col-span-4">
          It is still received, but flagged as needing repair, so jobs that need it warn until it is
          sorted.
        </p>
      )}
    </div>
  );
}
