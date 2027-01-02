import { useAtomValue } from "@effect/atom-react";
import type { SearchHit, SearchKind, Tooling } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  DiamondIcon,
  FactoryIcon,
  ScissorsIcon,
  SearchIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { describeCause } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { parseJobNumber } from "@/lib/scan";
import { useTakesScans } from "@/lib/scans";
import { scanTarget } from "@/lib/touch-screen";
import { sizeInches } from "@/lib/units";
import { cn } from "@/lib/utils";
import { globalSearchAtom } from "@/rpc/search";
import { RlOneClient } from "@/rpc-client";
import { lastKnown } from "./live";
import { Alert, card, FloorDialog, pressCard } from "./touch";

/**
 * What an operator looks up at the machine: jobs, dies and printing plates, and nothing from
 * the office (orders, quotes, customers). A job opens on the tablet; a die or plate shows
 * where it is kept and what it is in place.
 */
const FLOOR_KINDS: ReadonlyArray<SearchKind> = ["job", "die", "plate"];

const kinds = {
  job: { heading: "Jobs", icon: FactoryIcon },
  die: { heading: "Dies", icon: ScissorsIcon },
  plate: { heading: "Printing plates", icon: DiamondIcon },
} as const;

const noSearch = RlOneClient.query("globalSearch", { query: "", kinds: [] }, { transient: true });

/** Waits for typing to pause before searching. */
const useSettled = (text: string, ms: number) => {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const id = window.setTimeout(() => setSettled(text), ms);
    return () => window.clearTimeout(id);
  }, [text, ms]);
  return settled;
};

