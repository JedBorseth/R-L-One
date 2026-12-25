import { useAtomSet } from "@effect/atom-react";
import type { StyleDetail, StyleRouteOp, StyleRouteOpInput } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { toast } from "sonner";
import { describeExit } from "@/lib/errors";
import { estimatingKey, setStyleRouteAtom } from "@/rpc/estimating";
import { RouteOpsEditor } from "./route-ops-editor";

/** What a style step keeps beyond what the route editor shows: its cost centre and conditions. */
export const styleStepExtras = (op: StyleRouteOp): Partial<StyleRouteOpInput> => ({
  costCentreCode: op.costCentreCode,
  joinCondition: op.joinCondition,
  printColours: op.printColours,
  handHoles: op.handHoles,
  componentNo: op.componentNo,
  stockBoard: op.stockBoard,
  dieCut: op.dieCut,
  caseMaker: op.caseMaker,
});

/** A saved style step as the input that saves it unchanged. */
export const styleStepInput = (op: StyleRouteOp): StyleRouteOpInput => ({
  seq: op.seq,
  machineCode: op.machineCode,
  operationCode: op.operationCode,
  setupMinutes: op.setupMinutes,
  runSpeed: op.runSpeed,
  operators: op.operators,
  outsideProcessCode: op.outsideProcessCode,
  ...styleStepExtras(op),
});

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
  // Refused when somebody else has changed the route since: this one replaces every step.
  const [opened] = useState(style.route);
  return (
    <RouteOpsEditor
      route={opened}
      carry={styleStepExtras}
      onDone={onDone}
      emptyText="No steps. New items of this style start with an empty route."
      hint="Steps run in sequence order. Leave setup, speed or operators blank to use the machine's standard. A step a supplier does keeps the machine it would run on in-house; jobs of the style ask for its purchase order."
      onSave={async (route) => {
        const exit = await save({
          payload: { id: style.id, route, seen: opened.map(styleStepInput) },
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
