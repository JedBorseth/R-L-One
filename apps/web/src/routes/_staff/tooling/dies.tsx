import { createFileRoute } from "@tanstack/react-router";
import { ToolingPage } from "@/components/tooling/tooling-page";
import { toolingSearch } from "@/components/tooling/tooling-search";

export const Route = createFileRoute("/_staff/tooling/dies")({
  validateSearch: toolingSearch,
  component: DiesPage,
});

function DiesPage() {
  const navigate = Route.useNavigate();
  return (
    <ToolingPage
      kind="die"
      search={Route.useSearch()}
      setSearch={(patch) => navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })}
    />
  );
}
