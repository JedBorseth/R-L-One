import { useAtomSet } from "@effect/atom-react";
import type { SheetRequestMachine } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { Section } from "@/components/page";
import { describeFailure } from "@/components/production/status";
import { QueryView } from "@/components/query-view";
import { Switch } from "@/components/ui/switch";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import {
  setSheetRequestsOnAtom,
  sheetRequestKeys,
  sheetRequestMachinesAtom,
} from "@/rpc/sheet-requests";

/**
 * Which machines' tablets show Request sheets (docs/sheet-requests.md): off everywhere until a
 * manager turns a planning line on, so it can start on one machine. While a line is off its
 * operators see nothing new; the Forklift screen works either way.
 */
export function SheetRequestSettings() {
  const { canCall } = useAccess();
  if (!canCall("sheetRequestMachines")) return null;
  return (
    <Section
      title="Sheet requests"
      description="Turn on a machine to give its tablet the Request sheets button. The forklift driver sees the requests on the Forklift screen."
    >
      <QueryView atom={sheetRequestMachinesAtom}>
        {(rows) => <Lines rows={rows} canEdit={canCall("setSheetRequestsOn")} />}
      </QueryView>
    </Section>
  );
}

function Lines({
  rows,
  canEdit,
}: {
  readonly rows: ReadonlyArray<SheetRequestMachine>;
  readonly canEdit: boolean;
}) {
  const set = useAtomSet(setSheetRequestsOnAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">No machines yet.</p>;
  return (
    <div className="space-y-2">
      {error && (
        <p role="alert" className="text-critical-ink text-sm">
          {error}
        </p>
      )}
      <ul
        aria-label="Machines that take sheet requests"
        className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3"
      >
        {rows.map((m) => {
          const id = `sheet-requests-${m.machineCode}`;
          return (
            <li key={m.machineCode} className="flex items-center gap-3 py-1.5 text-sm">
              <Switch
                id={id}
                checked={m.on}
                disabled={!canEdit || busy !== null}
                onCheckedChange={async (on) => {
                  setBusy(m.machineCode);
                  setError(null);
                  const exit = await set({
                    payload: { machineCode: m.machineCode, on },
                    reactivityKeys: sheetRequestKeys,
                  });
                  setBusy(null);
                  if (!Exit.isSuccess(exit)) setError(describeFailure(exit));
                }}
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
