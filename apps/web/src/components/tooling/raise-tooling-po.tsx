import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_BYTES,
  type Attachment,
  attachmentFileType,
  canViewAttachments,
  IsoDate,
  type ToolingNeed,
  type ToolingRepairNeed,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Loader2Icon, PaperclipIcon, TriangleAlertIcon, WrenchIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { DrawingBadge, hasCadExtension } from "@/components/app/drawing-badge";
import { condensedTable } from "@/components/data-table/condensed";
import { DialogButtons, DialogFor, DialogHead } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  attachmentsKey,
  attachmentsQuery,
  copyAttachmentsMutation,
  uploadAttachmentFile,
} from "@/rpc/attachments";
import { createPurchaseOrderAtom, purchasingKey } from "@/rpc/purchasing";
import { toolingKey } from "@/rpc/tooling";
import { whatOf, whatWithNumber } from "./kind-name";
import { toolName } from "./tooling-repair";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);
const PRICE_OR_BLANK = /^\s*(\d+(\.\d+)?\s*)?$/;

/** One of a tool, at the price and for the day typed, when they are. */
const oneAt = (price: string, dueOn: string) => ({
  quantity: 1,
  ...(price.trim() !== "" && { price: Number(price) }),
  ...(dueOn && { dueOn: toIsoDate(dueOn) }),
});

/** Saves a tooling PO, and opens one. */
const useToolingPo = () => {
  const navigate = useNavigate();
  return {
    save: useSave(createPurchaseOrderAtom, [purchasingKey, toolingKey]),
    open: (poNo: number) =>
      void navigate({ to: "/purchasing/$poNo", params: { poNo: String(poNo) } }),
  };
};

/** Who makes or repairs it; `onFile` is who did last. */
function SupplierField({
  value,
  onChange,
  onFile,
}: {
  readonly value: string;
  readonly onChange: (code: string) => void;
  readonly onFile: string | null | undefined;
}) {
  const id = useId();
  return (
    <FieldBox id={id} label="Supplier">
      <SupplierSelect id={id} value={value} onChange={onChange} />
      {onFile != null && (
        <FieldDescription>Last bought from {onFile}, as on file.</FieldDescription>
      )}
    </FieldBox>
  );
}

/** A tooling PO to repair one die or plate set, its line naming the tool and its items. */
export function RepairPoDialog({
  need,
  onClose,
}: {
  readonly need: ToolingRepairNeed | null;
  readonly onClose: () => void;
}) {
  return (
    <DialogFor on={need} onClose={onClose} className="sm:max-w-md">
      {(chosen) => <RepairPoBody need={chosen} onClose={onClose} />}
    </DialogFor>
  );
}

function RepairPoBody({
  need,
  onClose,
}: {
  readonly need: ToolingRepairNeed;
  readonly onClose: () => void;
}) {
  const priceId = useId();
  const { save, open } = useToolingPo();
  const [supplierCode, setSupplierCode] = useState(need.suggestedSupplierCode ?? "");
  const [price, setPrice] = useState("");
  const [dueOn, setDueOn] = useState("");
  const currency = useSupplierCurrency(supplierCode);
  const wrong = need.repair.note ? `: ${need.repair.note}` : "";
  const submit = async () => {
    if (supplierCode === "") return save.refuse("Choose who repairs it.");
    if (!PRICE_OR_BLANK.test(price)) {
      return save.refuse("Enter the price as a number, like 250, or leave it blank.");
    }
    const what = need.kind === "die" ? "cutting die" : "print plates";
    const saved = await save.run({
      type: "tooling",
      supplierCode,
      lines: [
        {
          ...oneAt(price, dueOn),
          description: `Repair ${what} ${need.number}${wrong}`.slice(0, 200),
          tooling: {
            kind: need.kind,
            toolingId: need.toolingId,
            repair: true,
            specNos: [...new Set(need.uses.map((u) => u.specNo))].slice(0, 50),
          },
        },
      ],
    });
    if (!saved) return;
    toast.success(`Repair PO ${saved.value.poNo} raised`, {
      description: "Print or send it with the die or plates.",
    });
    onClose();
    open(saved.value.poNo);
  };
  return (
    <div className="grid min-w-0 gap-5">
      <DialogHead title={`Repair PO for ${toolName(need)}`}>
        A tooling PO line to repair it{wrong}. When it comes back and is received, its repair flag
        clears.
      </DialogHead>
      <SupplierField
        value={supplierCode}
        onChange={setSupplierCode}
        onFile={need.suggestedSupplierName}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FieldBox id={priceId} label={`Price (${currency.currencyCode})`}>
          <PriceInput
            twin={cadTwin(currency)}
            id={priceId}
            inputMode="decimal"
            autoComplete="off"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </FieldBox>
        <InputField label="Due back" type="date" value={dueOn} onValue={setDueOn} />
      </div>
      <Refusal message={save.error} />
      <DialogButtons
        onCancel={onClose}
        save={
          <>
            {save.busy ? <Loader2Icon className="animate-spin" /> : <WrenchIcon />}
            Raise repair PO
          </>
        }
        disabled={save.busy}
        onSave={submit}
      />
    </div>
  );
}

