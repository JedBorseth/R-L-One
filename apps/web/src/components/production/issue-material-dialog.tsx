import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardUse,
  boardUse,
  jobSheetsOf,
  MAX_BOARD_OVERAGE_PCT,
  poRefText,
  type StockPartKind,
  sheetsOfBoard,
  type WorksOrder,
  withOverage,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, CheckIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { PartNo } from "@/components/stock/part-no";
import { PartPicker, type PickablePart } from "@/components/stock/part-picker";
import { Badge } from "@/components/ui/badge";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatInteger, formatNumber, todayIso } from "@/lib/format";
import { boardSizeOf, describePartNo, sheetSizeText } from "@/lib/units";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { issueMaterialAtom, jobPalletsQuery, productionKey } from "@/rpc/production";
import { boardLotsAtom, partsOfKindAtom, stockKey } from "@/rpc/stock";
import { SampleBoardChooser, SampleBoardNotInStock } from "./sample-board-chooser";
import { describeFailure } from "./status";

const nonNegative = (message: string) =>
  Schema.UndefinedOr(
    Schema.Number.annotate({ message }).check(Schema.isGreaterThanOrEqualTo(0, { message })),
  );

/** What applies to the whole issue; the boards and their sheets are its lines. */
const IssueFormSchema = Schema.Struct({
  damagedQty: nonNegative("Damaged can't be negative"),
  shortQty: nonNegative("Short can't be negative"),
  notes: Schema.String,
  issuedOn: Schema.String.check(Schema.isMinLength(1, { message: "Enter the issue date" })),
});

interface IssueValues {
  damagedQty: number | undefined;
  shortQty: number | undefined;
  notes: string;
  /** ISO date; today issues it now. */
  issuedOn: string;
}

/**
 * The board a job needs against what is issued: sheets needed (quantity over the number up,
 * no overs), the stock board overage on top when it applies, the sheets to issue in all,
 * issued, and still to issue. `overagePct` defaults to the job's own
 * (`WorksOrder.boardOveragePct`); the issue dialog passes the percent chosen in it. Null when
 * the job needs no board. Once a booking has said all its board is used ("Material issue
 * complete"), nothing is still to issue.
 */
export function boardRequirement(job: WorksOrder, overagePct: number = job.boardOveragePct) {
  if (job.boardRequiredQty === null) return null;
  const required = withOverage(job.boardRequiredQty, overagePct);
  const left = required - job.boardIssuedQty;
  const complete = job.boardIssueCompletedAt !== null;
  return {
    /** Sheets the job needs, without the overage. */
    needed: job.boardRequiredQty,
    /** Percent; 0 when no overage applies. */
    overagePct,
    /** Sheets to issue in all: needed plus the overage. */
    required,
    issued: job.boardIssuedQty,
    /** A booking said all the board is used: none is still to issue. */
    complete,
    toIssue: complete ? 0 : Math.max(0, left),
    /** Issued beyond what the job is to be issued (its overage included). */
    over: Math.max(0, -left),
  };
}

/**
 * "500 sheets needed · 300 issued · 200 to issue"; with stock board's overage, "400 needed +
 * 5% = 420 sheets · ...". "· all issued" once it is, "· 20 over" when more went out than that.
 * Null when the job needs no board.
 */
export function BoardRequirement({
  job,
  overagePct,
  className,
  inline = false,
}: {
  readonly job: WorksOrder;
  /** The overage, percent; defaults to the job's. */
  readonly overagePct?: number;
  readonly className?: string;
  /** Inside a line of other text (a span, not a paragraph). */
  readonly inline?: boolean;
}) {
  const need = boardRequirement(job, overagePct);
  if (need === null) return null;
  const Tag = inline ? "span" : "p";
  return (
    <Tag className={className}>
      {need.overagePct > 0 ? (
        <>
          <span className="text-foreground font-medium tabular">{formatInteger(need.needed)}</span>{" "}
          needed + {formatNumber(need.overagePct)}% ={" "}
          <span className="text-foreground font-medium tabular">
            {formatInteger(need.required)}
          </span>{" "}
          sheets ·{" "}
        </>
      ) : (
        <>
          <span className="text-foreground font-medium tabular">
            {formatInteger(need.required)}
          </span>{" "}
          sheets needed ·{" "}
        </>
      )}
      <span className="text-foreground font-medium tabular">{formatInteger(need.issued)}</span>{" "}
      issued ·{" "}
      {need.over > 0 ? (
        <span className="text-warning-ink font-medium tabular">
          {formatInteger(need.over)} over
        </span>
      ) : need.complete && need.issued < need.required ? (
        "issue complete"
      ) : need.toIssue > 0 ? (
        <>
          <span className="text-foreground font-medium tabular">{formatInteger(need.toIssue)}</span>{" "}
          to issue
        </>
      ) : (
        "all issued"
      )}
    </Tag>
  );
}

