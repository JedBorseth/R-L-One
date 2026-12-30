/*
 * Who does what, when. Everything here is a pure function of the time since the show began, so
 * a slow computer drops frames but never falls behind, and any moment can be drawn on its own.
 *
 * The dancer faces +z, stands on y = 0, and is about two units tall.
 */

/** Where every part of the dancer is. Numbers only, so two poses can be blended. */
export interface Pose {
  /** Off its spot, and how far the hips are from standing height. */
  readonly x: number;
  readonly y: number;
  readonly yaw: number;
  /** Head over heels, about the middle. */
  readonly flip: number;
  /** How sharply the body curves sideways and forwards, and how far it is wrung. */
  readonly bendX: number;
  readonly bendZ: number;
  readonly twist: number;
  /** 1 is at rest; less is squashed, more is stretched. */
  readonly stretch: number;
  /** Hands, from the middle of the chest. */
  readonly handLX: number;
  readonly handLY: number;
  readonly handLZ: number;
  readonly handRX: number;
  readonly handRY: number;
  readonly handRZ: number;
  /** Feet, on the floor. A positive pitch lifts the toes. */
  readonly footLX: number;
  readonly footLY: number;
  readonly footLZ: number;
  readonly footLYaw: number;
  readonly footLPitch: number;
  readonly footRX: number;
  readonly footRY: number;
  readonly footRZ: number;
  readonly footRYaw: number;
  readonly footRPitch: number;
  /** 0 is a closed smile, 1 wide open. */
  readonly mouth: number;
}

const rest: Pose = {
  x: 0,
  y: 0,
  yaw: 0,
  flip: 0,
  bendX: 0,
  bendZ: 0,
  twist: 0,
  stretch: 1,
  handLX: -1.4,
  handLY: -0.25,
  handLZ: 0.35,
  handRX: 1.4,
  handRY: -0.25,
  handRZ: 0.35,
  footLX: -0.4,
  footLY: 0,
  footLZ: 0,
  footLYaw: -0.3,
  footLPitch: 0,
  footRX: 0.4,
  footRY: 0,
  footRZ: 0,
  footRYaw: 0.3,
  footRPitch: 0,
  mouth: 0.4,
};

const { PI, abs, cos, exp, max, min, sin } = Math;
const TAU = PI * 2;

export const clamp01 = (x: number) => min(1, max(0, x));
/** 0 before `from`, 1 after `to`, and smooth between. */
export const ramp = (from: number, to: number, x: number) => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** Overshoots, then settles on 1. */
export const springTo = (t: number, speed = 14, damping = 5) =>
  t <= 0 ? 0 : 1 - exp(-damping * t) * cos(speed * t);
/** A wobble that dies away, 0 at `t` = 0. */
const wobble = (t: number, speed = 18, damping = 6) =>
  t <= 0 ? 0 : exp(-damping * t) * sin(speed * t);

const blend = (a: Pose, b: Pose, t: number): Pose => {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const out: Record<string, number> = {};
  for (const key of Object.keys(rest) as Array<keyof Pose>) out[key] = mix(a[key], b[key], t);
  return out as unknown as Pose;
};

/** Swings -1 to 1 and back over two beats, holding a little at each end. */
const swing = (beat: number) => {
  const s = sin(PI * beat);
  return s * (1.5 - 0.5 * s * s);
};
/** 1 on the beat, 0 between beats. */
const dip = (beat: number) => 0.5 + 0.5 * cos(TAU * beat);

/** Steps from side to side, pumping the arms. */
const groove = (b: number): Pose => {
  const s = swing(b + 0.5);
  const d = dip(b);
  return {
    ...rest,
    x: 0.26 * s,
    y: -0.16 * d,
    yaw: 0.22 * s,
    bendX: 0.3 * s,
    stretch: 1.05 - 0.13 * d,
    handLX: -1.3,
    handLY: 0.1 - 0.55 * s,
    handLZ: 0.6,
    handRX: 1.3,
    handRY: 0.1 + 0.55 * s,
    handRZ: 0.6,
    footLX: -0.45 + 0.12 * s,
    footLY: 0.24 * max(0, s) * (1 - d * 0.4),
    footLPitch: -0.5 * max(0, s),
    footRX: 0.45 + 0.12 * s,
    footRY: 0.24 * max(0, -s) * (1 - d * 0.4),
    footRPitch: -0.5 * max(0, -s),
    mouth: 0.45 + 0.25 * d,
  };
};

