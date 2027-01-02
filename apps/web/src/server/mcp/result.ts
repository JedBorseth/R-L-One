import * as Cause from "effect/Cause";
import * as Option from "effect/Option";

/** What a tool answers with (MCP `CallToolResult`): text, or a picture Claude can look at. */
export interface CallToolResult {
  readonly content: ReadonlyArray<
    | { readonly type: "text"; readonly text: string }
    | { readonly type: "image"; readonly data: string; readonly mimeType: string }
  >;
  readonly isError?: true;
}

/** Tool results past this many characters are refused: Claude takes about 150,000. */
export const MAX_RESULT_CHARS = 100_000;

export const text = (value: string, isError = false): CallToolResult => ({
  content: [{ type: "text", text: value }],
  ...(isError ? { isError: true as const } : {}),
});

/** `value` as JSON, or an error asking for less when it is more than Claude can take. */
export const jsonResult = (value: unknown): CallToolResult => {
  // A change that returns nothing still has to say it was made.
  const body = value === undefined ? JSON.stringify({ ok: true }) : JSON.stringify(value);
  return body.length > MAX_RESULT_CHARS
    ? text(
        `The result is too large to return (${body.length} characters). Narrow the search, or pass a smaller limit.`,
        true,
      )
    : text(body);
};

/** A failure from the backend, for the model to read and act on. */
const describeFailure = (error: unknown): string => {
  if (typeof error === "object" && error !== null && "_tag" in error) {
    const { _tag, ...fields } = { ...error, _tag: (error as { _tag: unknown })._tag };
    if (_tag === "Forbidden") {
      const { permission } = fields as { permission?: string };
      return `Forbidden: the signed-in person's RL One roles don't allow this (it needs the "${permission}" permission). An RL One admin can change their roles.`;
    }
    if (_tag === "NeedsConfirming") {
      const { question } = fields as { question?: string };
      return `NeedsConfirming: nothing was saved yet. Show the person these figures and ask "Is that right?": ${question} If they say yes, make the same call again with saidYesTo: ${JSON.stringify([question])}. Never say yes for them.`;
    }
    if (_tag === "Unauthorized") return "Unauthorized: sign in to RL One again.";
    // An error's `message` (why it was refused) isn't enumerable, so the spread leaves it out.
    const { message } = error as { readonly message?: unknown };
    const reason = typeof message === "string" && message !== "" ? `: ${message}` : "";
    const { message: _message, ...rest } = fields as { readonly message?: unknown };
    const detail = Object.keys(rest).length > 0 ? ` ${JSON.stringify(rest)}` : "";
    return `${String(_tag)}${reason}${detail}`;
  }
  return "RL One could not answer this call.";
};

/** What a tool answers when it couldn't do its work. */
export const refused = (error?: unknown): CallToolResult => text(describeFailure(error), true);

/** The same for a call to the backend that failed. */
export const callFailed = (cause: Cause.Cause<unknown>): CallToolResult =>
  refused(Option.getOrUndefined(Cause.findErrorOption(cause)));
