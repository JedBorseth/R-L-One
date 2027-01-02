import { CUSTOMER_BOARD_TEXT } from "./board.ts";
import { listIf } from "./common.ts";

/**
 * On the item and each job made from it: the route cannot show such a step, so the job sheet says
 * it in words.
 */
export const UNROUTED = "Not on the route (no RL One machine):";
/** With their times, in the item's internal notes. */
const UNROUTED_TIMES = "Steps with no RL One machine:";

export const COUNT_AND_BAND = "Count and band";

/** The item has a field for these. */
const HAND_HOLES = "handholes";

export const extraFloorNotes = (
  on: (key: string) => boolean,
  extras: Readonly<Record<string, { readonly label: string }>>,
): ReadonlyArray<string> =>
  Object.entries(extras).flatMap(([key, x]) => (key !== HAND_HOLES && on(key) ? [x.label] : []));

/** The item has no board of its own, so nothing else says what it is. */
export const suppliedBoardNote = (label: string | null): string =>
  `Board: ${label || "none named"}, ${CUSTOMER_BOARD_TEXT}`;

/** Assembling it is then nobody's step. */
export const SHIP_FLAT = "Ship knocked down (not assembled)";

/**
 * For a machine the job goes to once: its route line names only the machine. `repeatedMachines`
 * says it for the others.
 */
export const typedSteps = (
  steps: ReadonlyArray<{ readonly machineCode: string; readonly words?: string | undefined }>,
): ReadonlyArray<string> =>
  steps.flatMap((s) => {
    const words = withoutMoney(s.words ?? "");
    return words !== "" && steps.filter((o) => o.machineCode === s.machineCode).length === 1
      ? [`${s.machineCode}: ${words}`]
      : [];
  });

/**
 * A piece that arrives cut to size has no machine step on purpose: it is not a job still waiting
 * for its route.
 */
export const BOUGHT_TO_SIZE = "Bought cut to size: no machine step";

/**
 * A route line names only its machine, so two runs over one read the same on the job sheet:
 * "Slotter: long pieces, then short pieces".
 */
export const repeatedMachines = (
  steps: ReadonlyArray<{ readonly machineCode: string; readonly label: string }>,
): ReadonlyArray<string> =>
  [...new Set(steps.map((s) => s.machineCode))].flatMap((code) => {
    const labels = steps.filter((s) => s.machineCode === code).map((s) => s.label);
    return labels.length > 1 && new Set(labels).size > 1
      ? [`${code} runs ${labels.length} times: ${labels.join(", then ")}`]
      : [];
  });

const lines = (notes: string) => notes.split("\n");

const WORK_NOTES = ["Outside work:", "Bought-in parts:", "Extras:"] as const;

/**
 * "64 trays at 500/h, $156/h" is "64 trays at 500/h": our rates and costs never print on shop
 * paper.
 */
export const withoutMoney = (text: string): string =>
  text
    .replace(
      /[\s,;:·@(-]*(?:\bat\s+)?(?:US|CA|C)?\$\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:US|CA)D?\b)?(?:\s?(?:\/|per\s|an\s|a\s|each\b)\s?[a-z]*\.?)?\)?/gi,
      "",
    )
    .replace(/\s{2,}/g, " ")
    .trim();

/** For the job sheet and the tablet. Lines somebody wrote are left as they are. */
export const shopFloorNotes = (notes: string): string =>
  lines(notes)
    .map((line) => (WORK_NOTES.some((start) => line.startsWith(start)) ? withoutMoney(line) : line))
    .join("\n");

const isNote = (line: string) => line.trimStart().startsWith(UNROUTED);

export const unroutedNote = (labels: ReadonlyArray<string>): string =>
  `${UNROUTED} ${labels.join(", ")}`;

export const unroutedTimes = (steps: ReadonlyArray<string>): ReadonlyArray<string> =>
  listIf(steps.length > 0, UNROUTED_TIMES, ...steps.map((s) => `- ${s}`));

/** null when there is no such note. */
export const unroutedText = (notes: string): string | null => {
  const found = lines(notes).filter(isNote);
  return found.length === 0
    ? null
    : found.map((l) => l.trimStart().slice(UNROUTED.length).trim()).join(", ");
};

/**
 * Also the words in the note that are none of `labels`. Labels hold commas themselves ("Jumbo
 * printing: 2 colours: Black, Red"), so each is looked for whole, longest first.
 */
export const unroutedSteps = (
  text: string,
  labels: ReadonlyArray<string>,
): { readonly named: ReadonlySet<string>; readonly other: ReadonlyArray<string> } => {
  const named = new Set<string>();
  let rest = text;
  for (const label of [...new Set(labels)].sort((a, b) => b.length - a.length)) {
    if (label === "" || !rest.includes(label)) continue;
    named.add(label);
    rest = rest.split(label).join("\n");
  }
  const other = rest
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return { named, other };
};

/** Without the note when nothing is left. */
export const withUnrouted = (notes: string, left: ReadonlyArray<string>): string => {
  if (unroutedText(notes) === null) return notes;
  const kept = lines(notes).filter((l) => !isNote(l));
  return [...kept, ...listIf(left.length > 0, unroutedNote(left))].join("\n");
};

const WORK = [
  { label: /^[\w .-]*\bdie[ -]?cut(ter)?$/i, capability: "die_cutter", machine: /die[ -]?cut/i },
  { label: /^hand strip waste( \(.*\))?$/i, capability: "stripper", machine: /strip/i },
];

/**
 * Without the unrouted steps whose work a machine put on the route by hand does ("Flatbed die cut"
 * beside a hand die cutter step): the sheet would say both that it is and that it isn't. The item
 * keeps its note for the office.
 */
export const floorNotes = (
  notes: string,
  route: ReadonlyArray<{
    readonly machineDescription: string;
    readonly capabilities: ReadonlyArray<string>;
  }>,
): string => {
  const text = unroutedText(notes);
  if (text === null) return notes;
  // A label can hold commas ("Slotter, 2/partition"): what follows one is then not a label, and it
  // is left whole.
  const parts = text.split(", ");
  const left = parts.filter((part, i) => {
    if (/^[\da-z]/.test(parts[i + 1] ?? "")) return true;
    const work = WORK.find((w) => w.label.test(part));
    return !(
      work &&
      route.some(
        (op) =>
          op.capabilities.includes(work.capability) || work.machine.test(op.machineDescription),
      )
    );
  });
  return left.length === parts.length ? notes : withUnrouted(notes, left);
};

export const withoutUnroutedTimes = (notes: string, left: ReadonlyArray<string>): string => {
  const all = lines(notes);
  const at = all.lastIndexOf(UNROUTED_TIMES);
  if (at < 0) return notes;
  let end = at + 1;
  while (end < all.length && all[end]!.startsWith("- ")) end++;
  const kept = all.slice(at + 1, end).filter((l) => left.some((s) => l.startsWith(`- ${s}`)));
  return [
    ...all.slice(0, at),
    ...listIf(kept.length > 0, UNROUTED_TIMES, ...kept),
    ...all.slice(end),
  ].join("\n");
};
