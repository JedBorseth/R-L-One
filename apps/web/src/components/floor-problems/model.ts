import {
  FLOOR_PROBLEM_TYPE_LABELS,
  type FloorProblem,
  type FloorProblemStatus,
} from "@rl-one/domain";
import type { Tone } from "@/components/app/page";
import { timeText } from "@/components/forklift/model";

/**
 * What the tablet, the office list and the job page say about a problem reported from the shop
 * floor, so all three say it the same way (docs/floor-problems.md).
 */

export const PROBLEM_STATUS_TONES: Record<FloorProblemStatus, Tone> = {
  sent: "critical",
  seen: "warning",
  fixed: "success",
};

/** "Board · Machine stopped". */
export const problemTitle = (p: FloorProblem) =>
  `${FLOOR_PROBLEM_TYPE_LABELS[p.type]} · ${p.stopped ? "Machine stopped" : "Still running"}`;

/** What RL One filled in besides the job: "ZZ Board Co · PO 1234", "Die ZZD1". */
export const problemFacts = (p: FloorProblem): string =>
  [
    p.supplierName ?? p.supplierCode,
    p.poNo !== null ? `PO ${p.poNo}` : null,
    p.toolingNumber !== null ? `${p.type === "die" ? "Die" : "Plate"} ${p.toolingNumber}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

/** Where it stands, for the operator: "Seen by ZZ Planner at 10:42 a.m.". */
export const problemProgress = (p: FloorProblem): string =>
  p.status === "fixed" && p.fixedAt
    ? `Fixed${p.fixedByName ? ` by ${p.fixedByName}` : ""} at ${timeText(p.fixedAt)}`
    : p.status === "seen" && p.seenAt
      ? `Seen${p.seenByName ? ` by ${p.seenByName}` : ""} at ${timeText(p.seenAt)}`
      : `Sent at ${timeText(p.reportedAt)}${
          p.alerted.length > 0 ? ` to ${p.alerted.join(", ")}` : ""
        }`;
