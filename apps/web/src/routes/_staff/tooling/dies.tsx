import { ToolingCondition } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { ToolingPage, type ToolingSearch } from "@/components/tooling/tooling-page";

const Search = Schema.Struct({
  q: Schema.optional(Schema.String),
  condition: Schema.optional(ToolingCondition),
  retired: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/tooling/dies")({
  validateSearch: Schema.toStandardSchemaV1(Search),
  component: DiesPage,
});

function DiesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<ToolingSearch>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  return <ToolingPage kind="die" search={search} setSearch={setSearch} />;
}
