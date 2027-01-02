/**
 * The server's "Is that right?" about a number that is probably a slip
 * (docs/surprising-numbers.md): a save waits here while `components/app/is-that-right.tsx` asks.
 */
export interface Question {
  readonly text: string;
  readonly answer: (yes: boolean) => void;
}

let waiting: ReadonlyArray<Question> = [];
/** What somebody went back to change. */
const goneBackOn = new Set<string>();
const listeners = new Set<() => void>();
const set = (next: ReadonlyArray<Question>) => {
  waiting = next;
  for (const listener of listeners) listener();
};

/** The question on screen; undefined when there is none. */
export const getQuestion = (): Question | undefined => waiting[0];

export function onQuestion(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    // The page went while it asked: nobody said yes.
    const left = waiting;
    waiting = [];
    for (const question of left) question.answer(false);
  };
}

/** A failed save and nothing more: "Couldn't save the quote", "Line 1:". */
const ONLY_FAILED = /^((Couldn't|Could not) [^.,]*|[^.,]* was not (saved|converted)\.?|[^.,]*:)?$/;

/** Around the question in `describeError`'s words; `lib/errors.ts` is too much for every page. */
const BEFORE = "Not saved. ";
const AFTER = /\0\.? Check the number, then save again\./g;

/** `text` without the questions somebody went back from, and without a line that said no more. */
const withoutQuestions = <T>(text: T): T | string => {
  if (typeof text !== "string") return text;
  const gone = [...goneBackOn].filter((question) => text.includes(question));
  if (gone.length === 0) return text;
  return gone
    .reduce((left, question) => left.replaceAll(question, "\0"), text as string)
    .replaceAll(`${BEFORE}\0`, "\0")
    .replaceAll(AFTER, "\0")
    .split("\n")
    .flatMap((line) => {
      if (!line.includes("\0")) return [line];
      const left = line.replaceAll(/\s*\0\s*/g, " ").trim();
      return ONLY_FAILED.test(left) ? [] : [left];
    })
    .join("\n");
};

/**
 * What is left of a screen's message about a failed save, without what somebody chose to go back
 * and change: they know why that wasn't saved. Null when it says nothing else. News beside it stays,
 * such as what was saved before it, or what else was refused.
 */
export function stillToSay<T, D = undefined>(
  message: T,
  description?: D,
): { readonly message: T | D | string; readonly description?: D | string | undefined } | null {
  const title = withoutQuestions(message);
  const more = withoutQuestions(description);
  if (title === message && more === description) return { message, description };
  const isNews = (text: unknown) =>
    Boolean(text) && !(typeof text === "string" && ONLY_FAILED.test(text));
  if (!isNews(title) && !isNews(more)) return null;
  return title ? { message: title, description: more || undefined } : { message: more as D };
}

/** Asks `text` over the page, one question at a time. False when no page is there to ask it. */
export function askIsThatRight(text: string): Promise<boolean> {
  if (listeners.size === 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    const question: Question = {
      text,
      answer: (yes) => {
        set(waiting.filter((other) => other !== question));
        if (!yes) goneBackOn.add(text);
        resolve(yes);
      },
    };
    set([...waiting, question]);
  });
}