/** One tooling PO to one supplier, a line for each picked die or plate set. */
export function RaiseToolingPoDialog({
  needs,
  onClose,
}: {
  readonly needs: ReadonlyArray<ToolingNeed> | null;
  readonly onClose: (raised: boolean) => void;
}) {
  return (
    <DialogFor
      on={needs}
      onClose={() => onClose(false)}
      className="max-h-[92vh] overflow-y-auto sm:max-w-2xl"
    >
      {(chosen) => <RaiseBody needs={chosen} onClose={onClose} />}
    </DialogFor>
  );
}

/** A file on a proposal's item or quote, and which. */
interface SourceFile {
  readonly file: Attachment;
  readonly from: "item" | "quote";
}

/** A file attached in the raise window, uploaded to the PO once it is raised. */
interface QueuedFile {
  readonly key: string;
  readonly file: File;
  readonly drawing: "cad" | "artwork" | "none";
  readonly revision: string;
  readonly approved: boolean;
}

/** The files that go to the maker with one line (Trello card 114). */
interface NeedFiles {
  /** Those on its item and quote; undefined while they load. */
  readonly known?: ReadonlyArray<SourceFile>;
  /** Those of them ticked or unticked by hand, by id. */
  readonly ticks: Readonly<Record<number, boolean>>;
  readonly queued: ReadonlyArray<QueuedFile>;
}
const noFiles: NeedFiles = { ticks: {}, queued: [] };

/** What a die is made to: its CAD; plates: their artwork. */
const drawingFor = (kind: ToolingNeed["kind"]) => (kind === "die" ? "cad" : "artwork");

/** The item's or quote's current, approved CAD (die) or artwork (plates) goes unless unticked. */
const goesByDefault = (need: ToolingNeed, file: Attachment) =>
  file.drawing === drawingFor(need.kind) && file.drawingStatus === "current";
const goes = (need: ToolingNeed, files: NeedFiles, file: Attachment) =>
  files.ticks[file.id] ?? goesByDefault(need, file);

