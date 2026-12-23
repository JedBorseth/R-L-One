import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { machinesAtom } from "@/rpc/production";

/**
 * A job's current machine is the machine of its first step not done (`nextMachineCode`): the
 * first step's before it starts, "outwork" while a supplier has it, none once every step is done.
 */

/** A current machine in words for a list or the CSV: "Outwork" for a supplier's step. */
export const currentMachineText = (code: string | null) =>
  code === null ? "" : code === "outwork" ? "Outwork" : code;

/** The machines a job can be on now, active ones in board order, then Outwork. */
export function useCurrentMachineOptions(
  value: string | undefined,
): ReadonlyArray<readonly [string, string]> {
  const result = useAtomValue(machinesAtom);
  const machines = AsyncResult.isSuccess(result) ? result.value : [];
  const options: Array<readonly [string, string]> = [
    ...machines.map((m) => [m.code, `${m.code} ${m.description}`] as const),
    ["outwork", "Outwork"],
  ];
  // Keep a machine in the URL selectable while the list loads, or once it is retired.
  if (value && !options.some(([code]) => code === value)) options.unshift([value, value]);
  return options;
}

/** The Production list's compact filter on the current machine. */
export function CurrentMachineSelect({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  const options = useCurrentMachineOptions(value);
  return (
    <Select
      value={value ?? "__all"}
      onValueChange={(next) => onChange(next === "__all" ? undefined : next)}
    >
      <SelectTrigger size="sm" className="h-8 w-48" aria-label="Current machine">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__all">Any current machine</SelectItem>
        {options.map(([code, label]) => (
          <SelectItem key={code} value={code}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
