/**
 * The parity tracker (data/parity.json, see .agents/skills/parity/SKILL.md) as the progress
 * page shows it: one row per OrderlineBOX program, with the level worked out the same way
 * `pnpm parity` does. `pnpm parity check` already validates the files against the code, so
 * this only decodes them.
 */
import * as Schema from "effect/Schema";
import inventoryJson from "../../../../data/function_inventory.json";
import trackerJson from "../../../../data/parity.json";

export const areas = [
  "sales",
  "estimating",
  "production",
  "purchasing",
  "stock",
  "despatch",
  "transport",
  "finance",
  "reports",
  "admin",
] as const;
export type Area = (typeof areas)[number];

export const plans = ["phase-1", "later", "open", "wont-build"] as const;
export type Plan = (typeof plans)[number];

/** Furthest along first. */
export const levels = ["done", "e2e", "ui", "api", "none"] as const;
export type Level = (typeof levels)[number];

const Strings = Schema.Array(Schema.String);

const Tracker = Schema.Struct({
  programs: Schema.Record(
    Schema.String,
    Schema.Struct({
      area: Schema.Literals(areas),
      plan: Schema.Literals(plans),
      why: Schema.optionalKey(Schema.String),
      rpcs: Schema.optionalKey(Strings),
      screens: Schema.optionalKey(Strings),
      e2e: Schema.optionalKey(Strings),
      gaps: Schema.optionalKey(Strings),
      notes: Schema.optionalKey(Schema.String),
    }),
  ),
});

const Inventory = Schema.Array(
  Schema.Struct({ section: Schema.String, label: Schema.String, program: Schema.String }),
);

export interface Program {
  readonly code: string;
  /** The OrderlineBOX menu labels that open this program. */
  readonly labels: ReadonlyArray<string>;
  readonly area: Area;
  readonly plan: Plan;
  readonly level: Level;
  readonly rpcs: number;
  /** RL One pages for it; detail routes with a parameter are left out. */
  readonly pages: ReadonlyArray<string>;
  /** What is still missing, or why it is not in phase 1. */
  readonly notes: ReadonlyArray<string>;
}

const ROUTES = "apps/web/src/routes/_staff";

/** `apps/web/src/routes/_staff/setup/styles/index.tsx` → `/setup/styles`. */
const pageOf = (file: string): string | null => {
  if (!file.startsWith(`${ROUTES}/`) || file.includes("$")) return null;
  const path = file
    .slice(ROUTES.length)
    .replace(/\.tsx$/, "")
    .replace(/\/index$/, "");
  return path || "/";
};

const load = (): ReadonlyArray<Program> => {
  const tracker = Schema.decodeUnknownSync(Tracker)(trackerJson);
  const labels = new Map<string, string[]>();
  for (const row of Schema.decodeUnknownSync(Inventory)(inventoryJson)) {
    const seen = labels.get(row.program) ?? [];
    if (!seen.includes(row.label)) seen.push(row.label);
    labels.set(row.program, seen);
  }
  return Object.entries(tracker.programs).map(([code, e]) => ({
    code,
    labels: labels.get(code) ?? [],
    area: e.area,
    plan: e.plan,
    level: e.e2e?.length
      ? e.gaps?.length
        ? "e2e"
        : "done"
      : e.screens?.length
        ? "ui"
        : e.rpcs?.length
          ? "api"
          : "none",
    rpcs: e.rpcs?.length ?? 0,
    pages: [...new Set((e.screens ?? []).flatMap((f) => pageOf(f) ?? []))],
    notes: [...(e.why ? [e.why] : []), ...(e.gaps ?? [])],
  }));
};

export const programs = load();
