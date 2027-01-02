import type { Machine } from "@rl-one/domain";

/** A machine on the planning board: on no line of its own and doing no operation until told. */
export const machine = (code: string, patch: Partial<Machine> = {}): Machine =>
  ({
    code,
    description: `${code} machine`,
    operationCode: null,
    operators: 2,
    planningResourceCode: null,
    isPlanningResource: false,
    planningSeq: 0,
    active: true,
    ...patch,
  }) as unknown as Machine;
