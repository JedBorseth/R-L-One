import type { IsoDate } from "@rl-one/domain";
import { XIcon } from "lucide-react";
import { Fragment, memo } from "react";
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
  onEditGrade,
  onRemoveGrade,
}: {
  readonly body: DraftBody;
  readonly currency: string;
  readonly onEditGrade: (index: number, fn: (grade: DraftGrade) => DraftGrade) => void;
  readonly onRemoveGrade: (index: number) => void;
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
  const colSpan = tiers.length + (linerInGrades ? 6 : 5);
  let section = "";
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="min-w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">Base prices, {currency} per MSF</caption>
        <thead>
          <tr className="text-muted-foreground text-xs">
            <th className="bg-card sticky left-0 z-10 border-b px-2 py-2 pl-5 text-left font-medium">
              Grade
            </th>
            {tiers.map((t) => (
              <th
                key={t.key}
                title={t.src ?? t.label}
                className="border-b px-1 py-2 text-right font-medium whitespace-nowrap"
              >
                {t.label}
              </th>
            ))}
            <th className="border-b px-1 py-2 text-left font-medium">Grade code</th>
            <th className="border-b px-1 py-2 text-left font-medium">Flutes</th>
            {linerInGrades && <th className="border-b px-1 py-2 text-left font-medium">Liner</th>}
            <th className="border-b px-1 py-2 text-left font-medium">Code · combo</th>
            <th className="border-b px-1 py-2 pr-5" />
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
                      className="bg-muted/70 sticky left-0 px-5 py-1.5 text-xs font-semibold"
                    >
                      {head}
                    </td>
                  </tr>
                )}
                <GradeRow
                  index={i}
                  grade={g}
                  tiers={tiers}
                  linerInGrades={linerInGrades}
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
  linerInGrades,
  onEdit,
  onRemove,
}: {
  readonly index: number;
  readonly grade: DraftGrade;
  readonly tiers: DraftBody["tiers"];
  readonly linerInGrades: boolean;
  readonly onEdit: (index: number, fn: (grade: DraftGrade) => DraftGrade) => void;
  readonly onRemove: (index: number) => void;
}) {
  return (
    <tr className="[&>td]:border-b [&>td]:border-border/50">
      <td className="bg-card sticky left-0 z-10 px-2 py-1 pl-5">
        <TextCell
          label="Grade name"
          value={g.label}
          title={g.note}
          className="w-32 sm:w-40"
          onChange={(label) => onEdit(index, (cur) => ({ ...cur, label }))}
        />
        {g.note && (
          <div className="text-muted-foreground max-w-40 truncate text-[11px]" title={g.note}>
            {g.note}
          </div>
        )}
        {g.quoted && (
          <label className="text-muted-foreground mt-1 flex flex-wrap items-center gap-1 text-[11px]">
            {g.liner === "kraft" ? "Quoted price" : `Quoted price, ${g.liner}`}, good until
            <input
              type="date"
              aria-label={`${g.label} price good until`}
              value={g.goodUntil ?? ""}
              onChange={(e) => {
                const until = e.target.value;
                onEdit(index, ({ goodUntil: _was, ...cur }) =>
                  until === "" ? cur : { ...cur, goodUntil: until as IsoDate },
                );
              }}
              className="border-input bg-background h-7 rounded-md border px-1 text-[11px]"
            />
          </label>
        )}
      </td>
      {tiers.map((t, j) => (
        <td key={t.key} className="px-1 py-1 text-right">
          <NumCell
            label={`${g.label} ${t.label}`}
            value={g.prices[j]}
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
      <td className="px-1 py-1">
        <TextCell
          label="Grade code"
          value={g.key}
          className="w-24 font-mono text-xs"
          onChange={(v) =>
            onEdit(index, (cur) => ({ ...cur, key: v.toUpperCase().replace(/\s/g, "") }))
          }
        />
      </td>
      <td className="px-1 py-1">
        <BlurCell
          label="Flutes"
          placeholder="any"
          className="w-20"
          value={(g.flutes ?? []).join(",")}
          onCommit={(v) => onEdit(index, (cur) => ({ ...cur, flutes: parseList(v, true) }))}
        />
      </td>
      {linerInGrades && (
        <td className="px-1 py-1">
          <SelectCell
            label="Liner"
            value={g.liner}
            options={g.quoted ? QUOTED_LINER_OPTIONS : LINER_OPTIONS}
            onChange={(liner) => onEdit(index, (cur) => ({ ...cur, liner }))}
          />
        </td>
      )}
      <td
        className="text-muted-foreground max-w-44 truncate px-1 py-1 text-xs"
        title={[g.code, g.combo].filter(Boolean).join(" · ")}
      >
        {[g.code, g.combo].filter(Boolean).join(" · ") || "—"}
      </td>
      <td className="px-1 py-1 pr-5">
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
