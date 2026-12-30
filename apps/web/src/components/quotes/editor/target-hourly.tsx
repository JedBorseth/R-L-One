import { type BaseInputs, type CalcResult, MAX_TARGET_HOURLY } from "@rl-one/domain/quoting";
import { NumberInput } from "../fields";
import { withOptional } from "../types/flags";

/**
 * A price from a target $ an hour (docs/quoting.md, "Price an hour"), beside the margin for all
 * breaks: while it is set, every break is what is bought for it plus the hours at the target.
 * Nothing on a quote whose breaks take no hours.
 */
export function TargetHourlyField({
  inputs,
  onChange,
  result,
}: {
  readonly inputs: BaseInputs;
  readonly onChange: (inputs: BaseInputs) => void;
  readonly result: CalcResult;
}) {
  const target = inputs.targetHourly ?? null;
  if (target === null && !result.columns.some((c) => typeof c.values.perHour === "number"))
    return null;
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs"
      title="Prices every quantity to earn this an hour over board and what is bought in, instead of by its margin. Blank prices by margin."
    >
      <span className="text-muted-foreground" aria-hidden>
        Target $ an hour
      </span>
      <NumberInput
        aria-label="Target $ an hour"
        prefix="$"
        allowBlank
        min={0}
        className="w-20"
        placeholder="none"
        value={target}
        onChange={(v) =>
          onChange(
            withOptional(
              inputs,
              "targetHourly",
              v && v > 0 ? Math.min(MAX_TARGET_HOURLY, v) : undefined,
            ),
          )
        }
      />
      {target !== null && <span className="text-muted-foreground">margins follow from it</span>}
    </div>
  );
}
