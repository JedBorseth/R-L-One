import { useAtomValue } from "@effect/atom-react";
import type { Tooling, ToolingKind } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import { SpecLink } from "@/components/links";
import { formatInteger } from "@/lib/format";
import { toolingGapsAtom } from "@/rpc/tooling";

const count = (n: number, one: string, many: string) =>
  `${formatInteger(n)} ${n === 1 ? one : many}`;

/**
 * What the register is short of, above its list: numbers that items name and it doesn't have,
 * and, when `rows` is the whole register, tools no item names or with no size. A job for such an
 * item can't say where its die or plates are kept.
 */
export function ToolingGaps({
  kind,
  rows,
}: {
  readonly kind: ToolingKind;
  /** The whole register, or null while the list is narrowed. */
  readonly rows: ReadonlyArray<Tooling> | null;
}) {
  const result = useAtomValue(toolingGapsAtom(kind));
  const gaps = AsyncResult.isSuccess(result) ? result.value : [];
  const [one, many] = kind === "die" ? ["die", "dies"] : ["plate set", "plate sets"];
  const items = new Set(gaps.flatMap((g) => g.specNos)).size;
  const unnamed = rows?.filter((t) => t.specNos.length === 0).length ?? 0;
  const sizeless = rows?.filter((t) => t.length16ths === 0 || t.width16ths === 0).length ?? 0;
  const total = rows?.length ?? 0;
  if (gaps.length === 0 && unnamed === 0 && sizeless === 0) return null;
  return (
    <div
      role="note"
      aria-label="Missing from the list"
      className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <div className="grid min-w-0 gap-1">
        {gaps.length > 0 && (
          <details>
            <summary className="cursor-pointer">
              {count(items, "item names", "items name")} {count(gaps.length, one, many)} not on this
              list.
            </summary>
            <ul className="mt-1 grid max-h-64 gap-0.5 overflow-y-auto">
              {gaps.map((g) => (
                <li key={g.number}>
                  <span className="font-medium">{g.number}</span>:{" "}
                  {g.specNos.map((no, i) => (
                    <span key={no}>
                      {i > 0 && ", "}
                      <SpecLink specNo={no} />
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </details>
        )}
        {(unnamed > 0 || sizeless > 0) && (
          <p>
            {[
              unnamed > 0 &&
                `${formatInteger(unnamed)} of ${count(total, `${one} is`, `${many} are`)} named on no item`,
              sizeless > 0 && `${formatInteger(sizeless)} of ${formatInteger(total)} have no size`,
            ]
              .filter(Boolean)
              .join("; ")}
            .
          </p>
        )}
      </div>
    </div>
  );
}
