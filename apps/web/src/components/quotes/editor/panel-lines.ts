import type { CalcResult } from "@rl-one/domain/quoting";

/**
 * What the price panel says in as few lines as it can (docs/quoting.md, "Web"), so a quote with
 * four quantities, its board prices and its warnings fits a 1440 × 900 screen: a board price once
 * for the quantities that share it, and a warning once however many quantities it is for.
 */

/** "500", "500 and 1,000", "500, 1,000 and 2,500". */
export const listed = (items: ReadonlyArray<string>, last: "and" | "or" = "and") =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`;

export interface BoardPrice {
  readonly perMsf: number;
  /** The supplier's charge for a small sheet inside it; 0 for none. */
  readonly smallSheet: number;
  /** The price list and its tier, as the engine says it: "ZZ Board 1–5 MSF". */
  readonly from: string;
  /** The quantities it is for. */
  readonly quantities: ReadonlyArray<number>;
}

export interface BoardPriceLine {
  /** The price list the line's prices are off; "" when the engine names none. */
  readonly list: string;
  readonly prices: ReadonlyArray<BoardPrice>;
}

/**
 * The board's price at each quantity, a line for each price list: a bigger run buys at a cheaper
 * tier, or from another supplier. `lists` are the price books' names; a price off none of them
 * (a typed $/MSF, a book since renamed) goes by all the engine says of it.
 */
export const boardPriceLines = (
  columns: ReadonlyArray<Pick<CalcResult["columns"][number], "qty" | "values">>,
  lists: ReadonlyArray<string>,
): ReadonlyArray<BoardPriceLine> => {
  const lines = new Map<string, Map<string, BoardPrice>>();
  for (const { qty, values } of columns) {
    const { perMSF, tier, smallSheet } = values;
    if (!(qty > 0) || typeof perMSF !== "number" || !(perMSF > 0)) continue;
    const from = typeof tier === "string" ? tier : "";
    // The longest name that fits: "ZZ Board West" is not "ZZ Board".
    const list = lists
      .filter((name) => from === name || from.startsWith(`${name} `))
      .reduce((best, name) => (name.length > best.length ? name : best), "");
    const small = typeof smallSheet === "number" ? smallSheet : 0;
    const line = lines.get(list || from) ?? new Map<string, BoardPrice>();
    // To the cent, as it is shown.
    const key = `${perMSF.toFixed(2)} ${small.toFixed(2)}`;
    const same = line.get(key);
    line.set(
      key,
      same
        ? { ...same, quantities: [...same.quantities, qty] }
        : { perMsf: perMSF, smallSheet: small, from, quantities: [qty] },
    );
    lines.set(list || from, line);
  }
  return [...lines].map(([list, prices]) => ({ list, prices: [...prices.values()] }));
};

/** Warnings that differ only in the quantity's own figure: what is before it, and after it. */
const PER_QUANTITY: ReadonlyArray<{
  readonly is: RegExp;
  readonly many: (before: string, figures: ReadonlyArray<string>, after: string) => string;
}> = [
  {
    is: /^(.*?)Order is ([\d.,]+) (MSF — below .*)$/,
    many: (before, figures, after) => `${before}Orders of ${listed(figures)} ${after}`,
  },
  {
    is: /^(.*?)No (.+?) (price listed for .*)$/,
    many: (before, figures, after) => `${before}No ${listed(figures, "or")} ${after}`,
  },
];

const PRICE_IS_WRONG =
  /no (board )?price|not in the price|leaves it out|priced (and described )?without|has no rate|only its set-up|(doesn|don)[’']t fit|does not fit|smaller than the blank|bigger than the sheet|has run out|add to the quote separately|nothing says what|^enter |: enter |pick a |add a /i;

/** How a price was worked out, with nothing to put right: a tier's own note is "1–5 MSF: …". */
const ONLY_SAYS_HOW =
  /using the calculated blank|^[\d.,–+\s-]+MSF: |— (added|skipped)\.$| replaces .*\.$/i;

/** 0: the price or the job is wrong as it stands. 1: check it. 2: how it was worked out. */
const badness = (warning: string) =>
  PRICE_IS_WRONG.test(warning) ? 0 : ONLY_SAYS_HOW.test(warning) ? 2 : 1;

/**
 * The engine's warnings as the panel shows them: one that says the same of several quantities is
 * said once with each one's figure, and the worst come first.
 */
export const panelWarnings = (warnings: ReadonlyArray<string>): ReadonlyArray<string> => {
  const said = new Map<string, { readonly figures: Array<string>; readonly text: () => string }>();
  for (const warning of warnings) {
    const rule = PER_QUANTITY.find((r) => r.is.test(warning));
    const match = rule?.is.exec(warning);
    if (!rule || !match) {
      said.set(warning, { figures: [], text: () => warning });
      continue;
    }
    const [, before = "", figure = "", after = ""] = match;
    const key = `${before}\n${after}`;
    const same = said.get(key);
    if (same) {
      if (!same.figures.includes(figure)) same.figures.push(figure);
      continue;
    }
    const figures = [figure];
    said.set(key, {
      figures,
      text: () => (figures.length === 1 ? warning : rule.many(before, figures, after)),
    });
  }
  // A stable sort: those as bad as each other stay in the engine's order.
  return [...said.values()].map((w) => w.text()).sort((a, b) => badness(a) - badness(b));
};
