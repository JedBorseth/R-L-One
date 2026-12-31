import { useAtomValue } from "@effect/atom-react";
import type { FloorProblemSettings, SheetRequestMachine } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import { useAccess } from "@/lib/access";
import { floorProblemSettingsAtom } from "@/rpc/floor-problems";
import { sheetRequestMachinesAtom } from "@/rpc/sheet-requests";

/**
 * What the floor cannot tell anyone as Setup › Machines stands now, a line each; empty when
 * sheet requests and problem reports are both on somewhere and someone is set to be alerted.
 */
export const floorAlertGaps = (
  requests: ReadonlyArray<Pick<SheetRequestMachine, "on">>,
  problems: {
    readonly machines: ReadonlyArray<Pick<FloorProblemSettings["machines"][number], "on">>;
    readonly recipients: ReadonlyArray<
      Pick<FloorProblemSettings["recipients"][number], "people" | "roles">
    >;
  },
): ReadonlyArray<string> => {
  const off = (rows: ReadonlyArray<{ readonly on: boolean }>) => rows.every((row) => !row.on);
  const nobody = problems.recipients.every((r) => r.people.length === 0 && r.roles.length === 0);
  return [
    ...(off(requests)
      ? ["Sheet requests are off on every tablet: operators can't ask the forklift for sheets."]
      : []),
    ...(off(problems.machines)
      ? ["Problem reports are off on every tablet: operators can't report a problem."]
      : []),
    ...(nobody
      ? [
          "No one is set to be alerted when a problem is reported. Until someone is, a problem alerts everyone with the Admin, Manager or Production role.",
        ]
      : []),
  ];
};

/** At the top of Staff alerts: the tablets' own alerts that are off, and where to turn them on. */
export function FloorAlertsNotice() {
  const { canCall } = useAccess();
  return canCall("floorProblemSettings") && canCall("sheetRequestMachines") ? <Notice /> : null;
}

function Notice() {
  const requests = useAtomValue(sheetRequestMachinesAtom);
  const problems = useAtomValue(floorProblemSettingsAtom);
  if (!AsyncResult.isSuccess(requests) || !AsyncResult.isSuccess(problems)) return null;
  const gaps = floorAlertGaps(requests.value, problems.value);
  if (gaps.length === 0) return null;
  return (
    <section
      aria-label="Alerts from the shop floor"
      className="bg-warning-soft text-warning-ink flex gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <div className="space-y-1">
        <h2 className="font-medium">Alerts from the shop floor</h2>
        <ul className="space-y-0.5">
          {gaps.map((gap) => (
            <li key={gap}>{gap}</li>
          ))}
        </ul>
        <p>
          Change these in{" "}
          <Link to="/setup/machines" className="font-medium underline underline-offset-4">
            Setup &gt; Machines
          </Link>
          .
        </p>
      </div>
    </section>
  );
}