/**
 * "Issue material" on a job: one or more boards, each from its stock as a whole. The server
 * takes the job's held sheets first, then the oldest PO first; staff never choose a pallet. A
 * board with sheets from more than one PO can be issued from the PO on the load tag, or split
 * across two (docs/departures.md, "Board is tracked by the sheet, by PO").
 */
export function IssueMaterialDialog({
  job,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "max-h-[90vh] overflow-y-auto",
          job.sample === null ? "sm:max-w-[640px]" : "sm:max-w-3xl",
        )}
      >
        {open && <IssueMaterialForm job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** A board (or roll) the job can be issued, with what it can have of it. */
interface BoardChoice {
  readonly id: number;
  readonly partNo: string;
  /** Its board grade; null when only the pallets held for the job say what it is. */
  readonly grade: string | null;
  readonly isTrim: boolean;
  readonly description: string;
  readonly kind: StockPartKind;
  readonly width16ths: number | null;
  readonly length16ths: number | null;
  /** Free stock plus what is held for this job. */
  readonly available: number;
  /** Held for this job (bought or received for it). */
  readonly held: number;
  readonly isJobBoard: boolean;
}

/**
 * What the job can be issued: board parts with stock (and the job's own board), and anything
 * held for the job. `choices` is null when the user can't read stock (the dialog then offers
 * only the job's own board); `loaded` once both lists have come back.
 */
function useBoardChoices(job: WorksOrder): {
  readonly choices: ReadonlyArray<BoardChoice> | null;
  readonly loaded: boolean;
} {
  const { canCall } = useAccess();
  const partsResult = useAtomValue(queryIf(canCall("pageParts"), () => partsOfKindAtom("board")));
  const palletsResult = useAtomValue(
    queryIf(canCall("listPallets"), () => jobPalletsQuery(job.woNo)),
  );
  const loaded = AsyncResult.isNotInitial(partsResult) && AsyncResult.isNotInitial(palletsResult);
  const parts = AsyncResult.getOrElse(partsResult, () => null);
  const pallets = AsyncResult.getOrElse(palletsResult, () => null);
  if (parts === null) return { choices: null, loaded };

  const held = new Map<
    number,
    { qty: number; partNo: string; description: string; kind: StockPartKind }
  >();
  for (const p of pallets ?? []) {
    if (p.partId === job.partId || p.partKind === "finished" || p.quantity <= 0) continue;
    const prev = held.get(p.partId);
    held.set(p.partId, {
      qty: (prev?.qty ?? 0) + p.quantity,
      partNo: p.partNo,
      description: p.partDescription,
      kind: p.partKind,
    });
  }

  const choices: Array<BoardChoice> = [];
  for (const p of parts) {
    const heldQty = held.get(p.id)?.qty ?? 0;
    const available = p.free + heldQty;
    const isJobBoard = p.id === job.boardPartId;
    if (available <= 0 && !isJobBoard) continue;
    choices.push({
      id: p.id,
      partNo: p.partNo,
      grade: p.grade,
      isTrim: p.isTrim,
      description: p.description,
      kind: p.kind,
      width16ths: p.deckle16ths,
      length16ths: p.chop16ths,
      available,
      held: heldQty,
      isJobBoard,
    });
  }
  for (const [id, h] of held) {
    if (choices.some((c) => c.id === id)) continue;
    choices.push({
      id,
      partNo: h.partNo,
      grade: null,
      isTrim: false,
      description: h.description,
      kind: h.kind,
      width16ths: null,
      length16ths: null,
      available: h.qty,
      held: h.qty,
      isJobBoard: false,
    });
  }
  // The job's board, then what is held for it, then the rest by part number.
  const rank = (c: BoardChoice) => (c.isJobBoard ? 0 : c.held > 0 ? 1 : 2);
  choices.sort((a, b) => rank(a) - rank(b) || a.partNo.localeCompare(b.partNo));
  return { choices, loaded };
}

/**
 * Board that stands in for the board the job's spec names: the job is then costed with it.
 * On a job whose spec names a mill grade, the board bought for it (held for the job) is its own.
 */
const isSubstitute = (job: WorksOrder, choice: BoardChoice) =>
  job.needsBoard &&
  choice.kind === "board" &&
  !choice.isJobBoard &&
  !(job.boardPartId === null && choice.held > 0);

/** Same sheet size as the job's, either way round. */
const sameSize = (job: WorksOrder, c: BoardChoice) => {
  const w = job.sheetWidth16ths;
  const l = job.sheetLength16ths;
  if (w === null || l === null || c.width16ths === null || c.length16ths === null) return false;
  return (c.width16ths === w && c.length16ths === l) || (c.width16ths === l && c.length16ths === w);
};

interface Line {
  /** Also the line's idempotency key: a retry issues it once. */
  readonly key: string;
  readonly partId: number | null;
  readonly quantity: number | undefined;
  /** Someone typed the quantity: it is no longer worked out for them. */
  readonly typed: boolean;
  /**
   * The PO lot to issue from, as on the load tag (null = PO unknown); undefined takes the job's
   * held sheets, then the oldest PO first.
   */
  readonly fromPoRef?: string | null | undefined;
}

const newLine = (
  partId: number | null,
  quantity: number | undefined,
  fromPoRef?: string | null,
): Line => ({
  key: crypto.randomUUID(),
  partId,
  quantity,
  typed: false,
  ...(fromPoRef !== undefined ? { fromPoRef } : {}),
});

/** A select value for a PO lot: the oldest first, a PO, or the PO unknown lot. */
const OLDEST_PO = "oldest";
const UNKNOWN_PO = "unknown";
const poValue = (poRef: string | null | undefined) =>
  poRef === undefined ? OLDEST_PO : poRef === null ? UNKNOWN_PO : poRef;

/** The overage typed, percent to two places; null when it is not 0 to 10. */
const parseOverage = (text: string): number | null => {
  const trimmed = text.trim().replace(/%$/, "").trim();
  const value = trimmed === "" ? Number.NaN : Number(trimmed);
  return value >= 0 && value <= MAX_BOARD_OVERAGE_PCT ? Math.round(value * 100) / 100 : null;
};

/** What the job gets out of a sheet of the board; null when the job needs no board. */
const useOfBoard = (job: WorksOrder, choice: BoardChoice | undefined, partId: number | null) => {
  const layout = job.boardLayout;
  if (layout === null || job.boardRequiredQty === null) return null;
  if (choice) return boardUse(layout, job.boardRequiredQty, choice, choice.isJobBoard);
  // Staff who can't read stock are offered the job's own board only.
  if (partId === null || partId !== job.boardPartId) return null;
  const own = { width16ths: layout.sheetWidth16ths, length16ths: layout.sheetLength16ths };
  return boardUse(layout, job.boardRequiredQty, own, true);
};

const usedText = (pct: number) => `${pct.toFixed(1)}%`;

/** "2 out · 81.4% of sheet used", or plainly what isn't known. */
const boardUseText = (use: BoardUse): string => {
  const out = use.up === null ? null : `${use.up} out`;
  const unknown = (why: string) =>
    out === null ? `Number out not known: ${why}` : `${out} · % used not known: ${why}`;
  switch (use.problem) {
    case "does_not_fit":
      return "Blank doesn't fit this sheet";
    case "sheet_unknown":
      return unknown("no sheet size");
    case "blank_unknown":
      return unknown("no blank size on the item");
    case "item_differs":
      return `${out} on the item · % used not known: ${
        use.fits ? `only ${use.fits} fit by size` : "by size the blank doesn't fit this sheet"
      }`;
    case null:
      return `${out} · ${usedText(use.usedPct ?? 0)} of sheet used`;
  }
};

/** The same in a few words, for a quick pick. */
const boardUseShort = (use: BoardUse): string => {
  if (use.problem === "does_not_fit") return "doesn't fit";
  if (use.up === null) return "number out not known";
  const used = use.usedPct === null ? "% used not known" : `${usedText(use.usedPct)} used`;
  return `${use.up} out · ${used}`;
};

function IssueMaterialForm({
  job,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly onDone: () => void;
}) {
  const issue = useAtomSet(issueMaterialAtom, { mode: "promiseExit" });
  const { canCall } = useAccess();
  const [serverError, setServerError] = useState<string | null>(null);
  // Stock board goes out with the job's overage (Setup > Company's until someone chooses).
  const standardPct = job.stockBoardOveragePct;
  const [overageText, setOverageText] = useState(String(job.boardOveragePct));
  // While what is typed is not a percent, the sheets stay as they were.
  const [overagePct, setOveragePct] = useState(job.boardOveragePct);
  const overageInvalid = standardPct !== null && parseOverage(overageText) === null;
  const need = boardRequirement(job, overagePct);
  const toIssue = need?.toIssue ?? 0;
  const { choices, loaded } = useBoardChoices(job);
  // The sheets left per PO of each board: free, and held for this job.
  const lots =
    AsyncResult.getOrElse(
      useAtomValue(queryIf(canCall("listBoardLots"), () => boardLotsAtom({ woNo: job.woNo }))),
      () => null,
    ) ?? [];
  const lotsOf = (partId: number | null) => {
    const byPo = new Map<string | null, { poRef: string | null; sheets: number; held: number }>();
    for (const lot of lots) {
      if (lot.partId !== partId) continue;
      const prev = byPo.get(lot.poRef) ?? { poRef: lot.poRef, sheets: 0, held: 0 };
      byPo.set(lot.poRef, {
        poRef: lot.poRef,
        sheets: prev.sheets + lot.sheets,
        held: prev.held + (lot.worksOrderNo === null ? 0 : lot.sheets),
      });
    }
    return [...byPo.values()];
  };
  const choiceOf = (partId: number | null) =>
    partId === null ? undefined : choices?.find((c) => c.id === partId);
  const useOf = (partId: number | null) => useOfBoard(job, choiceOf(partId), partId);

  /**
   * Sheets of a board for `left` of the job's own sheets, up to what there is of it: fewer of a
   * board with more out. None when the blank does not fit it.
   */
  const suggest = (partId: number | null, left: number, pct = overagePct) => {
    const use = useOf(partId);
    if (left <= 0 || use?.problem === "does_not_fit") return undefined;
    const sheets = sheetsOfBoard(left, use, job.boardRequiredQty ?? 0, pct);
    const choice = choiceOf(partId);
    return (choice ? Math.min(sheets, Math.max(choice.available, 0)) : sheets) || undefined;
  };

  const [lines, setLines] = useState<ReadonlyArray<Line>>(() => [
    newLine(job.boardPartId, toIssue > 0 ? toIssue : undefined),
  ]);
  // Lines issued by an earlier submit that then failed on a later line: kept, not resent.
  const [issued, setIssued] = useState<ReadonlyMap<string, string>>(new Map());

  // Once stock has loaded, the first line starts as the job's board (or the board held for
  // it), with what is still to issue up to what there is.
  const touched = useRef(false);
  // A sample's stock sheet picker waits for this line, so its own first pick doesn't race it.
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (loaded) setStarted(true);
    if (touched.current || !loaded || choices === null) return;
    touched.current = true;
    const first =
      choices.find((c) => c.isJobBoard) ??
      choices.find((c) => c.held > 0 && c.kind === "board") ??
      null;
    setLines((current) =>
      current.length === 1 && current[0]
        ? [
            {
              ...current[0],
              partId: first?.id ?? current[0].partId,
              quantity:
                first && toIssue > 0 && first.available > 0
                  ? suggest(first.id, toIssue)
                  : current[0].quantity,
            },
          ]
        : current,
    );
  }, [choices, loaded, toIssue]);

  // The first line follows the overage until someone types a quantity.
  const changeOverage = (text: string) => {
    setOverageText(text);
    const pct = parseOverage(text);
    if (pct === null) return;
    setOveragePct(pct);
    const left = boardRequirement(job, pct)?.toIssue ?? 0;
    if (left <= 0) return;
    setLines((current) => {
      const [only] = current;
      if (current.length !== 1 || !only || only.typed || issued.has(only.key)) return current;
      return [{ ...only, quantity: suggest(only.partId, left, pct) ?? only.quantity }];
    });
  };

  const edit = (key: string, patch: Partial<Omit<Line, "key">>) => {
    touched.current = true;
    setLines((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };
  const remove = (key: string) => {
    touched.current = true;
    setLines((current) =>
      current.length > 1
        ? current.filter((l) => l.key !== key)
        : current.map((l) => ({ ...l, partId: null })),
    );
  };
  /** In the job's own sheets: a line of a board with more out counts for more of them. */
  const stillToIssue = (exceptKey?: string) => {
    const covered = lines
      .filter((l) => l.key !== exceptKey)
      .reduce(
        (sum, l) =>
          sum +
          jobSheetsOf(l.quantity ?? 0, useOf(l.partId), job.boardRequiredQty ?? 0, overagePct),
        0,
      );
    return Math.max(0, Math.ceil(toIssue - covered - 1e-6));
  };

  /** A quick pick: adds the board as a line, or takes it off again. */
  const toggle = (choice: BoardChoice) => {
    touched.current = true;
    const existing = lines.find((l) => l.partId === choice.id);
    if (existing) {
      if (!issued.has(existing.key)) remove(existing.key);
      return;
    }
    const blank = lines.find((l) => l.partId === null && !issued.has(l.key));
    const quantity = blank?.typed ? blank.quantity : suggest(choice.id, stillToIssue(blank?.key));
    if (blank) edit(blank.key, { partId: choice.id, quantity });
    else setLines((current) => [...current, newLine(choice.id, quantity)]);
  };

  const [lineError, setLineError] = useState<string | null>(null);

  const defaultValues: IssueValues = {
    damagedQty: undefined,
    shortQty: undefined,
    notes: "",
    issuedOn: todayIso(),
  };

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(IssueFormSchema) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      setLineError(null);
      if (overageInvalid) return;
      if (lines.some((l) => l.partId === null && !issued.has(l.key))) {
        setLineError("Choose a board for every line, or take the empty line off.");
        return;
      }
      if (lines.some((l) => !((l.quantity ?? 0) > 0))) {
        setLineError("Enter the sheets issued for every board.");
        return;
      }
      if (lines.some((l) => !issued.has(l.key) && !Number.isInteger(l.quantity))) {
        setLineError("Sheets are whole numbers.");
        return;
      }
      const total = lines.reduce((sum, l) => sum + (l.quantity ?? 0), 0);
      if ((value.damagedQty ?? 0) > total) {
        setLineError("Damaged can't be more than the sheets issued.");
        return;
      }
      // A day before today is issued at midday that day; today is issued now.
      const backdated = value.issuedOn !== todayIso();
      // Damaged sheets go against the lines in order, short and notes on the first.
      let damagedLeft = value.damagedQty ?? 0;
      const done = new Map(issued);
      for (const [n, line] of lines.entries()) {
        const quantity = line.quantity ?? 0;
        const damaged = Math.min(damagedLeft, quantity);
        damagedLeft -= damaged;
        if (done.has(line.key) || line.partId === null) continue;
        const choice = choiceOf(line.partId);
        const exit = await issue({
          payload: {
            woNo: job.woNo,
            partId: line.partId,
            quantity,
            idempotencyKey: line.key,
            ...(line.fromPoRef !== undefined ? { fromPoRef: line.fromPoRef } : {}),
            ...(damaged > 0 ? { damagedQty: damaged } : {}),
            ...(n === 0 && value.shortQty ? { shortQty: value.shortQty } : {}),
            ...(n === 0 && value.notes.trim() ? { notes: value.notes.trim() } : {}),
            // Any board but the spec's own goes as a substitute (the server decides which are).
            ...(line.partId !== job.boardPartId && (choice?.kind ?? "board") === "board"
              ? { substitute: true }
              : {}),
            ...(backdated ? { issuedAt: new Date(`${value.issuedOn}T12:00:00`) } : {}),
            ...(standardPct !== null ? { overagePct } : {}),
          },
          reactivityKeys: [productionKey, stockKey],
        });
        if (Exit.isFailure(exit)) {
          setIssued(done);
          setServerError(
            done.size > 0
              ? `${describeFailure(exit)} The boards marked issued went to the job.`
              : describeFailure(exit),
          );
          return;
        }
        const partNo = exit.value[0]?.partNo ?? choice?.partNo ?? "";
        done.set(line.key, `${formatNumber(quantity)} of ${describePartNo(partNo)}`);
      }
      toast.success(`Issued ${formatNumber(total)} to job ${job.woNo}`, {
        description: [...done.values()].join(" · "),
      });
      onDone();
    },
  });

  const canChoose = choices !== null;
  // A sample is cut from a stock sheet, chosen as Board decisions chooses one: the sheet it
  // needs on top, the stock sheets that fit underneath. The picker sets the last line not yet
  // issued; "Add board" adds another.
  const sampleChooser =
    job.sample !== null &&
    canChoose &&
    !!job.boardLayout?.blankWidth16ths &&
    !!job.boardLayout.blankLength16ths &&
    canCall("listStockBoardSheets");
  const pickerLine = [...lines].reverse().find((l) => !issued.has(l.key));
  const chooseSheet = (partId: number) => {
    if (pickerLine === undefined) {
      touched.current = true;
      setLines((current) => [...current, newLine(partId, suggest(partId, stillToIssue()))]);
    } else {
      edit(pickerLine.key, {
        partId,
        quantity: suggest(partId, stillToIssue(pickerLine.key)),
        typed: false,
      });
    }
  };
  // Every board line takes all there is of it and the job still wants more.
  const shortOfStock =
    lines.length > 0 &&
    lines.every((l) => {
      const c = choiceOf(l.partId);
      return !issued.has(l.key) && c !== undefined && (l.quantity ?? 0) >= c.available;
    })
      ? stillToIssue()
      : 0;
  const quickPicks = (choices ?? [])
    // The sample's picker lists free stock sheets; board held for the job stays a quick pick.
    .filter((c) => (sampleChooser ? c.held > 0 : c.isJobBoard || c.held > 0 || sameSize(job, c)))
    .filter((c) => c.available > 0 || lines.some((l) => l.partId === c.id))
    .slice(0, 8);
  const pickable = (choices ?? []).map((c) => {
    const use = useOf(c.id);
    return {
      id: c.id,
      partNo: c.partNo,
      grade: c.grade,
      isTrim: c.isTrim,
      deckle16ths: c.width16ths,
      chop16ths: c.length16ths,
      description: c.description,
      note: `${formatNumber(c.available)} available`,
      ...(use ? { detail: boardUseText(use) } : {}),
    };
  });
  const overageChoices =
    standardPct === null
      ? []
      : [...new Set([0, standardPct, MAX_BOARD_OVERAGE_PCT])].sort((a, b) => a - b);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Issue material</DialogTitle>
        <DialogDescription>
          Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        {!sampleChooser && (
          <BoardRequirement
            job={job}
            overagePct={overagePct}
            className="bg-muted/60 text-muted-foreground rounded-lg px-3 py-2 text-xs"
          />
        )}
        {sampleChooser &&
          (started ? (
            <SampleBoardChooser
              job={job}
              value={pickerLine?.partId ?? null}
              onChoose={(use) => chooseSheet(use.sheet.partId)}
              requirement={<BoardRequirement job={job} overagePct={overagePct} />}
              footer={<SampleBoardNotInStock woNo={job.woNo} />}
            />
          ) : (
            <Skeleton className="h-64 rounded-lg" />
          ))}

        {standardPct !== null && need && (
          <div className="grid gap-1.5">
            <span id="issue-overage-label" className="text-sm font-medium">
              Extra sheets
            </span>
            {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't be laid out as a row */}
            <div
              role="group"
              aria-labelledby="issue-overage-label"
              className="flex flex-wrap items-center gap-1.5"
            >
              {overageChoices.map((pct) => {
                const on = !overageInvalid && pct === overagePct;
                return (
                  <Button
                    key={pct}
                    type="button"
                    variant={on ? "secondary" : "outline"}
                    size="sm"
                    aria-pressed={on}
                    onClick={() => changeOverage(String(pct))}
                  >
                    {on && <CheckIcon className="size-3.5" />}
                    {pct === 0 ? "None" : `${formatNumber(pct)}%`}
                  </Button>
                );
              })}
              <Input
                inputMode="decimal"
                autoComplete="off"
                aria-label="Extra percent"
                aria-invalid={overageInvalid}
                aria-describedby="issue-overage-note"
                className="h-8 w-16 tabular"
                value={overageText}
                onChange={(e) => changeOverage(e.target.value)}
              />
              <span className="text-muted-foreground text-sm">%</span>
            </div>
            <span
              id="issue-overage-note"
              role={overageInvalid ? "alert" : undefined}
              className={cn(
                "text-xs",
                overageInvalid ? "text-critical-ink" : "text-muted-foreground",
              )}
            >
              {overageInvalid
                ? `Enter a percent from 0 to ${MAX_BOARD_OVERAGE_PCT}.`
                : overagePct > 0
                  ? `${formatInteger(need.required - need.needed)} extra sheets on the ${formatInteger(need.needed)} the job needs. The standard is ${formatNumber(standardPct)}%.`
                  : `No extra: issue exactly the ${formatInteger(need.needed)} sheets the job needs.`}
            </span>
          </div>
        )}

        {quickPicks.length > 0 && (
          <div className="grid gap-1.5">
            <span className="text-muted-foreground text-xs font-medium">
              Board for this job · click to add or take off
            </span>
            <div className="flex flex-wrap gap-1.5">
              {quickPicks.map((c) => {
                const picked = lines.some((l) => l.partId === c.id);
                const use = useOf(c.id);
                return (
                  <Button
                    key={c.id}
                    type="button"
                    variant={picked ? "secondary" : "outline"}
                    size="sm"
                    aria-pressed={picked}
                    className="h-auto min-h-8 gap-1.5 py-1 text-xs"
                    onClick={() => toggle(c)}
                  >
                    {picked && <CheckIcon className="size-3.5" />}
                    <BoardName choice={c} />
                    {use && (
                      <span className="text-muted-foreground tabular">{boardUseShort(use)}</span>
                    )}
                    <span className="text-muted-foreground tabular">
                      {formatNumber(c.available)} in stock
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid gap-2">
          <div className="text-muted-foreground grid grid-cols-[minmax(0,1fr)_7rem_2rem] gap-2 text-xs font-medium">
            <span>Board</span>
            <span>Sheets</span>
          </div>
          {lines.map((line, n) => (
            <LineRow
              key={line.key}
              job={job}
              n={n + 1}
              line={line}
              choice={choiceOf(line.partId)}
              use={useOf(line.partId)}
              overagePct={overagePct}
              canChoose={canChoose}
              pickable={pickable}
              issuedAs={issued.get(line.key)}
              removable={lines.length > 1 || line.partId !== null}
              onChange={(patch) => {
                if ("quantity" in patch) edit(line.key, { ...patch, typed: true });
                else if (line.typed || patch.partId === undefined) edit(line.key, patch);
                else {
                  // Another board: the sheets of it that are still to issue.
                  const left = stillToIssue(line.key);
                  edit(line.key, { ...patch, quantity: suggest(patch.partId, left) });
                }
              }}
              onRemove={() => remove(line.key)}
            />
          ))}
          {lines.map((line) => {
            const pos = lotsOf(line.partId);
            if (pos.length < 2 || issued.has(line.key)) return null;
            const taken = new Set(
              lines
                .filter((l) => l.partId === line.partId && l.key !== line.key)
                .map((l) => poValue(l.fromPoRef)),
            );
            const next = pos.find(
              (p) => !taken.has(poValue(p.poRef)) && poValue(p.poRef) !== poValue(line.fromPoRef),
            );
            return (
              <div key={`po-${line.key}`} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">
                  {describePartNo(choiceOf(line.partId)?.partNo ?? "")} from
                </span>
                <Select
                  value={poValue(line.fromPoRef)}
                  onValueChange={(v) =>
                    edit(line.key, {
                      fromPoRef: v === OLDEST_PO ? undefined : v === UNKNOWN_PO ? null : v,
                    })
                  }
                >
                  <SelectTrigger
                    size="sm"
                    className="h-7 w-auto text-xs"
                    aria-label={`PO for line ${lines.indexOf(line) + 1}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={OLDEST_PO}>
                      Oldest PO first ({poRefText(pos[0]?.poRef ?? null)})
                    </SelectItem>
                    {pos.map((p) => (
                      <SelectItem key={poValue(p.poRef)} value={poValue(p.poRef)}>
                        {poRefText(p.poRef)} · {formatNumber(p.sheets)}
                        {p.held > 0 ? " (held for this job)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {next && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => {
                      touched.current = true;
                      // Split across two POs: this line keeps its PO, a new one takes the next.
                      const mine =
                        line.fromPoRef === undefined ? (pos[0]?.poRef ?? null) : line.fromPoRef;
                      const room = pos.find((p) => poValue(p.poRef) === poValue(mine))?.sheets ?? 0;
                      const qty = line.quantity ?? 0;
                      const keep = Math.min(qty, room);
                      setLines((current) => [
                        ...current.map((l) =>
                          l.key === line.key
                            ? { ...l, fromPoRef: mine, quantity: keep || l.quantity, typed: true }
                            : l,
                        ),
                        newLine(line.partId, qty - keep > 0 ? qty - keep : undefined, next.poRef),
                      ]);
                    }}
                  >
                    Split across another PO
                  </Button>
                )}
              </div>
            );
          })}
          {canChoose && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="justify-self-start"
              onClick={() => {
                touched.current = true;
                const left = stillToIssue();
                setLines((current) => [...current, newLine(null, left > 0 ? left : undefined)]);
              }}
            >
              <PlusIcon />
              Add board
            </Button>
          )}
          {shortOfStock > 0 && (
            <p className="text-warning-ink text-xs">
              {formatNumber(shortOfStock)} short of the {formatInteger(need?.required ?? 0)} to
              issue{overagePct > 0 ? " with the overage" : ""}: there isn't enough of this board.
              Add another board or issue the rest later.
            </p>
          )}
          {lineError && (
            <p role="alert" className="text-critical-ink text-sm">
              {lineError}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="damagedQty">
            {(f) => <f.NumberField label="Damaged" min={0} step="any" placeholder="0" />}
          </form.AppField>
          <form.AppField name="shortQty">
            {(f) => <f.NumberField label="Short" min={0} step="any" placeholder="0" />}
          </form.AppField>
        </div>
        <form.AppField name="issuedOn">
          {(f) => <f.TextField label="Issue date" type="date" max={todayIso()} className="w-44" />}
        </form.AppField>
        <form.AppField name="notes">
          {(f) => (
            <f.TextareaField
              label="Notes"
              rows={2}
              placeholder="What was damaged or short, or why the board was swapped"
            />
          )}
        </form.AppField>
      </div>

      {serverError && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {serverError}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Issue</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** A board by its size in inches and grade ("48 × 96 in · ECT 32 C"), else its part number. */
function BoardName({ choice }: { readonly choice: BoardChoice }) {
  const size =
    choice.width16ths && choice.length16ths
      ? sheetSizeText(choice.width16ths, choice.length16ths)
      : boardSizeOf(choice.partNo);
  if (size === null) return <span className="font-mono">{choice.partNo}</span>;
  const grade = describePartNo(choice.partNo).split(" · ")[0];
  return (
    <span>
      <span className="font-medium tabular">{size}</span>
      {grade && grade !== choice.partNo && (
        <span className="text-muted-foreground"> · {grade}</span>
      )}
    </span>
  );
}

function LineRow({
  job,
  n,
  line,
  choice,
  use,
  overagePct,
  canChoose,
  pickable,
  issuedAs,
  removable,
  onChange,
  onRemove,
}: {
  readonly job: WorksOrder;
  readonly n: number;
  readonly line: Line;
  readonly choice: BoardChoice | undefined;
  /** What the job gets out of a sheet of it. */
  readonly use: BoardUse | null;
  readonly overagePct: number;
  readonly canChoose: boolean;
  readonly pickable: ReadonlyArray<PickablePart>;
  /** Set once the line went to the job. */
  readonly issuedAs: string | undefined;
  readonly removable: boolean;
  readonly onChange: (patch: { partId?: number | null; quantity?: number | undefined }) => void;
  readonly onRemove: () => void;
}) {
  const id = `issue-board-${line.key}`;
  const done = issuedAs !== undefined;
  const substitute = choice !== undefined && isSubstitute(job, choice);
  const short = choice !== undefined && (line.quantity ?? 0) > choice.available;
  const jobSheets =
    job.boardRequiredQty === null ? null : withOverage(job.boardRequiredQty, overagePct);
  const sheets = use === null || use.needed === null ? null : withOverage(use.needed, overagePct);
  return (
    <div
      className={cn(
        "grid gap-1.5 rounded-lg border px-3 py-2",
        substitute && "border-warning/60 bg-warning-soft/40",
      )}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_7rem_2rem] items-center gap-2">
        <label htmlFor={id} className="sr-only">
          Board {n}
        </label>
        {canChoose && !done ? (
          <PartPicker
            id={id}
            parts={pickable}
            value={line.partId ?? 0}
            onChange={(partId) => onChange({ partId })}
            placeholder="Choose a board…"
            searchPlaceholder="Search size or grade, e.g. 48 x 96…"
            emptyText="No board in stock matches."
          />
        ) : (
          <span id={id} className="py-1.5 text-sm">
            {choice ? (
              <PartNo
                partNo={choice.partNo}
                width16ths={choice.width16ths}
                length16ths={choice.length16ths}
                inline
              />
            ) : line.partId === job.boardPartId &&
              job.sheetWidth16ths !== null &&
              job.sheetLength16ths !== null ? (
              <span className="font-medium tabular">
                {sheetSizeText(job.sheetWidth16ths, job.sheetLength16ths)}
              </span>
            ) : line.partId === null ? (
              <span className="text-muted-foreground">Ask stores which board to issue</span>
            ) : (
              <span className="text-muted-foreground">The job's board</span>
            )}
          </span>
        )}
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          step="1"
          placeholder="0"
          aria-label={`Sheets ${n}`}
          className="tabular"
          disabled={done}
          value={line.quantity ?? ""}
          onChange={(e) =>
            onChange({
              quantity: e.target.value === "" ? undefined : e.target.valueAsNumber,
            })
          }
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={`Take board ${n} off`}
          disabled={done || !removable}
          onClick={onRemove}
        >
          <XIcon />
        </Button>
      </div>
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {done && (
          <Badge variant="secondary" className="gap-1">
            <CheckIcon className="size-3" /> Issued
          </Badge>
        )}
        {choice?.isJobBoard && <Badge variant="outline">Job's board</Badge>}
        {choice && !choice.isJobBoard && choice.held > 0 && (
          <Badge variant="outline">Held for this job</Badge>
        )}
        {substitute && (
          <Badge className="bg-warning-soft text-warning-ink border-warning/60">Substitute</Badge>
        )}
        {choice && (
          <span className={cn("tabular", short && "text-warning-ink font-medium")}>
            {short
              ? `Only ${formatNumber(choice.available)} available`
              : `${formatNumber(choice.available)} available`}
            {choice.held > 0 && ` · ${formatNumber(choice.held)} held for this job`}
          </span>
        )}
        {use && (
          <span className="basis-full tabular" data-testid={`board-use-${n}`}>
            <span className={cn(use.problem === "does_not_fit" && "text-warning-ink font-medium")}>
              {boardUseText(use)}
            </span>
            {sheets !== null && ` · ${formatInteger(sheets)} sheets for the whole job`}
            {use.needed === null && use.up !== null && (
              <> · sheets needed not worked out: the job is cut from more than one blank</>
            )}
          </span>
        )}
        {sheets !== null && jobSheets !== null && sheets !== jobSheets && (
          <span className="basis-full">
            The job counts {formatInteger(jobSheets)} of its own sheets, so once this board is
            issued it {sheets < jobSheets ? "still shows sheets to issue" : "shows as over"}.
          </span>
        )}
        {substitute && (
          <span className="text-warning-ink basis-full">
            Not the job's board: the job is costed with this board.
          </span>
        )}
      </div>
    </div>
  );
}
