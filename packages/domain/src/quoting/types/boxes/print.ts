import { clamp, isRecord, num, numOr } from "../../common.ts";
import { toConfirmIf, toolingStatusIf } from "../../one-time.ts";
import type { ToolingStatus } from "../../types.ts";

/**
 * What a quote prints (docs/quoting.md, "Ink colours"). The number of colours drives the price;
 * naming them does not change it, except that each custom ink carries `customInkSetup`.
 */

export const MAX_PRINT_COLOURS = 6;
export const INK_NAME_MAX = 40;

export interface PrintInk {
  /** "Black", "PMS 186 red"; "" = not named yet. */
  readonly name: string;
  /** Kept in bulk, or mixed or bought for the job. */
  readonly kind: "stock" | "custom";
  /** "#rrggbb"; left out = from the name. */
  readonly swatch?: string;
}

export interface BoxPrint {
  /** Always the length of `inks` when the quote lists them. */
  readonly colours: number;
  /** %. */
  readonly coverage: number;
  /** One-time $. */
  readonly plateCost: number;
  /** `plateCost` is not billed meanwhile. */
  readonly toConfirm?: true;
  readonly status?: ToolingStatus;
  /**
   * Left out when nothing is said about them, so a quote saved with only a count reads and compares
   * as it was saved.
   */
  readonly inks?: ReadonlyArray<PrintInk>;
}

/**
 * As it prints and goes on the item. A comma separates colours everywhere they are listed, so one
 * inside a name becomes a space.
 */
export const inkName = (ink: PrintInk): string => ink.name.replace(/[\s,]+/g, " ").trim();

const countOf = (v: unknown, fallback: number) =>
  clamp(Math.round(numOr(v, fallback)) || 1, 1, MAX_PRINT_COLOURS);

export const printColours = (p: BoxPrint): number =>
  p.inks && p.inks.length > 0 ? countOf(p.inks.length, 1) : countOf(p.colours, 1);

/** The ones listed, else that many unnamed stock colours to fill in. */
export const printInks = (p: BoxPrint): ReadonlyArray<PrintInk> =>
  p.inks && p.inks.length > 0
    ? p.inks.slice(0, MAX_PRINT_COLOURS)
    : Array.from({ length: printColours(p) }, () => ({ name: "", kind: "stock" as const }));

/** A list that says nothing is kept as a count alone. */
export const withInks = (p: BoxPrint, inks: ReadonlyArray<PrintInk>): BoxPrint => {
  const { inks: _old, ...rest } = p;
  const said = inks.some((k) => k.name.trim() !== "" || k.kind === "custom" || k.swatch);
  return { ...rest, colours: countOf(inks.length, 1), ...(said ? { inks } : {}) };
};

export const customInks = (p: BoxPrint): number =>
  printInks(p).filter((k) => k.kind === "custom").length;

export const normalizePrint = (raw: unknown, d: BoxPrint): BoxPrint => {
  const o = isRecord(raw) ? raw : {};
  const base: BoxPrint = {
    colours: countOf(o.colours, d.colours),
    coverage: clamp(numOr(o.coverage, d.coverage), 0, 100),
    plateCost: Math.max(0, numOr(o.plateCost, d.plateCost)),
    ...toConfirmIf(o.toConfirm),
    ...toolingStatusIf(o.status),
  };
  if (!Array.isArray(o.inks)) return base;
  const inks = o.inks
    .filter(isRecord)
    .slice(0, MAX_PRINT_COLOURS)
    .map(
      (k): PrintInk => ({
        name: typeof k.name === "string" ? k.name.slice(0, INK_NAME_MAX) : "",
        kind: k.kind === "custom" ? "custom" : "stock",
        ...(typeof k.swatch === "string" && /^#[0-9a-f]{6}$/i.test(k.swatch)
          ? { swatch: k.swatch.toLowerCase() }
          : {}),
      }),
    );
  return inks.length > 0 ? withInks(base, inks) : base;
};

/** "Black, PMS 186 red", "Black and 2 more", or "" when none is named. */
export const inkNamesText = (inks: ReadonlyArray<PrintInk> | undefined): string => {
  const names = (inks ?? []).map(inkName).filter((s) => s !== "");
  if (names.length === 0) return "";
  const left = (inks ?? []).length - names.length;
  return `${names.join(", ")}${left > 0 ? ` and ${num(left)} more` : ""}`;
};

const countText = (n: number) => `${n} colour${n > 1 ? "s" : ""}`;

/** "2 colours", or "2 colours: Black, PMS 186 red" once they are named. */
export const coloursText = (n: number, inks?: ReadonlyArray<PrintInk>): string => {
  const names = inkNamesText(inks);
  return countText(n) + (names && `: ${names}`);
};

/** For a label that already has a colon: "2 colours (Black, PMS 186 red)". */
export const coloursLabel = (n: number, inks?: ReadonlyArray<PrintInk>): string => {
  const names = inkNamesText(inks);
  return countText(n) + (names && ` (${names})`);
};

/** `Colour n` for one still to be named. */
export const itemColours = (n: number, inks?: ReadonlyArray<PrintInk>): ReadonlyArray<string> =>
  Array.from({ length: n }, (_, i) => {
    const ink = inks?.[i];
    return (ink && inkName(ink)) || `Colour ${i + 1}`;
  });

/** All stock, as an item does not say which are custom. */
export const inksOfItem = (colours: ReadonlyArray<string>): ReadonlyArray<PrintInk> =>
  colours.map((c) => ({ name: /^Colour \d+$/.test(c) ? "" : c, kind: "stock" }));

export const itemColoursText = (colours: ReadonlyArray<string>): string =>
  coloursText(colours.length, inksOfItem(colours));

/** Also says which inks are custom. */
export const jobPrintText = (n: number, inks?: ReadonlyArray<PrintInk>): string =>
  inks && inks.length > 0
    ? `${countText(n)}: ${itemColours(n, inks)
        .map((name, i) => (inks[i]?.kind === "custom" ? `${name} (custom ink)` : name))
        .join(", ")}`
    : countText(n);
