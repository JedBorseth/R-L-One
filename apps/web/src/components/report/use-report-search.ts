/** As much of a route as this needs; the search's type comes from the route's own types. */
interface SearchRoute<S> {
  readonly types: { readonly fullSearchSchema: S };
  readonly useSearch: () => unknown;
  readonly useNavigate: () => unknown;
}

type Navigate<S> = (to: { readonly search: (prev: S) => S; readonly replace: true }) => unknown;

/** A report's filters, kept in its address: what they are, and how to change some of them. */
export function useReportSearch<S extends object>(route: SearchRoute<S>) {
  const search = route.useSearch() as S;
  const navigate = route.useNavigate() as Navigate<S>;
  const setSearch = (patch: Partial<S>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  return [search, setSearch] as const;
}