export function FloorSearch({
  onClose,
  onOpenJob,
}: {
  readonly onClose: () => void;
  /** Opens a job on the tablet; says why when it can't. */
  readonly onOpenJob: (woNo: number) => Promise<string | null>;
}) {
  const [text, setText] = useState("");
  const [tool, setTool] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = useSettled(text.trim(), 200);
  const atom = useMemo(
    () => (query === "" ? noSearch : globalSearchAtom({ query, kinds: [...FLOOR_KINDS] })),
    [query],
  );
  const result = useAtomValue(atom);
  const hits = query === "" ? [] : (lastKnown(result)?.value.hits ?? []);
  const searching = query !== text.trim() || (query !== "" && result.waiting);

  const openJob = async (woNo: number) => {
    setError(null);
    const refused = await onOpenJob(woNo);
    if (refused === null) onClose();
    else setError(refused);
  };
  useTakesScans((code) => () => {
    setTool(null);
    setText(code);
    setError(null);
    const woNo = parseJobNumber(code);
    if (woNo !== null) void openJob(woNo);
  });
  const open = (hit: SearchHit) => {
    if (hit.kind === "job") void openJob(Number(hit.key));
    else setTool(Number(hit.key));
  };

  if (tool !== null) {
    return (
      <FloorDialog title="Tooling" onClose={onClose} className="sm:max-w-3xl">
        <ToolingCard id={tool} onBack={() => setTool(null)} />
      </FloorDialog>
    );
  }

  return (
    <FloorDialog
      title="Search"
      description="A job number, a die or plate number, a customer or an item."
      onClose={onClose}
      className="sm:max-w-3xl"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          // A whole job number opens the job without waiting for the list; a longer one (a carton's
          // barcode) is no job, and the list says what it found.
          if (/^\d{4,9}$/.test(text.trim())) void openJob(Number(text.trim()));
          else if (hits[0]) open(hits[0]);
        }}
      >
        <label className="relative block">
          <span className="sr-only">Search jobs, dies and plates</span>
          <SearchIcon className="text-muted-foreground absolute top-1/2 left-4 size-6 -translate-y-1/2" />
          <input
            {...scanTarget}
            type="search"
            // biome-ignore lint/a11y/noAutofocus: the dialog opens to be typed in.
            autoFocus
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
            placeholder="Search jobs, dies and plates"
            className="bg-background border-input focus-visible:ring-ring/50 h-16 w-full rounded-xl border-2 pr-4 pl-14 text-xl outline-none select-text focus-visible:ring-[3px]"
          />
        </label>
      </form>
      {error && <Alert onDismiss={() => setError(null)}>{error}</Alert>}
      <div className="max-h-[55dvh] min-h-40 space-y-4 overflow-y-auto overscroll-contain">
        {query === "" ? (
          <p className="text-muted-foreground text-lg">
            Type to look up a job, or a die or plate: where it is kept and what it makes.
          </p>
        ) : hits.length === 0 ? (
          searching ? (
            <Skeleton className="h-20 rounded-xl" />
          ) : (
            <p className="text-muted-foreground text-lg">Nothing found for "{query}".</p>
          )
        ) : (
          FLOOR_KINDS.map((kind) => {
            const found = hits.filter((h) => h.kind === kind);
            if (found.length === 0) return null;
            const { heading, icon: Icon } = kinds[kind as keyof typeof kinds];
            return (
              <section key={kind} aria-label={heading} className="space-y-2">
                <h3 className="text-muted-foreground text-base font-semibold">{heading}</h3>
                <ul className="grid gap-2">
                  {found.map((hit) => (
                    <li key={`${hit.kind}-${hit.key}`}>
                      <button
                        type="button"
                        onClick={() => open(hit)}
                        className={cn(pressCard, "flex w-full items-center gap-4 p-4")}
                      >
                        <Icon className="text-muted-foreground size-7 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-3">
                            <span className="font-mono text-xl font-semibold">{hit.number}</span>
                            <span className="truncate text-lg">{hit.title}</span>
                          </span>
                          {hit.subtitle && (
                            <span className="text-muted-foreground block truncate text-base">
                              {hit.subtitle}
                            </span>
                          )}
                        </span>
                        <ChevronRightIcon className="text-muted-foreground size-7 shrink-0" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </FloorDialog>
  );
}

const conditionText: Record<Tooling["condition"], string> = {
  good: "Good",
  worn: "Worn",
  damaged: "Damaged",
  retired: "Retired",
};

/** A die or plate as the floor needs it: where it is, what shape it is in, what it makes. */
function ToolingCard({ id, onBack }: { readonly id: number; readonly onBack: () => void }) {
  const atom = useMemo(() => RlOneClient.query("getTooling", { id }), [id]);
  const result = useAtomValue(atom);
  const tool = AsyncResult.isSuccess(result) ? result.value : null;
  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onBack}
        className={cn(pressCard, "flex h-14 items-center gap-2 px-4 text-lg font-semibold")}
      >
        <ArrowLeftIcon className="size-6" />
        Back to the search
      </button>
      {AsyncResult.isFailure(result) ? (
        <Alert>{describeCause(result.cause)}</Alert>
      ) : tool === null ? (
        <Skeleton className="h-60 rounded-2xl" />
      ) : (
        <article aria-label={`${tool.kind === "die" ? "Die" : "Plate"} ${tool.number}`}>
          <div className={cn(card, "space-y-4 p-5")}>
            <div>
              <p className="text-muted-foreground text-base">
                {tool.kind === "die" ? "Die" : "Printing plate"}
                {tool.dieType && ` · ${tool.dieTypeName ?? tool.dieType}`}
              </p>
              <h3 className="font-mono text-4xl font-semibold">{tool.number}</h3>
              {tool.description && <p className="text-xl">{tool.description}</p>}
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-lg sm:grid-cols-3">
              <Fact label="Kept at">{tool.location || "Not recorded"}</Fact>
              <Fact label="Condition">
                {conditionText[tool.condition]}
                {tool.conditionNote && ` · ${tool.conditionNote}`}
              </Fact>
              {tool.length16ths > 0 && tool.width16ths > 0 && (
                <Fact label="Size">{sizeInches([tool.width16ths, tool.length16ths])}</Fact>
              )}
              {tool.numberUp > 0 && <Fact label="Number up">{tool.numberUp}</Fact>}
              {tool.colours.length > 0 && <Fact label="Colours">{tool.colours.join(", ")}</Fact>}
              {tool.maker && <Fact label="Made by">{tool.maker}</Fact>}
              <Fact label="Last used">
                {tool.lastUsedOn ? formatDate(tool.lastUsedOn) : "Never"}
              </Fact>
            </dl>
          </div>
          {tool.specs.length > 0 && (
            <section aria-label="Items it makes" className="mt-4 space-y-2">
              <h4 className="text-muted-foreground text-base font-semibold">Items it makes</h4>
              <ul className={cn(card, "divide-border divide-y px-5")}>
                {tool.specs.map((spec) => (
                  <li key={spec.specNo} className="flex items-baseline gap-3 py-3 text-lg">
                    <span className="font-mono font-semibold">{spec.specNo}</span>
                    <span className="truncate">{spec.customerName}</span>
                    {spec.grade && <span className="text-muted-foreground">{spec.grade}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </article>
      )}
    </div>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-base">{label}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}
