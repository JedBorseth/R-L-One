import { cn } from "@/lib/utils";

/**
 * Terms and the closing as the quoting settings hold them, printed as typed: every line on
 * a line of its own, a blank line between paragraphs. A line that starts with its own
 * number or bullet ("1.", "a)", "-", "•") keeps it with the text hung after it, so a wrapped
 * line lines up under the text. Lines are never split across columns or pages.
 */

/** The id of the terms editor on Setup › Quoting rates, for links to it. */
export const QUOTE_TERMS_ANCHOR = "quote-terms";

export interface TextLine {
  /** "1.", "a)", "•": the line's own number or bullet; null for a plain line. */
  readonly marker: string | null;
  readonly text: string;
  /** Leading spaces, in steps of two (a tab is four), capped at four steps. */
  readonly indent: number;
}

const MARKER =
  /^(\(?\d{1,3}(?:\.\d{1,3})*[.)]|\(?[A-Za-z][.)]|[-*•–●▪◦‣·])\s*(?<=\s|[•●▪◦‣·])(\S.*)$/;

const parseLine = (raw: string): TextLine => {
  const lead = /^[ \t]*/.exec(raw)?.[0] ?? "";
  const width = [...lead].reduce((n, c) => n + (c === "\t" ? 4 : 1), 0);
  const indent = Math.min(4, Math.floor(width / 2));
  const body = raw.trim();
  const m = MARKER.exec(body);
  if (!m) return { marker: null, text: body, indent };
  const mark = m[1] ?? "";
  return { marker: /^[-*•–●▪◦‣·]$/.test(mark) ? "•" : mark, text: m[2] ?? "", indent };
};

/** The text's paragraphs (split at blank lines), each a list of its lines. */
export const textParagraphs = (text: string): ReadonlyArray<ReadonlyArray<TextLine>> =>
  text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) =>
      p
        .split("\n")
        .filter((l) => l.trim() !== "")
        .map(parseLine),
    )
    .filter((p) => p.length > 0);

/**
 * `paragraphs` with the document's own lines added: to the end of the last paragraph, or the one
 * before it when the last is a closing line ("Thank you for your business"), which stays last.
 * Among bullets they are bullets too.
 */
const withExtra = (
  paragraphs: ReadonlyArray<ReadonlyArray<TextLine>>,
  extra: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<TextLine>> => {
  if (extra.length === 0) return paragraphs;
  const last = paragraphs.at(-1);
  const closing = paragraphs.length > 1 && last?.length === 1 && last[0]?.marker === null;
  const at = Math.max(0, paragraphs.length - (closing ? 2 : 1));
  const into = paragraphs[at] ?? [];
  const before = into.at(-1);
  const bullet = before?.marker === "•";
  const added = extra.map(
    (text): TextLine => ({
      marker: bullet ? "•" : null,
      text,
      indent: bullet ? before.indent : 0,
    }),
  );
  return [...paragraphs.slice(0, at), [...into, ...added], ...paragraphs.slice(at + 1)];
};

/** Prints `text` line for line (see the file comment), with the document's `extra` lines. */
export function PrintedText({
  text,
  extra = [],
  className,
}: {
  readonly text: string;
  /** Lines the document adds after the text (validity, the US$ note), each its own line. */
  readonly extra?: ReadonlyArray<string>;
  readonly className?: string | undefined;
}) {
  const all = withExtra(textParagraphs(text), extra);
  if (all.length === 0) return null;
  return (
    <div className={cn("space-y-2", className)}>
      {all.map((lines, p) => (
        // Paragraphs and lines have no identity but their place.
        <div key={p}>
          {lines.map((line, i) => (
            <div
              key={i}
              className="break-inside-avoid"
              style={line.indent > 0 ? { paddingLeft: `${line.indent * 1.25}em` } : undefined}
            >
              {line.marker === null ? (
                <span className="break-words">{line.text}</span>
              ) : (
                <span className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5">
                  <span className="tabular-nums">{line.marker}</span>
                  <span className="break-words">{line.text}</span>
                </span>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * The terms under their heading. Terms that start with a heading of their own ("Terms and
 * conditions", then a blank line) print under that one, not under a second.
 */
export function PrintedTerms({
  text,
  extra,
  className,
}: {
  readonly text: string;
  readonly extra: ReadonlyArray<string>;
  readonly className?: string | undefined;
}) {
  const [first, ...rest] = text
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n[ \t]*\n/);
  const own =
    first !== undefined &&
    rest.length > 0 &&
    first.length <= 60 &&
    !first.includes("\n") &&
    /\bterms\b/i.test(first) &&
    !/[.;]$/.test(first);
  if (text.trim() === "" && extra.length === 0) return null;
  return (
    <>
      <h2 className="text-muted-foreground mb-2 text-xs font-semibold tracking-[0.06em] uppercase break-after-avoid">
        {own ? first : "Terms"}
      </h2>
      <PrintedText text={own ? rest.join("\n\n") : text} extra={extra} className={className} />
    </>
  );
}
