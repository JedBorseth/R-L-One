import type { DriverDay } from "@rl-one/domain";

/**
 * A phone's clock may be wrong (docs/transport.md, "A phone with a wrong clock"). Each day it loads
 * says what RL One's clock read, and how far the phone is behind is kept from that.
 */
let behindMs = 0;
const measured = new WeakSet<DriverDay>();

/** Less than this is the time the answer took to come. */
const SLACK_MS = 60_000;

/** Call with a day as it arrives. One seen before says nothing about the clock now. */
export const measureClock = (day: DriverDay, at: number = Date.now()) => {
  if (day.now === undefined || measured.has(day)) return;
  measured.add(day);
  const behind = day.now.getTime() - at;
  behindMs = Math.abs(behind) < SLACK_MS ? 0 : behind;
};

/** The time now by RL One's clock, as near as this phone knows: what a receipt says. */
export const officeNow = () => new Date(Date.now() + behindMs);
