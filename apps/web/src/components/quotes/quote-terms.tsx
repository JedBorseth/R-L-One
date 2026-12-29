import { cn } from "@/lib/utils";
import { termsHeading, textParagraphs, withExtra } from "./quote-copy";

/**
 * Terms and the closing as the quoting settings hold them, printed as typed (quote-copy.ts
 * reads them into lines), for the preview on Setup › Quoting rates. The customer's copy is a
 * PDF (pdf/quote-pdf.tsx) and sets them the same way.
 */

/** The id of the terms editor on Setup › Quoting rates, for links to it. */
export const QUOTE_TERMS_ANCHOR = "quote-terms";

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
  if (text.trim() === "" && extra.length === 0) return null;
  const { heading, body } = termsHeading(text);
  return (
    <>
      <h2 className="text-muted-foreground mb-2 text-xs font-semibold tracking-[0.06em] uppercase break-after-avoid">
        {heading}
      </h2>
      <PrintedText text={body} extra={extra} className={className} />
    </>
  );
}
