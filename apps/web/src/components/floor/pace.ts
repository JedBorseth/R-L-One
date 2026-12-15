/** What the clock means for the job, worked out from the planned setup time and run speed. */

export interface RunPace {
  /** Pieces the machine makes in this time at the planned speed, at most what was left. */
  readonly expected: number;
  /** Minutes until what is left is made at the planned speed; 0 when it should be done. */
  readonly minutesLeft: number;
}

/** Null when the route has no run speed, or there is nothing left to make. */
export const runPace = (run: {
  readonly elapsedSeconds: number;
  /** Pieces per hour. */
  readonly runSpeed: number;
  /** Still to make when this timer started. */
  readonly remainingQty: number;
}): RunPace | null => {
  if (run.runSpeed <= 0 || run.remainingQty <= 0) return null;
  const made = (run.elapsedSeconds / 3600) * run.runSpeed;
  return {
    expected: Math.floor(Math.min(made, run.remainingQty)),
    minutesLeft: Math.max(0, ((run.remainingQty - made) / run.runSpeed) * 60),
  };
};

export interface SetupPace {
  /** Share of the planned setup used, 0 to 1. */
  readonly used: number;
  /** Minutes left of the planned setup; negative when it has run over. */
  readonly minutesLeft: number;
}

/** Setup so far, earlier setup on the job included. Null when none is planned. */
export const setupPace = (setup: {
  readonly elapsedSeconds: number;
  /** Setup already booked on the operation. */
  readonly bookedHours: number;
  readonly plannedMinutes: number;
}): SetupPace | null => {
  if (setup.plannedMinutes <= 0) return null;
  const spent = setup.bookedHours * 60 + setup.elapsedSeconds / 60;
  return {
    used: Math.min(1, spent / setup.plannedMinutes),
    minutesLeft: setup.plannedMinutes - spent,
  };
};

/** "45 min", "1 h 20 min", "2 h". */
export const minutesText = (minutes: number) => {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
};
