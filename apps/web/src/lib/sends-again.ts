const kept = new WeakSet<object>();

/**
 * Marks what a save sends as kept on this device and sent again by itself until it is answered (the
 * driver's deliveries, a stocktake's counts). Its screen shows what is waiting and what was refused,
 * wherever its window has gone, so nothing else says so; and one that hangs is dropped for the next.
 */
export const sendsAgain = <Payload extends object>(payload: Payload): Payload => {
  kept.add(payload);
  return payload;
};

export const isSentAgain = (payload: unknown): boolean =>
  typeof payload === "object" && payload !== null && kept.has(payload);
