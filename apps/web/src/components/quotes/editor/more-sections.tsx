import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";
import { QuoteForm, QuoteSection } from "../fields";

/** A part of the quote that is closed until it is wanted. */
export interface MoreSection {
  readonly key: string;
  readonly title: string;
  /** What it says, while it is closed: "30 days", "2". Tinted when someone has filled it in. */
  readonly says?: string | undefined;
  readonly filled?: boolean | undefined;
  readonly content: ReactNode;
}

/**
 * The last row of the Quote tab: the parts most quotes leave as they are (pallets and freight,
 * the terms and the customer's copy, the notes), each a button that opens it below.
 */
export function MoreSections({
  sections,
  open,
  onToggle,
}: {
  readonly sections: ReadonlyArray<MoreSection>;
  readonly open: ReadonlySet<string>;
  readonly onToggle: (key: string) => void;
}) {
  const id = useId();
  const shown = sections.filter((s) => open.has(s.key));
  return (
    <>
      {/* A form of its own, so the buttons still open the rest on a quote that can't change. */}
      <QuoteForm className="border-t">
        <QuoteSection title="More" className="[&>header]:pt-1.5!">
          <div className="flex flex-wrap gap-1.5 @xl/quote-form:pt-2 compact:pt-1.5">
            {sections.map((s) => {
              const on = open.has(s.key);
              return (
                <button
                  key={s.key}
                  type="button"
                  aria-expanded={on}
                  aria-controls={`${id}-${s.key}`}
                  onClick={() => onToggle(s.key)}
                  className={cn(
                    "border-input hover:bg-muted focus-visible:ring-ring/50 inline-flex min-h-8 max-w-full items-center gap-1 rounded-md border py-0.5 pr-2 pl-1 text-[13px] font-medium outline-none focus-visible:ring-[3px]",
                    s.filled &&
                      "bg-brand-soft text-brand-ink hover:bg-brand-soft border-transparent",
                  )}
                >
                  <ChevronRightIcon
                    className={cn("size-3.5 shrink-0 transition-transform", on && "rotate-90")}
                  />
                  {s.title}
                  {s.says && (
                    <span
                      className={cn(
                        "ml-1 truncate font-normal",
                        !s.filled && "text-muted-foreground",
                      )}
                    >
                      {s.says}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </QuoteSection>
      </QuoteForm>
      {shown.map((s) => (
        <section
          key={s.key}
          id={`${id}-${s.key}`}
          data-more={s.key}
          aria-label={s.title}
          className="scroll-mt-40 border-t pt-2 compact:pt-1"
        >
          {s.content}
        </section>
      ))}
    </>
  );
}
