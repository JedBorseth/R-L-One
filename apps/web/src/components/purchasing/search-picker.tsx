import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type KeyboardEvent, type ReactNode, useId } from "react";
import { FieldBox } from "@/components/field-box";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** A search box with what it finds listed under it, to pick one. `children` draws a row. */
export function SearchPicker<T>({
  label,
  placeholder,
  search,
  onSearch,
  settled,
  result,
  loading = "Searching…",
  failed,
  none,
  keyOf,
  selected,
  onPick,
  listName,
  below,
  children,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly search: string;
  readonly onSearch: (search: string) => void;
  /** What is found is for what is typed now, not for fewer letters. */
  readonly settled: boolean;
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<T>, unknown>;
  readonly loading?: string;
  readonly failed: string;
  readonly none: string;
  readonly keyOf: (found: T) => number;
  readonly selected: number | undefined;
  readonly onPick: (found: T) => void;
  /** The list's name for a screen reader. */
  readonly listName?: string;
  /** Under the list: what is picked. */
  readonly below?: ReactNode;
  readonly children: (found: T) => ReactNode;
}) {
  const id = useId();
  const [only, another] = AsyncResult.getOrElse(result, () => [] as ReadonlyArray<T>);
  /** Enter takes the only match, and goes on to the next box as it does in any form. */
  const takeOnly = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing)
      return;
    if (settled && search.trim() !== "" && only !== undefined && another === undefined)
      onPick(only);
  };
  const quiet = (text: string) => <p className="text-muted-foreground px-3 py-2 text-sm">{text}</p>;
  return (
    <FieldBox id={id} label={label}>
      <Input
        id={id}
        autoComplete="off"
        autoFocus
        placeholder={placeholder}
        value={search}
        onChange={(e) => onSearch(e.target.value)}
        onKeyDown={takeOnly}
      />
      <div className="max-h-48 overflow-y-auto rounded-md border">
        {AsyncResult.builder(result)
          .onInitial(() => quiet(loading))
          .onFailure(() => <p className="text-destructive px-3 py-2 text-sm">{failed}</p>)
          .onSuccess((rows) =>
            rows.length === 0 ? (
              quiet(none)
            ) : (
              <ul aria-label={listName}>
                {rows.map((row) => (
                  <li key={keyOf(row)}>
                    <button
                      type="button"
                      onClick={() => onPick(row)}
                      aria-pressed={selected === keyOf(row)}
                      className={cn(
                        "hover:bg-muted flex w-full items-center gap-3 px-3 py-1.5 text-left text-sm",
                        selected === keyOf(row) && "bg-muted",
                      )}
                    >
                      {children(row)}
                    </button>
                  </li>
                ))}
              </ul>
            ),
          )
          .render()}
      </div>
      {below}
    </FieldBox>
  );
}
