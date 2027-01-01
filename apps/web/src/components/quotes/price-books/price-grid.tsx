import type { IsoDate } from "@rl-one/domain";
import { XIcon } from "lucide-react";
import { Fragment, memo, useEffect, useRef } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { OneLine } from "@/components/one-line";
import { Input } from "@/components/ui/input";
import type { PriceTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { BlurCell, NumCell, SelectCell, TextCell } from "./cells";
import { type DraftBody, type DraftGrade, parseList } from "./draft";

const LINER_OPTIONS = [
  { value: "kraft", label: "Kraft" },
  { value: "white", label: "White" },
] as const;
/** A price quoted for one board can be for coated white too. */
const QUOTED_LINER_OPTIONS = [...LINER_OPTIONS, { value: "coated", label: "Coated" }] as const;

/** The base grid: one row per grade, one price per tier (blank = price on request). */
export function PriceGrid({
  body,
  currency,
  twin,
  onEditGrade,
  onRemoveGrade,
  markedGrade,
}: {
  readonly body: DraftBody;
  readonly currency: string;
  /** The Canadian box beside each US$ price; null in a Canadian book. */
  readonly twin: PriceTwin | null;
  readonly onEditGrade: (index: number, fn: (grade: DraftGrade) => DraftGrade) => void;
  readonly onRemoveGrade: (index: number) => void;
  /** A grade's id: its row is marked and scrolled to. */
  readonly markedGrade?: string | undefined;
}) {
  const tiers = body.tiers;
  if (!body.grades.length)
    return (
      <p className="text-muted-foreground py-6 text-center text-sm">
        No grades yet. Add one, or paste a grid from Excel.
      </p>
    );
  const linerInGrades =
    body.linerInGrades ?? body.grades.some((g) => !g.quoted && g.liner === "white");
  const quoted = body.grades.some((g) => g.quoted);
  const noted = body.grades.some((g) => g.note);
  const colSpan = tiers.length + 6 + (linerInGrades ? 1 : 0) + (quoted ? 2 : 0) + (noted ? 1 : 0);
  let section = "";
  return (
    <div className="overflow-x-auto">
      <table
        data-many-lines=""
        className={cn("min-w-full border-separate border-spacing-0 text-sm", condensedTable)}
      >
        <caption className="sr-only">Base prices, {currency} per MSF</caption>
        <thead>
          <tr className="text-muted-foreground text-xs">
            <th className="bg-card sticky left-0 z-10 border-b py-2 text-left font-medium">
              Grade
            </th>
            {tiers.map((t) => (
              <th
                key={t.key}
                title={t.src ?? t.label}
                className="border-b py-2 text-right font-medium whitespace-nowrap"
              >
                {t.label}
              </th>
            ))}
            <th className="border-b py-2 text-left font-medium">Grade code</th>
            <th className="border-b py-2 text-left font-medium">Flutes</th>
            {linerInGrades && <th className="border-b py-2 text-left font-medium">Liner</th>}
            <th className="border-b py-2 text-left font-medium">List code</th>
            <th className="border-b py-2 text-left font-medium">Combination</th>
            {quoted && <th className="border-b py-2 text-left font-medium">Quoted price</th>}
            {quoted && <th className="border-b py-2 text-left font-medium">Good until</th>}
            {noted && <th className="border-b py-2 text-left font-medium">Note</th>}
            <th className="border-b py-2" />
          </tr>
        </thead>
        <tbody>
          {body.grades.map((g, i) => {
            const s = g.wall + (linerInGrades ? `|${g.liner}` : "");
            const head =
              s !== section
                ? `${g.wall === "DW" ? "Double wall" : "Single wall"}${linerInGrades ? ` · ${g.liner === "white" ? "white top" : "kraft"}` : ""}`
                : null;
            section = s;
            return (
              <Fragment key={g.id}>
                {head && (
                  <tr>
                    <td
                      colSpan={colSpan}
                      className="bg-muted/70 sticky left-0 py-1.5 text-xs font-semibold"
                    >
                      {head}
                    </td>
                  </tr>
                )}
                <GradeRow
                  index={i}
                  grade={g}
                  tiers={tiers}
                  twin={twin}
                  linerInGrades={linerInGrades}
                  quoted={quoted}
                  noted={noted}
                  marked={g.id === markedGrade}
                  onEdit={onEditGrade}
                  onRemove={onRemoveGrade}
                />
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const GradeRow = memo(function GradeRow({
  index,
  grade: g,
  tiers,
  twin,
  linerInGrades,
  quoted,
  noted,
  marked,
  onEdit,
  onRemove,
}: {
  readonly index: number;
  readonly grade: DraftGrade;
  readonly tiers: DraftBody["tiers"];
  readonly twin: PriceTwin | null;
  readonly linerInGrades: boolean;
  /** Whether any grade's price came from a quote, which gives every row those columns. */
  readonly quoted: boolean;
  /** Whether any grade has a note. */
  readonly noted: boolean;
  readonly marked: boolean;
  readonly onEdit: (index: number, fn: (grade: DraftGrade) => DraftGrade) => void;
  readonly onRemove: (index: number) => void;
}) {
  const row = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (marked) row.current?.scrollIntoView({ block: "center" });
  }, [marked]);
  return (
    <tr
      ref={row}
      aria-current={marked || undefined}
      className={cn(
        "[&>td]:border-b [&>td]:border-border/50",
        marked && "outline-brand outline-2 -outline-offset-2",
      )}
    >
      <td className="bg-card sticky left-0 z-10 py-1">
        <TextCell
          label="Grade name"
          value={g.label}
          title={g.note}
          className="w-32 sm:w-40"
          onChange={(label) => onEdit(index, (cur) => ({ ...cur, label }))}
        />
      </td>
      {tiers.map((t, j) => (
        <td key={t.key} className="py-1 text-right">
          <NumCell
            label={`${g.label} ${t.label}`}
            value={g.prices[j]}
            twin={twin}
            min={0}
            onChange={(v) =>
              onEdit(index, (cur) => {
                const prices = [...cur.prices];
                prices[j] = v;
                return { ...cur, prices };
              })
            }
          />
        </td>
      ))}
      <td className="py-1">
        <TextCell
          label="Grade code"
          value={g.key}
          className="w-24 font-mono text-xs"
          onChange={(v) =>
            onEdit(index, (cur) => ({ ...cur, key: v.toUpperCase().replace(/\s/g, "") }))
          }
        />
      </td>
      <td className="py-1">
        <BlurCell
          label="Flutes"
          placeholder="any"
          className="w-20"
          value={(g.flutes ?? []).join(",")}
          onCommit={(v) => onEdit(index, (cur) => ({ ...cur, flutes: parseList(v, true) }))}
        />
      </td>
      {linerInGrades && (
        <td className="py-1">
          <SelectCell
            label="Liner"
            value={g.liner}
            options={g.quoted ? QUOTED_LINER_OPTIONS : LINER_OPTIONS}
            onChange={(liner) => onEdit(index, (cur) => ({ ...cur, liner }))}
          />
        </td>
      )}
      <td className="text-muted-foreground py-1 text-xs">
        <OneLine className="max-w-28">{g.code}</OneLine>
      </td>
      <td className="text-muted-foreground py-1 text-xs">
        <OneLine className="max-w-44">{g.combo}</OneLine>
      </td>
      {quoted && (
        <td className="py-1 whitespace-nowrap">
          {g.quoted ? QUOTED_LINER_OPTIONS.find((o) => o.value === g.liner)?.label : "—"}
        </td>
      )}
      {quoted && (
        <td className="py-1">
          {g.quoted && (
            <Input
              type="date"
              aria-label={`${g.label} price good until`}
              value={g.goodUntil ?? ""}
              onChange={(e) => {
                const until = e.target.value;
                onEdit(index, ({ goodUntil: _was, ...cur }) =>
                  until === "" ? cur : { ...cur, goodUntil: until as IsoDate },
                );
              }}
              className="bg-background h-8 w-28 px-1.5 text-xs md:text-xs"
            />
          )}
        </td>
      )}
      {noted && (
        <td className="text-muted-foreground py-1 text-xs">
          <OneLine>{g.note}</OneLine>
        </td>
      )}
      <td className="py-1">
        <RemoveButton label={`Remove ${g.label}`} onClick={() => onRemove(index)} />
      </td>
    </tr>
  );
});

export function RemoveButton({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="text-muted-foreground hover:text-critical hover:border-critical flex size-9 items-center justify-center rounded-md border"
    >
      <XIcon className="size-4" />
    </button>
  );
}
