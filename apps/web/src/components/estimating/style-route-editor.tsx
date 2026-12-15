import { useAtomSet } from "@effect/atom-react";
import type { StyleDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { toast } from "sonner";
import { describeExit } from "@/lib/errors";
import { estimatingKey, setStyleRouteAtom } from "@/rpc/estimating";
import { RouteOpsEditor } from "./route-ops-editor";

/**
 * Edits a style's standard route in place: the machines new specs of the style go through,
 * in sequence order. Setup, speed and crew left blank take the machine's standard.
 */
export function StyleRouteEditor({
  style,
  onDone,
}: {
  readonly style: StyleDetail;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setStyleRouteAtom, { mode: "promiseExit" });
  return (
    <RouteOpsEditor
      route={style.route}
      onDone={onDone}
      emptyText="No steps. New specs of this style start with an empty route."
      hint="Steps run in sequence order. Leave setup, speed or operators blank to use the machine's standard. A step a supplier does keeps the machine it would run on in-house; jobs of the style ask for its purchase order."
      onSave={async (route) => {
        const exit = await save({
          payload: { id: style.id, route },
          reactivityKeys: [estimatingKey],
        });
        if (Exit.isFailure(exit)) return describeExit(exit);
        toast.success(`Saved the route of style ${style.styleNo} ${style.fluteCode}`, {
          description:
            exit.value.route.length === 1 ? "1 step" : `${exit.value.route.length} steps`,
        });
        return null;
      }}
    />
  );
}
