import {
  type DieSheet,
  type DieSheetLayout,
  dieOnSheet,
  dieSheetLayout,
  inchesText,
  mostOutOnSheet,
  outText,
  parseInches,
  withSheetSize,
} from "@rl-one/domain/quoting";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { CheckChip } from "../fields.tsx";
import { useOverLayout } from "../over-layout.tsx";
import { withOptional } from "./flags.ts";
import { Shape } from "./parts.tsx";

/**
 * The sizes of a die-cut quote (docs/quoting.md, "Finished size and sheet size"): one piece, how
 * many the die cuts out, the finished size (the die), the trim, and the sheet size they add up to,
 * with the sheet drawn beside them. Every die-cut quote type shows this one table.
 */

type Piece = { readonly w: number; readonly l: number };

/**
 * One size of the table. A size that can't be used (a sheet smaller than its die) stays as typed
 * and says why, and the quote keeps the last one that could.
 */
function SizeCell({
  label,
  value,
  onCommit,
  whole = false,
}: {
  readonly label: string;
  readonly value: number;
  /** Null when taken, else what is wrong with it. */
  readonly onCommit: (value: number) => string | null;
  /** A count, not inches. */
  readonly whole?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Changed elsewhere (another size, a stock sheet): what was refused here no longer stands.
  useEffect(() => {
    if (problem === null) return;
    setProblem(null);
    setDraft(null);
  }, [value]);
  const shown = whole ? String(value) : inchesText(value);
  const read = (text: string) => (whole ? Number(text.trim() || Number.NaN) : parseInches(text));
  return (
    <div className="space-y-1">
      <div className="relative flex items-center">
        <Input
          reads="text"
          aria-label={label}
          aria-invalid={problem !== null || undefined}
          inputMode="decimal"
          autoComplete="off"
          className={cn("h-9 w-full text-right tabular-nums", !whole && "pr-6")}
          value={draft ?? shown}
          onChange={(e) => {
            const text = e.target.value;
            setDraft(text);
            const v = read(text);
            if (!Number.isFinite(v) || v < 0)
              return setProblem(text.trim() ? "Enter a size" : null);
            setProblem(onCommit(v));
          }}
          onBlur={() => {
            if (problem === null) setDraft(null);
          }}
        />
        {!whole && (
          <span className="text-muted-foreground pointer-events-none absolute right-2 text-xs">
            in
          </span>
        )}
      </div>
      {problem && <p className="text-critical-ink text-xs">{problem}</p>}
    </div>
  );
}

const Plain = ({ inches }: { readonly inches: number }) => (
  <span className="block pr-6 text-right text-sm tabular-nums">{inchesText(inches)}</span>
);

/** The two columns: how the layout, a piece and the labels name each. */
const SIDES = [
  { side: "W", of: "w", word: "width", way: "across" },
  { side: "L", of: "l", word: "length", way: "along" },
] as const;
type Side = (typeof SIDES)[number];

function SizeRow({
  name,
  note,
  cell,
  strong,
  swatch,
}: {
  readonly name: ReactNode;
  readonly note?: ReactNode;
  /** What stands under "Width" and "Length". */
  readonly cell: (side: Side) => ReactNode;
  readonly strong?: boolean;
  /** The row's shading in the drawing. */
  readonly swatch?: string;
}) {
  return (
    <tr className={cn("border-border border-t align-top", strong && "bg-muted/60")}>
      <th scope="row" className="py-1.5 pr-3 pl-2 text-left font-normal">
        <span className={cn("flex items-center gap-1.5 text-sm", strong && "font-semibold")}>
          {swatch && <span className={cn("size-3 shrink-0 rounded-sm border", swatch)} />}
          {name}
        </span>
        {note && <span className="text-muted-foreground block text-xs">{note}</span>}
      </th>
      {SIDES.map((side) => (
        <td key={side.side} className="px-1.5 py-1.5">
          {cell(side)}
        </td>
      ))}
    </tr>
  );
}

/** The sheet from above: the trim round the die, and the pieces the die cuts out. */
export function DieSheetDrawing({ lay }: { readonly lay: DieSheetLayout }) {
  const { sheetW, sheetL, finishedW, finishedL, across, along } = lay;
  if (!(sheetW > 0 && sheetL > 0 && finishedW > 0 && finishedL > 0)) return null;
  const fits = finishedW <= sheetW + 1e-6 && finishedL <= sheetL + 1e-6;
  const pad = Math.max(sheetW, sheetL) * 0.02;
  const x = Math.max(0, (sheetW - finishedW) / 2);
  const y = Math.max(0, (sheetL - finishedL) / 2);
  // Pieces share the finished size evenly: a typed size is a nested die, drawn as its share.
  const cell = { w: finishedW / across, l: finishedL / along };
  const piece = lay.typed
    ? cell
    : { w: Math.min(cell.w, lay.pieceW), l: Math.min(cell.l, lay.pieceL) };
  const step = {
    w: across > 1 ? (finishedW - piece.w) / (across - 1) : 0,
    l: along > 1 ? (finishedL - piece.l) / (along - 1) : 0,
  };
  const size = (w: number, l: number) => `${inchesText(w)} × ${inchesText(l)}`;
  return (
    <figure className="flex min-w-0 flex-col items-center gap-1.5">
      <svg
        role="img"
        aria-label={`Sheet size ${size(sheetW, sheetL)}, finished size ${size(finishedW, finishedL)}, ${outText(lay)}`}
        viewBox={`${-pad} ${-pad} ${sheetW + 2 * pad} ${sheetL + 2 * pad}`}
        className="h-44 w-auto max-w-full"
      >
        <Shape
          opacity={0.2}
          width={sheetW}
          height={sheetL}
          className="text-warning-ink"
          strokeWidth={1.5}
          strokeDasharray="4 3"
        />
        {fits && (
          <g className="text-foreground">
            <rect x={x} y={y} width={finishedW} height={finishedL} className="fill-card" />
            {Array.from({ length: across * along }, (_, i) => {
              const at = { w: i % across, l: Math.floor(i / across) };
              return (
                <Shape
                  key={`${at.w}:${at.l}`}
                  opacity={0.15}
                  x={x + at.w * step.w}
                  y={y + at.l * step.l}
                  width={piece.w}
                  height={piece.l}
                />
              );
            })}
          </g>
        )}
      </svg>
      <figcaption className="text-muted-foreground text-center text-xs tabular-nums">
        {fits ? `${outText(lay)} on ${size(sheetW, sheetL)}` : "The die is bigger than the sheet"}
      </figcaption>
    </figure>
  );
}

export function DieSheetFields({
  value,
  onChange,
  piece,
  onPiece,
  gutter = 0,
  stock,
  onStock,
  pieceNote,
  readOnly = false,
}: {
  readonly value: DieSheet;
  readonly onChange: (value: DieSheet) => void;
  /** One piece, inches, the way it is quoted. */
  readonly piece: Piece;
  /** Left out when the piece's size is worked out from others (a mailer). */
  readonly onPiece?: ((patch: Partial<Piece>) => void) | undefined;
  /** Gap between pieces, inches. */
  readonly gutter?: number | undefined;
  /** The stock sheet it is cut from: its size sets the trim. Undefined for a sheet made to size. */
  readonly stock?: { readonly sheetW: number; readonly sheetL: number } | undefined;
  readonly onStock?: ((patch: { sheetW?: number; sheetL?: number }) => void) | undefined;
  readonly pieceNote?: ReactNode;
  readonly readOnly?: boolean | undefined;
}) {
  const over = useOverLayout();
  const asked = dieSheetLayout(value, piece, gutter);
  const lay = stock ? dieOnSheet(asked, stock.sheetW, stock.sheetL) : asked;
  const byLayout = { finishedW: null, finishedL: null };
  const worked = dieSheetLayout({ ...value, ...byLayout }, piece, gutter);
  const put = (next: DieSheet) => {
    onChange(next);
    return null;
  };
  // Another layout is another die: a size typed for the old one goes.
  const putCount = (way: Side["way"]) => (v: number) =>
    Number.isInteger(v) && v >= 1 && v <= 200
      ? put({ ...value, [way]: v, ...byLayout })
      : "1 or more";
  const putFinished = (side: Side["side"]) => (v: number) => {
    if (!(v > 0)) return "Enter a size";
    const same = Math.abs(v - worked[`finished${side}`]) < 1e-6;
    return put({ ...value, [`finished${side}`]: same ? null : v });
  };
  const putSheet = (side: Side["side"]) => (v: number) => {
    const size = { [`sheet${side}`]: v };
    if (stock) {
      if (!(v > 0)) return "Enter a size";
      onStock?.(size);
      return null;
    }
    const next = withSheetSize(value, piece, size, gutter);
    return next ? put(next) : "Smaller than the finished size";
  };
  const most = stock ? mostOutOnSheet(value, piece, stock.sheetW, stock.sheetL, gutter) : null;
  const canFitMore = most !== null && most.across * most.along !== lay.out;
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
      <div className="min-w-72 flex-[1_1_24rem] space-y-2">
        <table className="w-full max-w-xl table-fixed" aria-label="Finished size and sheet size">
          <colgroup>
            <col className="w-[46%]" />
            <col />
            <col />
          </colgroup>
          <thead>
            <tr className="text-muted-foreground text-xs">
              <th scope="col" className="pb-1 pl-2 text-left font-medium">
                Size, inches
              </th>
              <th scope="col" className="px-1.5 pb-1 text-right font-medium">
                Width
              </th>
              <th scope="col" className="px-1.5 pb-1 text-right font-medium">
                Length
              </th>
            </tr>
          </thead>
          <tbody>
            <SizeRow
              name="One piece"
              note={pieceNote}
              cell={({ of, word }) =>
                onPiece ? (
                  <SizeCell
                    label={`Piece ${word}`}
                    value={piece[of]}
                    onCommit={(v) => {
                      onPiece({ [of]: v });
                      return null;
                    }}
                  />
                ) : (
                  <Plain inches={piece[of]} />
                )
              }
            />
            <SizeRow
              name="Number out"
              note={
                over.at("die", lay.out) ?? over.at("board.0", lay.out) ?? `${lay.out} cut at a time`
              }
              cell={({ way }) => (
                <SizeCell
                  whole
                  label={`Number out ${way}`}
                  value={value[way]}
                  onCommit={putCount(way)}
                />
              )}
            />
            <SizeRow
              name="Finished size"
              swatch="border-foreground bg-foreground/15"
              note={
                lay.typed ? (
                  <>
                    the die, typed.{" "}
                    {!readOnly && (
                      <button
                        type="button"
                        className="underline"
                        onClick={() => onChange({ ...value, ...byLayout })}
                      >
                        Use {inchesText(worked.finishedW)} × {inchesText(worked.finishedL)}
                      </button>
                    )}
                  </>
                ) : (
                  `the die${lay.out > 1 ? `, all ${lay.out} pieces` : ""}`
                )
              }
              cell={({ side, word }) => (
                <SizeCell
                  label={`Finished ${word}`}
                  value={lay[`finished${side}`]}
                  onCommit={putFinished(side)}
                />
              )}
            />
            <SizeRow
              name="+ Trim"
              swatch="border-warning-ink/60 bg-warning-ink/20"
              note={stock ? "what the die leaves of the stock sheet" : "both sides together"}
              cell={({ side, word }) =>
                stock ? (
                  <Plain inches={lay[`trim${side}`]} />
                ) : (
                  <SizeCell
                    label={`Trim ${word}`}
                    value={value[`trim${side}`]}
                    onCommit={(v) => put({ ...value, [`trim${side}`]: v })}
                  />
                )
              }
            />
            <SizeRow
              strong
              name="= Sheet size"
              note={stock ? "the stock sheet" : "what you buy, trim included"}
              cell={({ side, word }) => (
                <SizeCell
                  label={`Sheet ${word}`}
                  value={lay[`sheet${side}`]}
                  onCommit={putSheet(side)}
                />
              )}
            />
          </tbody>
        </table>
        <div className="flex flex-wrap items-center gap-2">
          <CheckChip
            checked={value.turned === true}
            onChange={(on) =>
              onChange(withOptional({ ...value, ...byLayout }, "turned", on || undefined))
            }
          >
            Pieces turned on the sheet
          </CheckChip>
          {canFitMore && !readOnly && (
            <Button size="sm" variant="outline" onClick={() => onChange(most)}>
              Cut the most that fit: {most.across * most.along} out
            </Button>
          )}
        </div>
      </div>
      <DieSheetDrawing lay={lay} />
    </div>
  );
}