function RaiseBody({
  needs,
  onClose,
}: {
  readonly needs: ReadonlyArray<ToolingNeed>;
  readonly onClose: (raised: boolean) => void;
}) {
  const { save, open } = useToolingPo();
  const copy = useAtomSet(copyAttachmentsMutation, { mode: "promiseExit" });
  // The supplier on file for every picked proposal, when they agree on one.
  const [first] = needs;
  const maker = needs.every((n) => n.suggestedSupplierCode === first?.suggestedSupplierCode)
    ? first?.suggestedSupplierCode || null
    : null;
  const [supplierCode, setSupplierCode] = useState(maker ?? "");
  const [dueOn, setDueOn] = useState("");
  const [prices, setPrices] = useState<Readonly<Record<number, string>>>({});
  const [files, setFiles] = useState<Readonly<Record<number, NeedFiles>>>({});
  const filesOf = (need: ToolingNeed) => files[need.id] ?? noFiles;
  const currency = useSupplierCurrency(supplierCode);
  const showCharge = needs.some((n) => n.charge !== null);

  /** Puts a line's files on the PO; gives what went wrong. */
  const sendFiles = async (need: ToolingNeed, poNo: number, poLineId: number) => {
    const problems: Array<string> = [];
    const { known = [], queued } = filesOf(need);
    const to = { kind: "purchaseOrder", key: String(poNo) } as const;
    const ids = known.filter((s) => goes(need, filesOf(need), s.file)).map((s) => s.file.id);
    if (ids.length > 0) {
      const copied = await copy({
        payload: { ...to, ids, poLineId },
        reactivityKeys: [attachmentsKey],
      });
      if (copied._tag !== "Success") problems.push(describeExit(copied) ?? "Files not copied.");
    }
    for (const { file, drawing, revision, approved } of queued) {
      const result = await uploadAttachmentFile(
        {
          ...to,
          fileName: file.name.slice(-200),
          poLineId: String(poLineId),
          ...(drawing !== "none" && {
            drawing,
            revision: revision.trim().slice(0, 20),
            ...(approved && { approved: "1" as const }),
          }),
        },
        file,
      );
      if (!result.ok) problems.push(`${file.name}: ${result.message}`);
    }
    return problems;
  };

  const submit = async () => {
    if (supplierCode === "") return save.refuse("Choose the die maker or plate supplier.");
    const bad = needs.find((n) => !PRICE_OR_BLANK.test(prices[n.id] ?? ""));
    if (bad) {
      return save.refuse(
        `Enter the price for ${whatOf(bad)} for ${bad.specNo} as a number, like 250, or leave it blank.`,
      );
    }
    const saved = await save.run({
      type: "tooling",
      supplierCode,
      lines: needs.map((n) => ({
        ...oneAt(prices[n.id] ?? "", dueOn),
        tooling: { kind: n.kind, needIds: [n.id], specNos: [n.specNo] },
      })),
    });
    if (!saved) return;
    const { poNo, lines } = saved.value;
    const problems: Array<string> = [];
    for (const n of needs) {
      const line = lines.find((l) => l.tooling?.needIds.includes(n.id));
      if (line) problems.push(...(await sendFiles(n, poNo, line.id)));
    }
    if (problems.length > 0) {
      toast.warning(`Tooling PO ${poNo} raised, but not every file went on it`, {
        description: `${problems.join(" ")} Add them in Files for the maker on the PO.`,
      });
    } else {
      toast.success(`Tooling PO ${poNo} raised`, {
        description: lines.some((l) => l.tooling?.number === "")
          ? "Add the number, then print or send it."
          : "Check it, then print or send it.",
      });
    }
    onClose(true);
    open(poNo);
  };
  return (
    <div className="grid min-w-0 gap-5">
      <DialogHead title="Raise tooling PO">
        One line for each die or plate set. Prices are optional here; add them on the PO later if
        the supplier has not quoted yet.
      </DialogHead>
      <SupplierField
        value={supplierCode}
        onChange={setSupplierCode}
        onFile={maker && (first?.suggestedSupplierName ?? maker)}
      />
      <table
        className={cn("w-full text-left text-sm [&_td]:py-1.5", condensedTable)}
        aria-label="Lines"
      >
        <thead>
          <tr className="text-muted-foreground text-xs [&>th]:pb-1 [&>th]:font-medium">
            <th>Tooling</th>
            <th>Item</th>
            <th>Description</th>
            {showCharge && <th className="text-right">Charged</th>}
            <th className="w-28">Price ({currency.currencyCode})</th>
          </tr>
        </thead>
        <tbody>
          {needs.map((n) => (
            <tr key={n.id} className="border-t">
              <td>{whatWithNumber(n)}</td>
              <td>{n.specNo}</td>
              <td>
                <OneLine className="max-w-52">{n.itemDescription}</OneLine>
              </td>
              {showCharge && <td className="text-right tabular">{formatMoney(n.charge)}</td>}
              <td>
                <PriceInput
                  twin={cadTwin(currency)}
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={`Price for ${whatOf(n)} for ${n.specNo}`}
                  value={prices[n.id] ?? ""}
                  onChange={(e) => setPrices((prev) => ({ ...prev, [n.id]: e.target.value }))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <InputField label="Due" type="date" value={dueOn} onValue={setDueOn} />
      <section className="grid gap-3" aria-label="Files for the maker">
        <div>
          <h3 className="text-sm font-medium">Files for the maker</h3>
          <p className="text-muted-foreground text-xs">
            The current, approved CAD or artwork on the item or quote is ticked. Attach new files
            here; they go on the PO, and on the die or plates when they arrive.
          </p>
        </div>
        {needs.map((n) => (
          <NeedFilePicker
            key={n.id}
            need={n}
            files={filesOf(n)}
            onChange={(patch) =>
              setFiles((all) => ({ ...all, [n.id]: { ...(all[n.id] ?? noFiles), ...patch } }))
            }
          />
        ))}
      </section>
      <Refusal message={save.error} />
      <DialogButtons
        onCancel={() => onClose(false)}
        save="Raise PO"
        busy={save.busy}
        onSave={submit}
      />
    </div>
  );
}

/** Why a file can't be attached; undefined when it can. */
const refusal = (file: File) => {
  if (!attachmentFileType(file.name)) {
    return `${file.name} isn't a kind of file RL One keeps. Use a PDF, a picture, an office document, artwork (DXF, AI, EPS, SVG, ArtiosCAD) or a ZIP.`;
  }
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > ATTACHMENT_MAX_BYTES) return `${file.name} is too big.`;
};

/** A record's files: null while they load, none when they can't or the user may not see them. */
const useFilesOn = (kind: "spec" | "quote", key: string | number | null) => {
  const sees = canViewAttachments(kind, useAccess().can) && key !== null;
  const files = useAtomValue(queryIf(sees, () => attachmentsQuery(kind, String(key))));
  return !sees || AsyncResult.isFailure(files) ? [] : AsyncResult.getOrElse(files, () => null);
};

/**
 * One proposal's files in the raise window: those on its item and quote, to tick, and new ones
 * attached here, each marked as the CAD or artwork with its revision. Warns when none is a
 * current, approved CAD or artwork: the PO warns until it has one.
 */
function NeedFilePicker({
  need,
  files,
  onChange,
}: {
  readonly need: ToolingNeed;
  readonly files: NeedFiles;
  readonly onChange: (patch: Partial<NeedFiles>) => void;
}) {
  const { known, ticks, queued } = files;
  const onItem = useFilesOn("spec", need.specNo);
  const onQuote = useFilesOn("quote", need.quoteNo);
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState("");
  const loaded = onItem &&
    onQuote && [
      ...onItem.map((file) => ({ file, from: "item" as const })),
      ...onQuote.map((file) => ({ file, from: "quote" as const })),
    ];
  const loadedKey = loaded?.map(({ file }) => `${file.id}:${file.drawingStatus}`).join(",");
  // Reported once per change of the lists.
  useEffect(() => {
    if (loaded) onChange({ known: loaded });
  }, [loadedKey]);
  const isDie = need.kind === "die";
  const drawing = drawingFor(need.kind);
  const drawingName = isDie ? "CAD" : "artwork";
  const shown = (known ?? []).toSorted(
    (a, b) => Number(b.file.drawing !== null) - Number(a.file.drawing !== null),
  );
  const hasApproved =
    shown.some((s) => goesByDefault(need, s.file) && goes(need, files, s.file)) ||
    queued.some((q) => q.drawing === drawing && q.approved);
  const add = (chosen: ReadonlyArray<File>) => {
    setProblem(chosen.flatMap((file) => refusal(file) ?? []).join(" "));
    onChange({
      queued: [
        ...queued,
        ...chosen
          .filter((file) => !refusal(file))
          .map(
            (file): QueuedFile => ({
              key: `${file.name}-${file.size}-${Math.random()}`,
              file,
              drawing:
                hasCadExtension(file.name) || !isDie || queued.length === 0 ? drawing : "none",
              revision: "",
              approved: true,
            }),
          ),
      ],
    });
    if (input.current) input.current.value = "";
  };
  const change = (key: string, patch: Partial<QueuedFile>) =>
    onChange({ queued: queued.map((q) => (q.key === key ? { ...q, ...patch } : q)) });
  return (
    <div className="grid gap-2 rounded-lg border p-3" data-testid="raise-need-files">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">
          {whatWithNumber(need)} for {need.specNo}
        </span>
        <input
          ref={input}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-label={`Attach files for ${whatOf(need)} for ${need.specNo}`}
          onChange={(e) => add(Array.from(e.target.files ?? []))}
        />
        <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
          <PaperclipIcon />
          Attach files
        </Button>
      </div>
      {shown.length === 0 && (known === undefined || queued.length === 0) && (
        <p className="text-muted-foreground text-xs">
          {known === undefined ? "Loading the item's files…" : "No files on the item or quote yet."}
        </p>
      )}
      {shown.length > 0 && (
        <ul className="grid gap-1.5" aria-label={`Files on ${need.specNo}`}>
          {shown.map(({ file, from }) => (
            <li key={`${from}-${file.id}`} className="flex flex-wrap items-center gap-2 text-sm">
              <Checkbox
                id={`raise-file-${need.id}-${file.id}`}
                checked={goes(need, files, file)}
                aria-label={`Send ${file.fileName}`}
                onCheckedChange={(c) => onChange({ ticks: { ...ticks, [file.id]: c === true } })}
              />
              <label
                htmlFor={`raise-file-${need.id}-${file.id}`}
                className={cn(
                  "min-w-0 flex-1 truncate",
                  file.drawingStatus === "old" && "text-muted-foreground line-through",
                )}
              >
                {file.fileName}
                <span className="text-muted-foreground"> · on the {from}</span>
              </label>
              <DrawingBadge file={file} />
            </li>
          ))}
        </ul>
      )}
      {queued.length > 0 && (
        <ul className="grid gap-2" aria-label={`Files to attach for ${need.specNo}`}>
          {queued.map((q) => (
            <li key={q.key} className="bg-muted/40 grid gap-2 rounded-md p-2 text-sm">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium">{q.file.name}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={`Don't attach ${q.file.name}`}
                  onClick={() => onChange({ queued: queued.filter((x) => x.key !== q.key) })}
                >
                  <XIcon />
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`What ${q.file.name} is`}
                  value={q.drawing}
                  onChange={(e) =>
                    change(q.key, { drawing: e.target.value as QueuedFile["drawing"] })
                  }
                  className="h-8 rounded-md border bg-transparent px-2 text-sm"
                >
                  <option value={drawing}>The {drawingName}</option>
                  <option value="none">Another file</option>
                </select>
                {q.drawing !== "none" && (
                  <>
                    <Input
                      aria-label={`Revision of ${q.file.name}`}
                      placeholder="Revision, e.g. B"
                      maxLength={20}
                      value={q.revision}
                      onChange={(e) => change(q.key, { revision: e.target.value })}
                      className="h-8 w-36"
                    />
                    <span className="flex items-center gap-1.5 text-xs">
                      <Checkbox
                        id={`raise-approved-${q.key}`}
                        checked={q.approved}
                        aria-label={`${q.file.name} is approved`}
                        onCheckedChange={(c) => change(q.key, { approved: c === true })}
                      />
                      <label htmlFor={`raise-approved-${q.key}`}>
                        Approved (you are recorded as approving it)
                      </label>
                    </span>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="text-critical-ink text-xs">{problem}</p>}
      {known !== undefined && !hasApproved && (
        <p className="text-warning-ink flex items-start gap-1.5 text-xs" role="note">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          No approved {drawingName} goes with it yet. The PO warns until it has one: a{" "}
          {isDie ? "die" : "plate set"} made from an old {drawingName} is an expensive mistake.
        </p>
      )}
    </div>
  );
}
