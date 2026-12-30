import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { machinesAtom } from "@/rpc/production";
import { SelectInput } from "../fields.tsx";

/**
 * The machine a rate's work lands on when a quote is won, picked from Setup's active machines.
 * A code saved before that is not one of them stays, and says so: its step is left off the
 * route until it is changed.
 */
export function MachineCodeField({
  label = "RL One machine",
  "aria-label": ariaLabel,
  value,
  onChange,
  hint,
  className,
}: {
  readonly label?: ReactNode;
  readonly "aria-label"?: string | undefined;
  readonly value: string | null | undefined;
  readonly onChange: (code: string | null) => void;
  readonly hint?: ReactNode | undefined;
  readonly className?: string | undefined;
}) {
  const result = useAtomValue(machinesAtom);
  const code = (value ?? "").trim().toUpperCase();
  const machines = AsyncResult.isSuccess(result)
    ? [...result.value].sort((a, b) => a.code.localeCompare(b.code))
    : [];
  const unknown =
    code !== "" && AsyncResult.isSuccess(result) && !machines.some((m) => m.code === code);
  return (
    <SelectInput
      label={label}
      aria-label={ariaLabel}
      value={code}
      options={[
        { value: "", label: "— None —" },
        ...(code !== "" && !machines.some((m) => m.code === code)
          ? [{ value: code, label: code }]
          : []),
        ...machines.map((m) => ({
          value: m.code,
          label: m.description ? `${m.code} · ${m.description}` : m.code,
        })),
      ]}
      onChange={(next) => onChange(next || null)}
      hint={unknown ? `${code} is not an active machine in Setup` : hint}
      className={className}
    />
  );
}
