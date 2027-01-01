import { CUSTOMER_BOARD_TEXT } from "./board.ts";

/**
 * The note an item, and each job made from it, carries for a quoted step that names no RL One
 * machine: the route cannot show it, so the job sheet says it in words until it is added.
 */
export const UNROUTED = "Not on the route (no RL One machine):";
/** The same steps with their times, in the item's internal notes. */
const UNROUTED_TIMES = "Steps with no RL One machine:";

/** The job note for a job counted into bands before it is packed. */
export const COUNT_AND_BAND = "Count and band";

/** The key of the rates' hand holes, which the item has a field for. */
const HAND_HOLES = "handholes";

/** The extras on the rates that the item has no field for, as job notes. */
export const extraFloorNotes = (
  on: (key: string) => boolean,
  extras: Readonly<Record<string, { readonly label: string }>>,
): ReadonlyArray<string> =>
  Object.entries(extras).flatMap(([key, x]) => (key !== HAND_HOLES && on(key) ? [x.label] : []));

/** The job note for board the customer sends: the item has none, so nothing else says what it is. */
export const suppliedBoardNote = (label: string | null): string =>
  `Board: ${label || "none named"}, ${CUSTOMER_BOARD_TEXT}`;

/** The job note for a partition that ships flat: assembling it is then nobody's step. */
export const SHIP_FLAT = "Ship knocked down (not assembled)";

/**
 * What somebody typed a step is ("Pack 12 to a carton"), for a machine the job goes to once: its
 * route line names only the machine. `repeatedMachines` says it for the others.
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
 * The job note for a piece that arrives cut to size and goes straight to the next job, so it has
 * no machine step on purpose: it is not a job still waiting for its route.
 */
export const BOUGHT_TO_SIZE = "Bought cut to size: no machine step";

/**
 * What each of a machine's runs is, for a job that goes over the same one more than once: a route
 * line names only its machine, so two of them read the same on the job sheet ("Slotter: long
 * pieces, then short pieces").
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

/** What starts a job note about work the route can't show, in somebody's own words. */
const WORK_NOTES = ["Outside work:", "Bought-in parts:", "Extras:"] as const;

/**
 * Somebody's own words for a cost without the money in them: "64 trays at 500/h, $156/h" is
 * "64 trays at 500/h" on the floor. Our rates and costs never print on shop paper.
 */
export const withoutMoney = (text: string): string =>
  text
    .replace(
      /[\s,;:·@(-]*(?:\bat\s+)?(?:US|CA|C)?\$\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:US|CA)D?\b)?(?:\s?(?:\/|per\s|an\s|a\s|each\b)\s?[a-z]*\.?)?\)?/gi,
      "",
    )
    .replace(/\s{2,}/g, " ")
    .trim();

/**
 * Job notes as the floor reads them, on the job sheet and the tablet: an outside work, bought-in
 * or extras line loses any money typed in it. Other lines are left as somebody wrote them.
 */
export const shopFloorNotes = (notes: string): string =>
  notes
    .split("\n")
    .map((line) => (WORK_NOTES.some((start) => line.startsWith(start)) ? withoutMoney(line) : line))
    .join("\n");

const lines = (notes: string) => notes.split("\n");
const isNote = (line: string) => line.trimStart().startsWith(UNROUTED);

export const unroutedNote = (labels: ReadonlyArray<string>): string =>
  `${UNROUTED} ${labels.join(", ")}`;

export const unroutedTimes = (steps: ReadonlyArray<string>): ReadonlyArray<string> =>
  steps.length === 0 ? [] : [UNROUTED_TIMES, ...steps.map((s) => `- ${s}`)];

/** What the note says is off the route; null when there is no such note. */
export const unroutedText = (notes: string): string | null => {
  const found = lines(notes).filter(isNote);
  return found.length === 0
    ? null
    : found.map((l) => l.trimStart().slice(UNROUTED.length).trim()).join(", ");
};

/**
 * Which of `labels` the note names, and the words in it that are none of them. Labels hold
 * commas themselves ("Jumbo printing: 2 colours: Black, Red"), so each is looked for whole,
 * longest first.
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
    .split("\n")
    .flatMap((part) => part.split(","))
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return { named, other };
};

/** The notes with the unrouted note naming only `left`; without it when nothing is left. */
export const withUnrouted = (notes: string, left: ReadonlyArray<string>): string => {
  if (unroutedText(notes) === null) return notes;
  const kept = lines(notes).filter((l) => !isNote(l));
  return [...kept, ...(left.length > 0 ? [unroutedNote(left)] : [])].join("\n");
};

/** Work a quoted step's label names that a machine on the route can be seen to do. */
const WORK = [
  { label: /^[\w .-]*\bdie[ -]?cut(ter)?$/i, capability: "die_cutter", machine: /die[ -]?cut/i },
  { label: /^hand strip waste( \(.*\))?$/i, capability: "stripper", machine: /strip/i },
];

/**
 * The notes for the floor: without the unrouted steps whose work the route has after all, on
 * a machine put there by hand ("Flatbed die cut" beside a hand die cutter step), as the sheet
 * would tell the crew both that it is and that it isn't. The item keeps its note for the office.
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
  // A label can hold commas itself ("Slotter, 2/partition"): what follows one is then not a
  // label, and it is left whole.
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

/** The internal notes without the times of the steps now on the route. */
export const withoutUnroutedTimes = (notes: string, left: ReadonlyArray<string>): string => {
  const all = lines(notes);
  const at = all.lastIndexOf(UNROUTED_TIMES);
  if (at < 0) return notes;
  let end = at + 1;
  while (end < all.length && all[end]!.startsWith("- ")) end++;
  const kept = all.slice(at + 1, end).filter((l) => left.some((s) => l.startsWith(`- ${s}`)));
  return [
    ...all.slice(0, at),
    ...(kept.length > 0 ? [UNROUTED_TIMES, ...kept] : []),
    ...all.slice(end),
  ].join("\n");
};
