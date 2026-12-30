import type { JobHold } from "@rl-one/domain";

/** "On hold: waiting for the customer's sample". */
export const holdText = (hold: Pick<JobHold, "reason">): string => `On hold: ${hold.reason}`;
