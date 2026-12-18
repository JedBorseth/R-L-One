import {
  type BoardCombination,
  type BoardCombinationWall,
  type BoardPaper,
  type BoardPly,
  boardCombinationWallLabels,
  boardCombinationWalls,
  boardPaperLabels,
  boardPapers,
  combinationText,
  emptyBoardCombination,
  isMedium,
  plyLabel,
  withWall,
} from "@rl-one/domain";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/**
 * A board's linerboard combination (BoardCombination.ts): one row per ply, outside liner first,
 * with its weight, paper and (mediums) flute, and a free-text line. Used on Setup › Board
 * grades, an item's Board section and a quote's "Add a board that isn't listed".
 */

const selectClass =
  "border-input bg-background focus-visible:ring-ring/50 h-8 w-full rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]";

/** Edits a combination. Blank rows and an empty note are saved as no combination. */
export function BoardCombinationEditor({
  value,
  onChange,
  label = "Linerboard combination",
}: {
  readonly value: BoardCombination | null;
  readonly onChange: (next: BoardCombination) => void;
  readonly label?: string;
}) {
  const c = value ?? emptyBoardCombination();
  const id = useId();
  const setPly = (index: number, patch: Partial<BoardPly>) =>
    onChange({
      ...c,
      plies: c.plies.map((p, i) => (i === index ? { ...p, ...patch } : p)),
    });
  return (
    <fieldset className="grid gap-2" aria-label={label}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <select
          aria-label="Combination plies"
          className={cn(selectClass, "w-auto")}
          value={c.wall}
          onChange={(e) => onChange(withWall(c, e.target.value as BoardCombinationWall))}
        >
          {boardCombinationWalls.map((w) => (
            <option key={w} value={w}>
              {boardCombinationWallLabels[w]}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-[minmax(6.5rem,auto)_5.5rem_1fr_4.5rem] items-center gap-x-2 gap-y-1.5 text-sm">
        <span className="text-muted-foreground text-xs">Ply</span>
        <span className="text-muted-foreground text-xs">Weight (lb)</span>
        <span className="text-muted-foreground text-xs">Paper</span>
        <span className="text-muted-foreground text-xs">Flute</span>
        {c.plies.map((ply, i) => {
          const name = plyLabel(c.wall, i);
          return (
            <PlyRow
              // The row is its position in the board: liners and mediums don't move.
              key={i}
              name={name}
              ply={ply}
              medium={isMedium(i)}
              onChange={(patch) => setPly(i, patch)}
            />
          );
        })}
      </div>
      <label className="grid gap-1 text-sm" htmlFor={`${id}-note`}>
        <span className="text-muted-foreground text-xs">
          Anything else the mill needs, or the whole make-up as free text
        </span>
        <Textarea
          id={`${id}-note`}
          aria-label="Combination notes"
          rows={2}
          maxLength={500}
          value={c.note}
          onChange={(e) => onChange({ ...c, note: e.target.value })}
        />
      </label>
    </fieldset>
  );
}

function PlyRow({
  name,
  ply,
  medium,
  onChange,
}: {
  readonly name: string;
  readonly ply: BoardPly;
  readonly medium: boolean;
  readonly onChange: (patch: Partial<BoardPly>) => void;
}) {
  return (
    <>
      <span>{name}</span>
      <Input
        aria-label={`${name} weight`}
        type="number"
        inputMode="decimal"
        min={1}
        max={999}
        step="any"
        className="h-8"
        value={ply.weightLbs ?? ""}
        onChange={(e) => {
          const n = e.target.value === "" ? null : Number(e.target.value);
          onChange({ weightLbs: n !== null && Number.isFinite(n) && n > 0 ? n : null });
        }}
      />
      <select
        aria-label={`${name} paper`}
        className={selectClass}
        value={ply.paper ?? ""}
        onChange={(e) =>
          onChange({ paper: e.target.value === "" ? null : (e.target.value as BoardPaper) })
        }
      >
        <option value="">—</option>
        {boardPapers.map((p) => (
          <option key={p} value={p}>
            {boardPaperLabels[p]}
          </option>
        ))}
      </select>
      {medium ? (
        <Input
          aria-label={`${name} flute`}
          className="h-8 uppercase"
          maxLength={4}
          value={ply.flute ?? ""}
          onChange={(e) => onChange({ flute: e.target.value === "" ? null : e.target.value })}
        />
      ) : (
        <span />
      )}
    </>
  );
}

/** A combination to read: the plies in a small table, then the note. */
export function BoardCombinationView({
  combination,
  className,
}: {
  readonly combination: BoardCombination;
  readonly className?: string;
}) {
  const filled = combination.plies.some(
    (p) => p.weightLbs !== null || p.paper !== null || Boolean(p.flute),
  );
  return (
    <div className={cn("grid gap-1 text-sm", className)} data-testid="board-combination">
      {filled && (
        <table className="w-auto text-left">
          <tbody>
            {combination.plies.map((p, i) => (
              <tr key={i}>
                <th scope="row" className="text-muted-foreground pr-3 font-normal">
                  {plyLabel(combination.wall, i)}
                </th>
                <td className="pr-3 tabular">{p.weightLbs !== null ? `${p.weightLbs} lb` : "—"}</td>
                <td className="pr-3">{p.paper ? boardPaperLabels[p.paper] : ""}</td>
                <td>{isMedium(i) && p.flute ? `${p.flute} flute` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {combination.note.trim() && <p className="whitespace-pre-line">{combination.note}</p>}
    </div>
  );
}

/** The combination on one line, for documents and lists. */
export const combinationLine = (c: BoardCombination | null): string =>
  c === null ? "" : combinationText(c);
