import type { QuoteTypeId } from "@rl-one/domain";
import { quoteEngines } from "@rl-one/domain/quoting";
import { Loader2Icon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Quote types grouped under their engine's `group`, in picker order. */
const groups = (() => {
  const out: Array<{ name: string; types: Array<ReturnType<typeof quoteEngines>[number]> }> = [];
  for (const e of quoteEngines()) {
    const g = out.find((x) => x.name === e.group);
    if (g) g.types.push(e);
    else out.push({ name: e.group, types: [e] });
  }
  return out;
})();

/**
 * The new-quote picker: a card per quote type (title and one line), grouped like rl-erp's
 * quote sheets. Choosing a card calls `onPick`; `pending` shows a spinner on that card and
 * disables the rest.
 */
export function QuoteTypePicker({
  onPick,
  pending,
  disabled,
}: {
  readonly onPick: (type: QuoteTypeId) => void;
  readonly pending?: QuoteTypeId | null | undefined;
  readonly disabled?: boolean | undefined;
}) {
  return (
    <div className="space-y-6">
      {groups.map((g) => (
        <section key={g.name} className="space-y-2.5" aria-label={g.name}>
          <h2 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            {g.name}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {g.types.map((t) => {
              const busy = pending === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-go-on=""
                  disabled={disabled || pending != null}
                  onClick={() => onPick(t.id)}
                  className={cn(
                    "bg-card shadow-card ring-border/60 group flex min-h-20 flex-col items-start gap-1 rounded-xl p-4 text-left ring-1 transition",
                    "hover:ring-foreground/30 focus-visible:ring-brand outline-none focus-visible:ring-2",
                    "disabled:cursor-not-allowed",
                    !busy && "disabled:opacity-50",
                    busy && "ring-foreground/40",
                  )}
                >
                  <span className="flex w-full items-center justify-between gap-2 text-sm font-semibold">
                    {t.title}
                    {busy && <Loader2Icon className="text-muted-foreground size-4 animate-spin" />}
                  </span>
                  <span className="text-muted-foreground text-[13px] leading-snug">{t.sub}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
