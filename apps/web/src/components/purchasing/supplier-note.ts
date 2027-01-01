import type { BoardSupplierOption } from "@rl-one/domain";

/** Why a board supplier is the one proposed for a job, after its name in the list of them. */
export const supplierNote = (s: BoardSupplierOption) =>
  s.supplying
    ? " (supplying this job)"
    : s.byRule
      ? " (preferred supplier)"
      : s.preferred
        ? " (item's supplier)"
        : "";
