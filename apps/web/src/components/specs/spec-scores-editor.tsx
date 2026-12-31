import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  CalculatorIcon,
  GripVerticalIcon,
  LockIcon,
  LockOpenIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { formatSixteenths, parseSixteenths, sixteenthsText } from "./spec-format";

/** At most this many score parts a way (the spec keeps 12). */
export const MAX_SCORES = 12;

/** Score parts as typed, one per row, to sixteenths; undefined when one is not a size. */
export const parseScoreRows = (rows: ReadonlyArray<string>): Array<number> | undefined => {
  const typed = rows.map((r) => r.trim()).filter(Boolean);
  const scores = typed.map((r) => parseSixteenths(r));
  return scores.every((s): s is number => s !== undefined && s > 0) ? scores : undefined;
};

/** Stored score parts as rows to type over. */
export const scoreRows = (scores: ReadonlyArray<number>): ReadonlyArray<string> =>
  scores.map(sixteenthsText);

/** The form's check of one way's score rows. */
export const scoreRowsError = (rows: ReadonlyArray<string>): string | undefined => {
  if (parseScoreRows(rows) === undefined) return "Enter each score in inches, e.g. 2.125";
  return rows.filter((r) => r.trim()).length > MAX_SCORES
    ? `At most ${MAX_SCORES} scores`
    : undefined;
};

const sum = (xs: ReadonlyArray<number>) => xs.reduce((a, b) => a + b, 0);

/**
 * One way's scores (mill across the blank width, or cross along its length) as rows: each part
 * its own field, added, deleted and dragged into order, with the running total against the
 * blank so it can be seen to add up.
 */
export function ScoreListEditor({
  id,
  label,
  description,
  rows,
  onChange,
  blank16ths,
  blankLabel,
  error,
  disabled,
  dense = false,
}: {
  /** Unique on the page: the rows' ids and accessible names hang off it. */
  readonly id: string;
  readonly label: string;
  readonly description?: ReactNode;
  readonly rows: ReadonlyArray<string>;
  readonly onChange: (rows: Array<string>) => void;
  /** The blank the parts add up to; 0 when it has none. */
  readonly blank16ths: number;
  /** "blank width", "blank length". */
  readonly blankLabel: string;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
  /** Tighter rows, so two lists fit side by side in a narrow column. */
  readonly dense?: boolean;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );
  const parts = rows.map((r) => (r.trim() === "" ? 0 : (parseSixteenths(r) ?? Number.NaN)));
  const valid = parts.every((p) => Number.isFinite(p));
  const total = valid ? sum(parts) : null;
  const set = (i: number, value: string) => onChange(rows.map((r, j) => (j === i ? value : r)));
  const remove = (i: number) => onChange(rows.filter((_, j) => j !== i));
  const add = () => onChange([...rows, ""]);
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [row] = next.splice(from, 1);
    next.splice(to, 0, row ?? "");
    onChange(next);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    move(Number(active.id), Number(over.id));
  };
  let at = 0;
  return (
    <fieldset
      className={cn("grid content-start", dense ? "min-w-0 gap-1.5" : "gap-2")}
      aria-labelledby={`${id}-label`}
    >
      <div
        className={cn("flex items-baseline justify-between gap-2", dense && "flex-wrap gap-y-0.5")}
      >
        <span id={`${id}-label`} className="text-sm font-medium">
          {label}
        </span>
        <ScoreTotal total={total} blank16ths={blank16ths} blankLabel={blankLabel} id={id} />
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No scores.</p>
      ) : (
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          <ol className={cn("grid", dense ? "gap-1" : "gap-1.5")}>
            {rows.map((row, i) => {
              const part = parts[i] ?? 0;
              at += Number.isFinite(part) ? part : 0;
              return (
                <ScoreRow
                  // Rows have no identity of their own; the index is their place in the order.
                  key={i}
                  index={i}
                  id={id}
                  label={label}
                  value={row}
                  at={at}
                  invalid={!Number.isFinite(part) || (row.trim() !== "" && part <= 0)}
                  disabled={disabled}
                  onChange={(v) => set(i, v)}
                  onRemove={() => remove(i)}
                  onMove={(to) => move(i, to)}
                  last={i === rows.length - 1}
                  dense={dense}
                />
              );
            })}
          </ol>
        </DndContext>
      )}
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={add}
          disabled={disabled || rows.length >= MAX_SCORES}
          aria-label={`Add score to ${label}`}
        >
          <PlusIcon />
          Add score
        </Button>
        {description && !error && (
          <p className="text-muted-foreground text-right text-xs">{description}</p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-right text-xs">
            {error}
          </p>
        )}
      </div>
    </fieldset>
  );
}

