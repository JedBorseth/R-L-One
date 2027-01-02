import { Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { MachineSwitches } from "@/components/setup/machine-switches";
import { useAccess } from "@/lib/access";
import {
  setSheetRequestsOnAtom,
  sheetRequestKeys,
  sheetRequestMachinesAtom,
} from "@/rpc/sheet-requests";

/**
 * Off everywhere until a manager turns a line on, so it can start on one machine (docs/sheet-
 * requests.md).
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
        {(rows) => (
          <MachineSwitches
            rows={rows}
            canEdit={canCall("setSheetRequestsOn")}
            atom={setSheetRequestsOnAtom}
            refetch={sheetRequestKeys}
            label="Machines that take sheet requests"
            idPrefix="sheet-requests"
          />
        )}
      </QueryView>
    </Section>
  );
}
