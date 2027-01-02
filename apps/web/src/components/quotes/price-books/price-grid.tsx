import type { IsoDate } from "@rl-one/domain";
import { Fragment, memo, useEffect, useRef } from "react";
import { OneLine } from "@/components/one-line";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { FlutesCell, NumCell, RemoveButton, SelectCell, TextCell, WideTable } from "./cells";
import type { DraftBody, DraftGrade, TableProps } from "./draft";

const LINER_OPTIONS = [
  ["kraft", "Kraft"],
  ["white", "White"],
] as const;
/** A price quoted for one board can be for coated white too. */
const QUOTED_LINER_OPTIONS = [...LINER_OPTIONS, ["coated", "Coated"]] as const;

const headClass = "border-b py-2 text-left font-medium";

export function PriceGrid({
  body,
  currency,
  twin,
  onEditGrade,
  onRemoveGrade,
  markedGrade,
}: Omit<TableProps, "edit"> & {
  readonly onEditGrade: RowProps["onEdit"];
  readonly onRemoveGrade: RowProps["onRemove"];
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
  const columns = [
    "Grade code",
    "Flutes",
    ...(linerInGrades ? ["Liner"] : []),
    "List code",
    "Combination",
    ...(quoted ? ["Quoted price", "Good until"] : []),
    ...(noted ? ["Note"] : []),
  ];
  let section = "";
  return (
    <WideTable caption={<>Base prices, {currency} per MSF</>}>
      <thead>
        <tr className="text-muted-foreground text-xs">
          <th className={`bg-card sticky left-0 z-10 ${headClass}`}>Grade</th>
          {tiers.map((t) => (
            <th
              key={t.key}
              title={t.src ?? t.label}
              className="border-b py-2 text-right font-medium whitespace-nowrap"
            >
              {t.label}
            </th>
          ))}
          {columns.map((name) => (
            <th key={name} className={headClass}>
              {name}
            </th>
          ))}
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
                    colSpan={tiers.length + columns.length + 2}
                    className="bg-muted/70 sticky left-0 py-1.5 text-xs font-semibold"
                  >
                    {head}
                  </td>
                </tr>
              )}
              <GradeRow
                {...{ tiers, twin, linerInGrades, quoted, noted }}
                index={i}
                grade={g}
                marked={g.id === markedGrade}
                onEdit={onEditGrade}
                onRemove={onRemoveGrade}
              />
            </Fragment>
          );
        })}
      </tbody>
    </WideTable>
  );
}

interface RowProps {
  readonly index: number;
  readonly grade: DraftGrade;
  readonly tiers: DraftBody["tiers"];
  readonly twin: TableProps["twin"];
  readonly linerInGrades: boolean;
  readonly quoted: boolean;
  readonly noted: boolean;
  readonly marked: boolean;
  readonly onEdit: (index: number, fn: (grade: DraftGrade) => DraftGrade) => void;
  readonly onRemove: (index: number) => void;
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
}: RowProps) {
  const set = (patch: Partial<DraftGrade>) => onEdit(index, (cur) => ({ ...cur, ...patch }));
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
          onChange={(label) => set({ label })}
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
          onChange={(v) => set({ key: v.toUpperCase().replace(/\s/g, "") })}
        />
      </td>
      <td className="py-1">
        <FlutesCell flutes={g.flutes} onCommit={(flutes) => set({ flutes })} />
      </td>
      {linerInGrades && (
        <td className="py-1">
          <SelectCell
            label="Liner"
            value={g.liner}
            options={g.quoted ? QUOTED_LINER_OPTIONS : LINER_OPTIONS}
            onChange={(liner) => set({ liner })}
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
        <>
          <td className="py-1 whitespace-nowrap">
            {g.quoted ? QUOTED_LINER_OPTIONS.find(([liner]) => liner === g.liner)?.[1] : "—"}
          </td>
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
        </>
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
