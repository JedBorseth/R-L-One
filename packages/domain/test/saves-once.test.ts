import { describe, expect, it } from "vitest";
import { isSave, RlOneRpcs, RPC_PERMISSIONS, type RpcName, SAVES_ONCE } from "../src/index.ts";

/** Saves named like ones that add something, but that leave the same thing however often run. */
const SAFE_TO_REPEAT: ReadonlyArray<string> = [
  "acceptPlanSuggestions",
  "acceptReceivedBoard",
  "addMissingRouteSteps",
  "addTripStops",
  "copyAttachments",
  "copyMachineCalendar",
  "copyWeekCrew",
  "moveBoardStop",
  "moveDeliveryCard",
  "moveDeliveryNote",
  "moveDesignRequest",
  "moveOperation",
  // A pallet already at the location is left as it is.
  "movePallet",
  "movePallets",
  "moveSpec",
  "moveTripStop",
  "recordCustomerTold",
  "recordOnboardingCheck",
  "returnBoardDecision",
  "sendSpecSample",
  "sendTestPush",
  "startQuickBooksConnection",
];

const ADDS =
  /^(accept|add|adjust|book|clone|convert|copy|create|credit|duplicate|enter|import|issue|log|move|raise|receive|record|request|return|send|split|start|transfer)[A-Z]/;

/** Whether an RPC's payload carries its own `idempotencyKey`, at any depth. */
const hasOwnKey = (schema: unknown): boolean => {
  const seen = new Set<unknown>();
  const look = (value: unknown): boolean => {
    if (typeof value !== "object" || value === null || seen.has(value)) return false;
    seen.add(value);
    return (
      (value as { readonly name?: unknown }).name === "idempotencyKey" ||
      Object.values(value).some(look)
    );
  };
  return look(schema);
};

describe("saves that must happen once", () => {
  it("covers every save that adds something", () => {
    const missing = [...RlOneRpcs.requests]
      // The customer's own pages (`/s/`) are not signed in, so keep no answers.
      .filter(([name]) => name in RPC_PERMISSIONS)
      .filter(([name]) => isSave(name as RpcName) && ADDS.test(name))
      .filter(([, rpc]) => !hasOwnKey(rpc.payloadSchema.ast))
      .map(([name]) => name)
      .filter((name) => !SAFE_TO_REPEAT.includes(name))
      .filter((name) => !(SAVES_ONCE as ReadonlyArray<string>).includes(name));
    expect(
      missing,
      "add it to SAVES_ONCE (packages/domain/src/SavesOnce.ts), or to SAFE_TO_REPEAT here",
    ).toEqual([]);
  });

  it("lists only saves", () => {
    expect(SAVES_ONCE.filter((name) => !isSave(name))).toEqual([]);
  });
});
