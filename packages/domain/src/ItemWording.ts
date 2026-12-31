/**
 * How an item's description reads on paper that leaves the building. Items brought over from
 * OrderlineBOX are mostly described by their style line, "201D 24 x 18 x 12", or by a size turned
 * from millimetres into inches, "14.2126 x 10.6299 x 13.1102 in". The record keeps those words;
 * the paper adds the style's plain name and gives sizes to the sixteenth, as the shop makes them.
 */

/** RL's style numbers in plain words: only those that mean one thing. */
const STYLE_NAMES: Readonly<Record<string, string>> = {
  "101": "Die cut",
  "200": "Half slotted carton",
  "201": "Regular slotted carton",
  "203": "Full overlap carton",
  "409": "Five-panel wrap",
  "427": "Die-cut mailer",
  "503": "Sleeve",
  "901": "Pad",
  "933": "Partition",
};

const NUMBER = String.raw`\d+(?:\.\d+)?(?:[ -]\d+/\d+)?`;
const SIZE = `${NUMBER}(?:\\s*[x×]\\s*${NUMBER}){1,2}`;
const STYLE_LINE = new RegExp(`^0*(\\d{3})([A-Z]{0,2})\\s+(${SIZE})\\s*((?:in|")?\\.?)$`, "i");
const SIZES = new RegExp(SIZE, "gi");

/** A flute letter that says two walls: the old system's D, or a pair ("BC"). */
const doubleWall = (flute: string) => flute.length === 2 || flute.toUpperCase() === "D";

/** Decimals finer than a sixteenth ("14.2126") as the nearest sixteenth ("14.1875"). */
const toSixteenths = (size: string) =>
  size.replace(/\d+\.\d{3,}/g, (n) => String(Math.round(Number(n) * 16) / 16));

/** Whether the description is only a style code and a size, which says little to a customer. */
export const isStyleLine = (description: string) => {
  const m = STYLE_LINE.exec(description.trim());
  return m?.[1] !== undefined && m[1] in STYLE_NAMES;
};

/**
 * "201D 24 x 18 x 12" as "Regular slotted carton, double wall, 24 x 18 x 12 (201D)". Other text is
 * as it is, but for a size in it finer than a sixteenth.
 */
export const printedDescription = (description: string): string => {
  const text = description.trim();
  const m = STYLE_LINE.exec(text);
  const name = m?.[1] === undefined ? undefined : STYLE_NAMES[m[1]];
  if (m && name) {
    const [, no = "", flute = "", size = "", inches = ""] = m;
    const wall = doubleWall(flute) ? ", double wall" : "";
    return `${name}${wall}, ${toSixteenths(size)}${inches ? ` ${inches}` : ""} (${no}${flute})`;
  }
  return description.replace(SIZES, toSixteenths);
};
