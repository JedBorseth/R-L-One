import { useAtomValue } from "@effect/atom-react";
import type { Machine } from "@rl-one/domain";
import {
  type MachineFigures,
  type MachineLookup,
  machineLookup,
  withMachineRates,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useMemo } from "react";
import { formatMoney, formatNumber } from "@/lib/format";
import { machinesAtom } from "@/rpc/production";
import { SelectInput } from "../fields.tsx";

/** Setup's machines, by code, with the figures quotes read from them. */
export function useMachineLookup(): MachineLookup {
  const result = useAtomValue(machinesAtom);
  const machines = AsyncResult.isSuccess(result) ? result.value : NO_MACHINES;
  return useMemo(
    () =>
      machineLookup(
        machines.map((m) => ({
          code: m.code,
          description: m.description,
          operators: m.operators,
          runSpeed: m.runSpeed,
          setupMinutes: m.setupMinutes,
          labourRate: m.labourRate ?? 0,
          variableRate: m.variableRate ?? 0,
          fixedRate: m.fixedRate ?? 0,
        })),
      ),
    [machines],
  );
}
const NO_MACHINES: ReadonlyArray<Machine> = [];

/**
 * A rate table as quotes read it: the rows that name a machine show Setup's figures, which are
 * changed there. `fed` says whether a row's box is one of them.
 */
export function useMachineFedRates<T>(ratesKey: string, table: T) {
  const machineOf = useMachineLookup();
  const shown = useMemo(
    () => withMachineRates(ratesKey, table, machineOf) as T,
    [ratesKey, table, machineOf],
  );
  return { shown, machineOf };
}

/** Whether a row on machine `m` reads its rate, set-up or speed from Setup. */
export const fedBy = (m: MachineFigures | null, what: "rate" | "setup" | "speed"): boolean =>
  m !== null && (what === "rate" || (what === "setup" ? m.setupMin !== null : m.runPerHr !== null));

/** "From BHS on Setup › Machines", for the boxes a machine fills. */
export const fedHint = (m: MachineFigures | null) => (m === null ? undefined : `From ${m.code}`);

/** What a rate row takes from the machine it names. */
const figuresText = (m: MachineFigures) =>
  [
    `${formatMoney(m.hourly)}/hr`,
    m.setupMin === null ? null : `${formatNumber(m.setupMin)} min set-up`,
    m.runPerHr === null ? null : `${formatNumber(m.runPerHr)}/hr`,
  ]
    .filter((t) => t !== null)
    .join(", ");

/**
 * The machine a rate's work lands on when a quote is won, picked from Setup's active machines,
 * whose rates the row then takes (`rates`). A code saved before that is not one of them stays,
 * and says so: its step is left off the route until it is changed.
 */
export function MachineCodeField({
  label = "RL One machine",
  "aria-label": ariaLabel,
  value,
  onChange,
  hint,
  className,
  rates = true,
}: {
  readonly label?: ReactNode;
  readonly "aria-label"?: string | undefined;
  readonly value: string | null | undefined;
  readonly onChange: (code: string | null) => void;
  readonly hint?: ReactNode | undefined;
  readonly className?: string | undefined;
  /** False where the row takes nothing from the machine: it is only for the route. */
  readonly rates?: boolean;
}) {
  const figures = useMachineLookup()(value);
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
      hint={
        unknown
          ? `${code} is not an active machine in Setup`
          : !rates || code === "" || !AsyncResult.isSuccess(result)
            ? hint
            : figures === null
              ? "No hourly rate on Setup › Machines, so the figures here are used"
              : `Setup › Machines: ${figuresText(figures)}`
      }
      className={className}
    />
  );
}