/** The twist, sinking lower and coming back up. */
const twist = (b: number): Pose => {
  const s = swing(b + 0.5);
  const low = 0.5 - 0.5 * cos((TAU * b) / 8);
  return {
    ...rest,
    y: -0.08 - 0.2 * low - 0.05 * dip(b),
    yaw: -0.4 * s,
    twist: 0.75 * s,
    bendZ: 0.12 * low,
    stretch: 1.02 - 0.12 * low,
    handLX: -1.3,
    handLY: 0.15,
    handLZ: 0.45 + 0.55 * s,
    handRX: 1.3,
    handRY: 0.15,
    handRZ: 0.45 - 0.55 * s,
    footLX: -0.42,
    footLYaw: -0.2 - 0.7 * s,
    footLY: 0.04,
    footLPitch: -0.2,
    footRX: 0.42,
    footRYaw: 0.2 - 0.7 * s,
    footRY: 0.04,
    footRPitch: -0.2,
    mouth: 0.7,
  };
};

/** Points up to one side, then down across the body; the other arm takes over half way. */
const disco = (b: number): Pose => {
  const up = clamp01(0.5 + 0.75 * swing(b + 0.5));
  const right = ramp(3.7, 4.3, b);
  const side = mix(1, -1, right);
  const pointing = { x: mix(0.5, 1.35, up), y: mix(-0.35, 1.25, up), z: mix(1.35, 0.35, up) };
  const onHip = { x: 1.18, y: -0.35, z: 0.25 };
  return {
    ...rest,
    x: 0.18 * side * (up - 0.5),
    y: -0.1 * dip(b),
    yaw: 0.3 * side * (up - 0.4),
    bendX: side * mix(-0.22, 0.26, up),
    stretch: mix(0.93, 1.09, up),
    handRX: mix(pointing.x, onHip.x, right),
    handRY: mix(pointing.y, onHip.y, right),
    handRZ: mix(pointing.z, onHip.z, right),
    handLX: -mix(onHip.x, pointing.x, right),
    handLY: mix(onHip.y, pointing.y, right),
    handLZ: mix(onHip.z, pointing.z, right),
    footLX: -0.55,
    footRX: 0.55,
    footLPitch: 0.35 * right * up,
    footRPitch: 0.35 * (1 - right) * up,
    mouth: mix(0.35, 0.95, up),
  };
};

/** Kicks one leg out, then the other, with the opposite arm. */
const kicks = (b: number): Pose => {
  const s = swing(b + 0.5);
  const l = max(0, s);
  const r = max(0, -s);
  return {
    ...rest,
    y: 0.1 * abs(s) - 0.08,
    x: 0.12 * s,
    bendZ: -0.2 * abs(s),
    bendX: 0.16 * s,
    stretch: 0.95 + 0.1 * abs(s),
    handLX: -1.35,
    handLY: 0.55 * r,
    handLZ: 0.2 + 0.85 * r,
    handRX: 1.35,
    handRY: 0.55 * l,
    handRZ: 0.2 + 0.85 * l,
    footLX: -0.42 - 0.12 * l,
    footLY: 0.42 * l,
    footLZ: 0.62 * l,
    footLPitch: 0.75 * l,
    footRX: 0.42 + 0.12 * r,
    footRY: 0.42 * r,
    footRZ: 0.62 * r,
    footRPitch: 0.75 * r,
    mouth: 0.8,
  };
};

/** Winds up, then jumps through two whole turns. */
const spin = (b: number): Pose => {
  const wind = ramp(0, 0.8, b) * (1 - ramp(0.8, 1.2, b));
  const air = clamp01((b - 1) / 2);
  const height = 4 * air * (1 - air);
  const landed = wobble((b - 3) * 0.48);
  return {
    ...rest,
    y: 1.15 * height - 0.24 * wind - 0.3 * landed,
    yaw: -0.7 * wind + TAU * 2 * ramp(0.8, 3.1, b),
    twist: -0.6 * wind + 0.35 * height,
    stretch: 1 - 0.16 * wind + 0.14 * height - 0.24 * landed,
    handLX: mix(-1.35, -0.95, height),
    handLY: mix(-0.2, 1.3, height),
    handLZ: 0.35,
    handRX: mix(1.35, 0.95, height),
    handRY: mix(-0.2, 1.3, height),
    handRZ: 0.35,
    footLY: 1.05 * height,
    footLPitch: -0.7 * height,
    footRY: 1.25 * height,
    footRPitch: -0.7 * height,
    mouth: 0.5 + 0.5 * height,
  };
};