/** The reverse score lines that the cross score rows still have, in order. */
export const reverseLinesWithin = (
  lines: ReadonlyArray<number>,
  rows: ReadonlyArray<string>,
): Array<number> => {
  const count = Math.max(0, rows.filter((r) => r.trim()).length - 1);
  return [...new Set(lines)].filter((l) => l >= 1 && l <= count).sort((a, b) => a - b);
};

/**
 * Which cross score lines are scored from the other side of the board (reverse scores): a tick
 * for each line between two parts, counted from the glue flap end, with where it falls.
 */
export function ReverseScorePicker({
  id,
  rows,
  lines,
  onChange,
  disabled,
}: {
  readonly id: string;
  /** The cross score parts as typed. */
  readonly rows: ReadonlyArray<string>;
  readonly lines: ReadonlyArray<number>;
  readonly onChange: (lines: Array<number>) => void;
  readonly disabled?: boolean;
}) {
  const parts = rows.filter((r) => r.trim()).map((r) => parseSixteenths(r) ?? Number.NaN);
  const count = Math.max(0, parts.length - 1);
  const picked = new Set(reverseLinesWithin(lines, rows));
  const toggle = (line: number, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(line);
    else next.delete(line);
    onChange([...next].sort((a, b) => a - b));
  };
  let at = 0;
  return (
    <fieldset className="grid gap-2" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className="text-sm font-medium">
        Reverse scores
      </span>
      {count === 0 ? (
        <p className="text-muted-foreground text-sm">
          The cross scores have no score lines to reverse.
        </p>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {Array.from({ length: count }, (_, i) => {
            const line = i + 1;
            at += parts[i] ?? 0;
            const where = Number.isFinite(at) && at > 0 ? ` at ${formatSixteenths(at)}` : "";
            return (
              <div key={line} className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-${line}`}
                  checked={picked.has(line)}
                  disabled={disabled}
                  onCheckedChange={(v) => toggle(line, v === true)}
                />
                <Label htmlFor={`${id}-${line}`} className="font-normal">
                  {`Line ${line}${where}`}
                </Label>
              </div>
            );
          })}
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Tick the cross score lines scored from the other side. Each takes a reverse scoring tool.
      </p>
    </fieldset>
  );
}

function ScoreTotal({
  id,
  total,
  blank16ths,
  blankLabel,
}: {
  readonly id: string;
  readonly total: number | null;
  readonly blank16ths: number;
  readonly blankLabel: string;
}) {
  if (total === null) return null;
  const off = blank16ths > 0 && total > 0 ? total - blank16ths : 0;
  return (
    <span
      data-testid={`${id}-total`}
      className={cn(
        "text-xs tabular-nums",
        off === 0 ? "text-muted-foreground" : "text-destructive font-medium",
      )}
    >
      Total {total > 0 ? formatSixteenths(total) : "0″"}
      {blank16ths > 0 && (
        <>
          {" "}
          of {formatSixteenths(blank16ths)} {blankLabel}
          {total > 0 &&
            (off === 0
              ? " · adds up"
              : ` · ${formatSixteenths(Math.abs(off))} ${off > 0 ? "over" : "short"}`)}
        </>
      )}
    </span>
  );
}

function ScoreRow({
  id,
  label,
  index,
  value,
  at,
  invalid,
  disabled,
  last,
  dense,
  onChange,
  onRemove,
  onMove,
}: {
  readonly id: string;
  readonly label: string;
  readonly index: number;
  readonly value: string;
  /** Where the score line falls from the start of the blank, sixteenths. */
  readonly at: number;
  readonly invalid: boolean;
  readonly disabled?: boolean | undefined;
  readonly last: boolean;
  readonly dense: boolean;
  readonly onChange: (value: string) => void;
  readonly onRemove: () => void;
  readonly onMove: (to: number) => void;
}) {
  const drag = useDraggable({ id: String(index), disabled: !!disabled });
  const drop = useDroppable({ id: String(index) });
  const style = drag.transform
    ? { transform: `translate3d(0, ${drag.transform.y}px, 0)`, zIndex: 10 }
    : undefined;
  const n = index + 1;
  return (
    <li
      ref={(el) => {
        drag.setNodeRef(el);
        drop.setNodeRef(el);
      }}
      style={style}
      data-testid={`${id}-row`}
      className={cn(
        "bg-background flex items-center rounded-md",
        dense ? "gap-1" : "gap-2",
        drop.isOver && !drag.isDragging && "ring-brand ring-2",
        drag.isDragging && "shadow-md",
      )}
    >
      <button
        type="button"
        className={cn(
          "text-muted-foreground hover:text-foreground cursor-grab touch-none rounded focus-visible:outline-2",
          dense ? "py-1" : "p-1",
        )}
        aria-label={`Drag score ${n} of ${label}`}
        onKeyDown={(e) => {
          // Alt + arrow moves the row without the drag keyboard mode.
          if (e.altKey && e.key === "ArrowUp") {
            e.preventDefault();
            onMove(index - 1);
          } else if (e.altKey && e.key === "ArrowDown" && !last) {
            e.preventDefault();
            onMove(index + 1);
          }
        }}
        {...drag.attributes}
        {...drag.listeners}
      >
        <GripVerticalIcon className="size-4" />
      </button>
      <span
        className={cn(
          "text-muted-foreground shrink-0 text-right text-xs tabular-nums",
          dense ? "w-3.5" : "w-5",
        )}
      >
        {n}
      </span>
      <Input
        reads="size"
        id={`${id}-${index}`}
        value={value}
        inputMode="decimal"
        className={dense ? "h-7 max-w-24 px-2" : "h-8 max-w-32"}
        aria-label={`${label}, score ${n} (in)`}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <span
        className={cn("text-muted-foreground text-xs tabular-nums", dense && "whitespace-nowrap")}
      >
        {at > 0 ? `to ${formatSixteenths(at)}` : ""}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={cn("ml-auto", dense ? "size-6" : "size-8")}
        aria-label={`Delete score ${n} of ${label}`}
        disabled={disabled}
        onClick={onRemove}
      >
        <Trash2Icon />
      </Button>
    </li>
  );
}

/** Whether a calculated value is the calculation's or typed over, with Recalculate. */
export function CalcState({
  what,
  manual,
  available,
  onRecalculate,
  note,
  manualNote,
  resetLabel,
}: {
  /** "Blank", "Scores", "Ordered sheet": names the Recalculate button. */
  readonly what: string;
  readonly manual: boolean;
  /** The calculation can work this out (a calculated style with its sizes). */
  readonly available: boolean;
  readonly onRecalculate: () => void;
  readonly note?: string | undefined;
  /** Says what a manual value is, in place of "Typed over: ...". */
  readonly manualNote?: string | undefined;
  /** The button's words in place of Recalculate (its name too), e.g. "Reset to calculated". */
  readonly resetLabel?: string | undefined;
}) {
  if (!available) {
    return (
      <p className="text-muted-foreground text-xs" data-testid={`calc-${what}`}>
        {note ?? "Keyed: the style does not work this out."}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`calc-${what}`}>
      {manual ? (
        <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
          Manual
        </Badge>
      ) : (
        <Badge variant="secondary">
          <CalculatorIcon />
          Calculated
        </Badge>
      )}
      <span className="text-muted-foreground text-xs">
        {manual
          ? (manualNote ?? "Typed over: a change to the box leaves it as it is.")
          : "Follows the style, sizes and glue flap."}
      </span>
      {manual && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7"
          onClick={onRecalculate}
          aria-label={resetLabel ?? `Recalculate ${what.toLowerCase()}`}
        >
          <RotateCcwIcon />
          {resetLabel ?? "Recalculate"}
        </Button>
      )}
    </div>
  );
}

/**
 * The blank's width and length are locked so nobody changes them by accident (Trello card
 * 52): Change sheet size unlocks them, and Lock locks them again. The fields themselves are the
 * caller's, read-only while locked.
 */
export function SheetSizeLock({
  locked,
  onUnlock,
  onLock,
}: {
  readonly locked: boolean;
  readonly onUnlock: () => void;
  readonly onLock: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="sheet-size-lock">
      {locked ? (
        <LockIcon className="text-muted-foreground size-4" aria-hidden />
      ) : (
        <LockOpenIcon className="size-4 text-amber-700 dark:text-amber-400" aria-hidden />
      )}
      <span className="text-muted-foreground min-w-44 flex-1 text-xs">
        {locked
          ? "Sheet size locked: the blank width and length change only on purpose."
          : "Unlocked: type the blank width and length. The scores are checked against them."}
      </span>
      {locked ? (
        <Button type="button" variant="outline" size="sm" className="h-7" onClick={onUnlock}>
          <LockOpenIcon />
          Change sheet size
        </Button>
      ) : (
        <Button type="button" variant="ghost" size="sm" className="h-7" onClick={onLock}>
          <LockIcon />
          Lock sheet size
        </Button>
      )}
    </div>
  );
}

/** "Manual sheet size, calculated 22.5625 × 44.25". */
export const manualSheetSizeNote = (width16ths: number, length16ths: number) =>
  `Manual sheet size, calculated ${sixteenthsText(width16ths)} × ${sixteenthsText(length16ths)}`;

/**
 * With the blank's size changed by hand: each way whose scores no longer add up to it, "Mill
 * scores total 22.5625″, blank width is now 23″". Nothing when they add up, or a way has none.
 */
export function ScoresOffBlank({
  mill,
  cross,
  width16ths,
  length16ths,
}: {
  readonly mill: ReadonlyArray<string>;
  readonly cross: ReadonlyArray<string>;
  readonly width16ths: number;
  readonly length16ths: number;
}) {
  const ways = [
    ["Mill scores", partsOf(mill), width16ths, "width"],
    ["Cross scores", partsOf(cross), length16ths, "length"],
  ] as const;
  const off = ways
    .filter(([, parts, size]) => parts.length > 0 && size > 0 && sum(parts) !== size)
    .map(
      ([what, parts, size, way]) =>
        `${what} total ${formatSixteenths(sum(parts))}, blank ${way} is now ${formatSixteenths(size)}`,
    );
  if (off.length === 0) return null;
  return (
    <p
      role="status"
      data-testid="scores-off-blank"
      className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
    >
      {off.join(". ")}. Edit the scores to suit, or reset the sheet size.
    </p>
  );
}

/**
 * The blank drawn to scale: its length across, its width down, the cross scores as lines down
 * it and the mill scores as lines along it.
 */
export function BlankDrawing({
  width16ths,
  length16ths,
  mill,
  cross,
  dense = false,
}: {
  readonly width16ths: number;
  readonly length16ths: number;
  readonly mill: ReadonlyArray<number>;
  readonly cross: ReadonlyArray<number>;
  /** No taller than a few fields, and without its caption. */
  readonly dense?: boolean;
}) {
  if (!(width16ths > 0 && length16ths > 0)) return null;
  const W = 600;
  const pad = 28;
  const scale = (W - 2 * pad) / length16ths;
  const h = Math.max(40, width16ths * scale);
  const H = h + 2 * pad;
  const lines = (parts: ReadonlyArray<number>, total: number) => {
    const out: Array<number> = [];
    let at = 0;
    for (const p of parts.slice(0, -1)) {
      at += p;
      if (at > 0 && at < total) out.push(at);
    }
    return out;
  };
  const crossAt = lines(cross, length16ths);
  const millAt = lines(mill, width16ths);
  const crossEdges = [0, ...crossAt, length16ths];
  return (
    <figure className="grid gap-1">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={cn("text-foreground w-full", dense && "max-h-52")}
        role="img"
        aria-label={`Blank ${formatSixteenths(width16ths)} by ${formatSixteenths(length16ths)}, ${cross.length} cross and ${mill.length} mill scores`}
        data-testid="blank-drawing"
      >
        <rect
          x={pad}
          y={pad}
          width={length16ths * scale}
          height={h}
          className="fill-muted stroke-current"
          strokeWidth={1.5}
        />
        {crossAt.map((x) => (
          <line
            key={`c${x}`}
            x1={pad + x * scale}
            x2={pad + x * scale}
            y1={pad}
            y2={pad + h}
            className="stroke-current"
            strokeDasharray="5 4"
            strokeWidth={1}
          />
        ))}
        {millAt.map((y) => (
          <line
            key={`m${y}`}
            x1={pad}
            x2={pad + length16ths * scale}
            y1={pad + y * scale}
            y2={pad + y * scale}
            className="stroke-current"
            strokeDasharray="5 4"
            strokeWidth={1}
          />
        ))}
        {crossEdges.slice(1).map((end, i) => {
          const start = crossEdges[i] ?? 0;
          const span = (end - start) * scale;
          if (span < 26) return null;
          return (
            <text
              key={`t${start}`}
              x={pad + ((start + end) / 2) * scale}
              y={pad - 8}
              textAnchor="middle"
              className="fill-muted-foreground text-[11px]"
            >
              {sixteenthsText(end - start)}
            </text>
          );
        })}
        <text
          x={pad + (length16ths * scale) / 2}
          y={H - 8}
          textAnchor="middle"
          className="fill-current text-[12px] font-medium"
        >
          {formatSixteenths(length16ths)} blank length
        </text>
        <text
          x={12}
          y={pad + h / 2}
          textAnchor="middle"
          transform={`rotate(-90 12 ${pad + h / 2})`}
          className="fill-current text-[12px] font-medium"
        >
          {formatSixteenths(width16ths)}
        </text>
      </svg>
      {!dense && (
        <figcaption className="text-muted-foreground text-xs">
          The blank to scale: dashed lines are the scores (cross scores down, mill scores along).
        </figcaption>
      )}
    </figure>
  );
}

/** Scores as rows that add up to `total`, for laying the drawing out while typing. */
export const partsOf = (rows: ReadonlyArray<string>) => parseScoreRows(rows) ?? [];

export const scoresTotal = sum;
