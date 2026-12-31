import { isFreeTooling, TOOLING_STATUSES, type ToolingStatus } from "@rl-one/domain/quoting";
import { cn } from "@/lib/utils";

/** What a plate, die or tooling charge says beside its amount. */
export interface ToolingState {
  readonly toConfirm?: true;
  readonly status?: ToolingStatus;
}

/** The charge has no amount to type: it is not known yet, or there is nothing to charge. */
export const hasNoAmount = (value: ToolingState): boolean =>
  value.toConfirm === true || isFreeTooling(value.status);

/** `value` with what is said of it changed; what is not said is left out, so it saves as it was. */
export const withToolingState = <T extends ToolingState>(value: T, state: ToolingState): T => {
  const { toConfirm: _, status: __, ...rest } = value;
  return {
    ...rest,
    ...(state.toConfirm && !isFreeTooling(state.status) ? { toConfirm: true as const } : {}),
    ...(state.status ? { status: state.status } : {}),
  } as T;
};

/**
 * Beside a plate, die or tooling charge: whose it is or how sure the amount is, and a tick for a
 * cost that isn't known yet (the quote prints "to be confirmed" in place of an amount, and
 * converting asks for it). Tooling on file or the customer's own is never charged.
 */
export function ToolingStateFields({
  what,
  value,
  onChange,
  className,
}: {
  /** What the charge is for, for the controls' names: "Plates". */
  readonly what: string;
  readonly value: ToolingState;
  readonly onChange: (state: ToolingState) => void;
  readonly className?: string | undefined;
}) {
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1", className)}>
      <select
        aria-label={`${what} status`}
        title="Prints beside the charge on the customer's copy. On file, already paid and customer supplied are never charged."
        value={value.status ?? ""}
        onChange={(e) => {
          const status = TOOLING_STATUSES.find((s) => s.value === e.target.value)?.value;
          onChange({ ...value, status } as ToolingState);
        }}
        className="border-input bg-background focus-visible:ring-ring/50 h-9 max-w-full min-w-0 rounded-md border px-1.5 text-xs shadow-xs outline-none focus-visible:ring-[3px] disabled:opacity-50"
      >
        <option value="">New</option>
        {TOOLING_STATUSES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      {!isFreeTooling(value.status) && (
        <label
          title="The quote prints “to be confirmed” in place of an amount. Nothing is billed until you enter it."
          className="text-muted-foreground inline-flex items-center gap-1.5 text-xs whitespace-nowrap"
        >
          <input
            type="checkbox"
            aria-label={`${what} to be confirmed`}
            className="accent-foreground size-3.5"
            checked={value.toConfirm === true}
            onChange={(e) =>
              onChange({ ...value, toConfirm: e.target.checked || undefined } as ToolingState)
            }
          />
          To be confirmed
        </label>
      )}
    </div>
  );
}
