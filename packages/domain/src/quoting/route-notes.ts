/**
 * The note an item, and each job made from it, carries for a quoted step that names no RL One
 * machine: the route cannot show it, so the job sheet says it in words until it is added.
 */
const UNROUTED = "Not on the route (no RL One machine):";
/** The same steps with their times, in the item's internal notes. */
const UNROUTED_TIMES = "Steps with no RL One machine:";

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
