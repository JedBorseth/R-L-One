import type { PriceGradeLimits } from "@rl-one/domain";
import { NumCell, WideTable } from "./cells";
import type { DraftBody, DraftGrade } from "./draft";

type LimitKey = keyof PriceGradeLimits;

const LIMITS: ReadonlyArray<{ readonly key: LimitKey; readonly label: string }> = [
  { key: "minDeckle", label: "Min width (in)" },
  { key: "minChop", label: "Min length (in)" },
  { key: "maxDeckle", label: "Max width (in)" },
  { key: "maxChop", label: "Max length (in)" },
  { key: "maxScores", label: "Max scores" },
  { key: "minScoreGap", label: "Min score gap (in)" },
];

/** With one limit set, or removed when blank. */
const withLimit = (g: DraftGrade, key: LimitKey, value: number | null): DraftGrade => {
  const { limits: current, ...rest } = g;
  const limits: { -readonly [K in LimitKey]?: number } = { ...current };
  const v = value == null || value < 0 ? null : key === "maxScores" ? Math.round(value) : value;
  if (v == null) delete limits[key];
  else limits[key] = v;
  return Object.keys(limits).length > 0 ? { ...rest, limits } : rest;
};

/** OrderlineBOX PCKm011. Width is across the corrugator. */
export function GradeLimits({
  body,
  onEditGrade,
}: {
  readonly body: DraftBody;
  readonly onEditGrade: (index: number, fn: (grade: DraftGrade) => DraftGrade) => void;
}) {
  if (!body.grades.length)
    return <p className="text-muted-foreground py-6 text-center text-sm">No grades yet.</p>;
  return (
    <WideTable caption="Sheet limits by grade">
      <thead>
        <tr className="text-muted-foreground text-xs">
          <th className="border-b py-2 text-left font-medium">Grade</th>
          <th className="border-b py-2 text-left font-medium">Wall</th>
          {LIMITS.map((l) => (
            <th key={l.key} className="border-b py-2 text-right font-medium">
              {l.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.grades.map((g, i) => (
          <tr key={g.id} className="[&>td]:border-b [&>td]:border-border/50">
            <td className="py-1">{g.label}</td>
            <td className="py-1">{g.wall === "DW" ? "Double wall" : "Single wall"}</td>
            {LIMITS.map((l) => (
              <td key={l.key} className="py-1 text-right">
                <NumCell
                  label={`${g.label} ${l.label}`}
                  value={g.limits?.[l.key]}
                  onChange={(v) => onEditGrade(i, (cur) => withLimit(cur, l.key, v))}
                />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </WideTable>
  );
}
