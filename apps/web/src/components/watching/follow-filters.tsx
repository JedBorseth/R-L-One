import { useAtomValue } from "@effect/atom-react";
import { Code } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useMyRepCode } from "@/components/customers/rep-label";
import { CheckboxFilter, SelectFilter } from "@/components/filters";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { repCodesAtom } from "@/rpc/customers";
import { StarMark } from "./stars";

/*
 * "Rep" and "Starred only", on every list of orders, jobs and deliveries (docs/sales.md,
 * "Following orders"). They live in the address (`followSearch` in lib/search-params.ts) and
 * the server applies them.
 */

/** `?rep=`: the signed-in user's own customers, whoever opens the link. */
export const MY_CUSTOMERS = "mine";

export interface FollowSearch {
  /** `MY_CUSTOMERS` or a rep code; left out for everyone. */
  readonly rep?: string | undefined;
  readonly starred?: boolean | undefined;
}

const isCode = Schema.is(Code);

/** What a list's RPC is asked for these filters (`FollowFilters` in the domain). */
export const followPayload = ({ rep, starred }: FollowSearch) => ({
  ...(rep === MY_CUSTOMERS
    ? { myCustomers: true }
    : rep !== undefined && isCode(rep)
      ? { repCode: rep }
      : {}),
  ...(starred ? { starredOnly: true } : {}),
});

/** Whether either filter is on. */
export const isFollowing = ({ rep, starred }: FollowSearch) =>
  rep !== undefined || starred === true;

/** The choices of the Rep filter, "Everyone" aside. */
const useRepOptions = (value: string | undefined): ReadonlyArray<readonly [string, string]> => {
  const linked = !!useMyRepCode();
  const codes = AsyncResult.getOrElse(useAtomValue(repCodesAtom), () => []);
  const reps = codes
    .filter((c) => c.active || c.code === value)
    .map((c) => [c.code, c.description || c.code] as const);
  return [
    ...(linked || value === MY_CUSTOMERS ? [[MY_CUSTOMERS, "My customers"] as const] : []),
    ...reps,
    // A code no longer in the table, or before the table has loaded.
    ...(value && value !== MY_CUSTOMERS && !reps.some(([code]) => code === value)
      ? [[value, value] as const]
      : []),
  ];
};

/** How the filters read on paper: "Everyone", "My customers", a rep's name. */
/** The rep filter's choice as words: the rep's name, or "Everyone". */
export function useRepName(rep: string | undefined): string {
  const options = useRepOptions(rep);
  return options.find(([value]) => value === rep)?.[1] ?? "Everyone";
}

export function RepName({ rep }: { readonly rep: string | undefined }) {
  return <>{useRepName(rep)}</>;
}

interface FollowFilterProps {
  readonly search: FollowSearch;
  readonly onChange: (patch: FollowSearch) => void;
}

/** The rep filter alone, in a `FilterBar`. */
export function RepFilter({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (rep: string | undefined) => void;
}) {
  const options = useRepOptions(value);
  return (
    <SelectFilter
      label="Rep"
      value={value}
      options={options}
      allLabel="Everyone"
      onChange={onChange}
    />
  );
}

/** The two filters in a `FilterBar`, each under its label. */
export function FollowFilterFields({ search, onChange }: FollowFilterProps) {
  return (
    <>
      <RepFilter value={search.rep} onChange={(rep) => onChange({ rep })} />
      <CheckboxFilter
        label="Starred only"
        checked={search.starred === true}
        onChange={(starred) => onChange({ starred: starred || undefined })}
      />
    </>
  );
}

const EVERYONE = "__everyone";

/** "Starred only", on a toolbar. */
export function StarredOnly({
  starred,
  onChange,
}: {
  readonly starred: boolean;
  readonly onChange: (starred: true | undefined) => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-pressed={starred}
      className={cn("h-8", starred && "bg-brand-soft text-brand-ink hover:bg-brand-soft")}
      onClick={() => onChange(starred ? undefined : true)}
    >
      <StarMark on={starred} />
      Starred only
    </Button>
  );
}

/** The two filters beside a list's search box or tabs. */
export function FollowFilterControls({ search, onChange }: FollowFilterProps) {
  const options = useRepOptions(search.rep);
  const starred = search.starred === true;
  return (
    <div className="flex items-center gap-2">
      <Select
        value={search.rep ?? EVERYONE}
        onValueChange={(rep) => onChange({ rep: rep === EVERYONE ? undefined : rep })}
      >
        <SelectTrigger size="sm" className="h-8 w-[10.5rem]" aria-label="Rep">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-muted-foreground">Rep</span>
            <span className="truncate">
              <SelectValue />
            </span>
          </span>
        </SelectTrigger>
        <SelectContent align="end">
          <SelectItem value={EVERYONE}>Everyone</SelectItem>
          {options.map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <StarredOnly starred={starred} onChange={(starred) => onChange({ starred })} />
    </div>
  );
}
