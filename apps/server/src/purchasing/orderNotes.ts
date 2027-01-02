/** A PO's notes, one to a line: what was typed is trimmed, and what is blank is left out. */
export const orderNotes = (...notes: ReadonlyArray<string | false | undefined>) =>
  notes
    .map((note) => (note ? note.trim() : ""))
    .filter(Boolean)
    .join("\n");

/** "1 job", "2 jobs". */
export const countOf = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;
