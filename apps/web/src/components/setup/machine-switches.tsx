import type { FloorProblemMachine, SheetRequestMachine } from "@rl-one/domain";
import type * as Atom from "effect/reactivity/Atom";
import { describeFailure } from "@/components/production/status";
import { Refusal } from "@/components/refusal";
import { Switch } from "@/components/ui/switch";
import { formatDate } from "@/lib/format";
import { useSave } from "@/lib/use-save";

/** Which machines' tablets have something (`label`): a switch each, saved as it is turned. */
export function MachineSwitches<A, E>({
  rows,
  canEdit,
  atom,
  refetch,
  label,
  idPrefix,
}: {
  readonly rows: ReadonlyArray<FloorProblemMachine | SheetRequestMachine>;
  readonly canEdit: boolean;
  readonly atom: Atom.AtomResultFn<
    {
      readonly payload: { readonly machineCode: string; readonly on: boolean };
      readonly reactivityKeys?: ReadonlyArray<unknown> | undefined;
    },
    A,
    E
  >;
  readonly refetch: ReadonlyArray<unknown>;
  readonly label: string;
  readonly idPrefix: string;
}) {
  const save = useSave(atom, refetch, describeFailure);
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">No machines yet.</p>;
  return (
    <div className="space-y-2">
      <Refusal message={save.error} plain />
      <ul aria-label={label} className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((m) => {
          const id = `${idPrefix}-${m.machineCode}`;
          return (
            <li key={m.machineCode} className="flex items-center gap-3 py-1.5 text-sm">
              <Switch
                id={id}
                checked={m.on}
                disabled={!canEdit || save.busy}
                onCheckedChange={(on) => save.run({ machineCode: m.machineCode, on })}
              />
              <label htmlFor={id} className="min-w-0 flex-1">
                <span className="font-mono">{m.machineCode}</span>{" "}
                <span className="text-muted-foreground">{m.description}</span>
                {m.on && m.turnedOnAt && (
                  <span className="text-muted-foreground block text-xs">
                    On since {formatDate(m.turnedOnAt)}
                    {m.turnedOnByName && <> · {m.turnedOnByName}</>}
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
