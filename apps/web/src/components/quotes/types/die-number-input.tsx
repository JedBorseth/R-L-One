import { useAtomValue } from "@effect/atom-react";
import type { Tooling } from "@rl-one/domain";
import { inchesText } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId } from "react";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { toolingListAtom } from "@/rpc/tooling";
import { TextInput } from "../fields.tsx";

const NO_DIES: ReadonlyArray<Tooling> = [];

/** What the die register says of a die: "24 × 36 in · 2 out · Flat bed · worn". */
export const dieText = (die: Tooling): string =>
  [
    die.length16ths > 0 && die.width16ths > 0
      ? `${inchesText(die.length16ths / 16)} × ${inchesText(die.width16ths / 16)} in`
      : null,
    die.numberUp > 0 ? `${die.numberUp} out` : null,
    die.dieTypeName,
    die.condition === "good" ? null : die.condition,
    die.description || null,
  ]
    .filter(Boolean)
    .join(" · ");

/**
 * A quote's die number: the dies on file are offered as it is typed, with their size and number
 * out, and under the box is what the register says of the one named. A die not made yet may
 * still have a number, so any text is taken.
 */
export function DieNumberInput({
  label,
  "aria-label": ariaLabel,
  value,
  onChange,
  className,
}: {
  readonly label?: string;
  readonly "aria-label"?: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly className?: string;
}) {
  const id = useId();
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("listTooling"), () => toolingListAtom({ kind: "die" })),
  );
  const dies = AsyncResult.isSuccess(result) ? (result.value ?? NO_DIES) : NO_DIES;
  const typed = value.trim().toUpperCase();
  const die = typed === "" ? undefined : dies.find((d) => d.number.toUpperCase() === typed);
  const hint = die
    ? `On file: ${dieText(die) || "no size recorded"}`
    : typed !== "" && dies.length > 0 && !dies.some((d) => d.number.toUpperCase().includes(typed))
      ? "No die on file has this number"
      : undefined;
  return (
    <>
      <TextInput
        label={label}
        aria-label={ariaLabel}
        className={className}
        value={value}
        placeholder={label === undefined ? "Die number" : "New or existing, if it has one"}
        list={id}
        hint={label === undefined ? undefined : hint}
        onChange={onChange}
      />
      {label === undefined && hint !== undefined && (
        <span className="text-muted-foreground text-xs">{hint}</span>
      )}
      <datalist id={id}>
        {dies.map((d) => (
          <option key={d.id} value={d.number} label={`${d.number} · ${dieText(d)}`} />
        ))}
      </datalist>
    </>
  );
}