/** Arms up for the applause, then a bow. `t` is in seconds. */
const finale = (t: number): Pose => {
  const up = springTo(t, 11, 6);
  const bow = ramp(1, 1.4, t) * (1 - ramp(1.9, 2.3, t));
  return {
    ...rest,
    y: -0.1 * bow,
    bendZ: 1.05 * bow - 0.14 * up * (1 - bow),
    stretch: 0.9 + 0.16 * up - 0.06 * bow,
    handLX: mix(-1.3, -1.35, up),
    handLY: mix(-0.2, 1.05, up) * (1 - bow) - 0.2 * bow,
    handLZ: mix(0.3, 0.7, bow),
    handRX: mix(1.3, 1.35, up),
    handRY: mix(-0.2, 1.05, up) * (1 - bow) - 0.2 * bow,
    handRZ: mix(0.3, 0.7, bow),
    footLX: -0.52,
    footRX: 0.52,
    mouth: 1 - 0.5 * bow,
  };
};

export const BEAT = 60 / 126;

const moves: ReadonlyArray<{ readonly beats: number; readonly at: (beat: number) => Pose }> = [
  { beats: 8, at: groove },
  { beats: 8, at: twist },
  { beats: 8, at: disco },
  { beats: 4, at: kicks },
  { beats: 4, at: spin },
];

/** Seconds from the start at which each thing happens. */
export const cues = {
  stage: 0,
  packFalls: 0.35,
  packLands: 0.8,
  packPops: 1.35,
  heroLands: 2.15,
  dance: 2.6,
  finale: 2.6 + BEAT * moves.reduce((sum, { beats }) => sum + beats, 0),
  exit: 0,
  end: 0,
};
cues.exit = cues.finale + 2.5;
cues.end = cues.exit + 0.7;

/** Beats since the dance began. Negative before it. */
export const beatAt = (t: number) => (t - cues.dance) / BEAT;

/** How long one move takes to turn into the next, in beats. */
const HANDOVER = 0.5;

/** The dancer once it is out of the pack. */
export const heroAt = (t: number): Pose => {
  if (t < cues.dance) {
    const air = clamp01((t - cues.packPops) / (cues.heroLands - cues.packPops));
    const flying: Pose = {
      ...rest,
      flip: TAU * ramp(0.05, 0.95, air),
      stretch: 1.12,
      handLY: 0.9,
      handRY: 0.9,
      footLY: 0.2,
      footRY: 0.2,
      mouth: 1,
    };
    const squash = wobble(t - cues.heroLands, 15, 7);
    const landed: Pose = {
      ...rest,
      flip: TAU,
      y: -0.34 * squash,
      stretch: 1 - 0.38 * squash,
      handLY: rest.handLY + 0.8 * squash,
      handRY: rest.handRY + 0.8 * squash,
      mouth: 0.4 + squash,
    };
    return blend(flying, landed, ramp(0.9, 1, air));
  }
  if (t >= cues.finale) return finale(t - cues.finale);
  let beat = beatAt(t);
  let before: Pose = rest;
  for (const { beats, at } of moves) {
    if (beat < beats) return blend(before, at(beat), ramp(0, HANDOVER, beat));
    beat -= beats;
    before = at(beats);
    // Whole turns look the same as none, and would unwind in the handover.
    before = { ...before, yaw: before.yaw % TAU };
  }
  return before;
};

/** One of the small ones behind and beside it. */
export interface BackupPose {
  readonly y: number;
  readonly yaw: number;
  readonly bendX: number;
  readonly twist: number;
  readonly stretch: number;
}

/** The backup dancers hop together, and pass a spin along the line in the second half. */
export const backupAt = (t: number, index: number): BackupPose => {
  const beat = beatAt(t);
  const going = ramp(0, 1, beat) * (1 - ramp(cues.finale - 0.2, cues.finale, t));
  const hop = abs(sin(PI * beat));
  const s = swing(beat + 0.5) * (index % 2 ? -1 : 1);
  const landing = 1 - min(1, hop * 2.5);
  // A turn each, one beat apart, every eight beats.
  const turn = beat < 8 ? 0 : ramp(index * 0.7, index * 0.7 + 1.6, (beat - 8) % 8);
  const cheer = t < cues.finale ? 0 : abs(sin((t - cues.finale) * 7 + index)) * 0.5;
  const settle = exp(-1.2 * max(0, t - cues.finale));
  return {
    y: 0.42 * hop * going + cheer * settle,
    yaw: 0.35 * s * going + TAU * turn * going,
    bendX: 0.4 * s * going,
    twist: 0.3 * s * going,
    stretch: 1 + (0.12 * hop - 0.15 * landing) * going,
  };
};
