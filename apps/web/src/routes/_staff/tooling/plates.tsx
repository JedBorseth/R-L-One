import { toolingConditions } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { ToolingPage, type ToolingSearch } from "@/components/tooling/tooling-page";
import { boolean, literal, number, searchParams, string } from "@/lib/search-params";

const toolingSearch = searchParams({
  q: string,
  condition: literal(toolingConditions),
  retired: boolean,
  repair: boolean,
  size: string,
  unused: number,
});

export const Route = createFileRoute("/_staff/tooling/plates")({
  validateSearch: toolingSearch,
  component: PlatesPage,
});

function PlatesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<ToolingSearch>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  return <ToolingPage kind="plate" search={search} setSearch={setSearch} />;
}
