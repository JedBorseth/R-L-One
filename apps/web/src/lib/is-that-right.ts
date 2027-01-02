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

/**
 * Whether a message is a screen saying that its save failed only because somebody chose "Go back
 * and change it": nothing went wrong, and they know why it wasn't saved.
 */
export const wentBack = (message: unknown): boolean =>
  typeof message === "string" && [...goneBackOn].some((question) => message.includes(question));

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
