import { createFileRoute } from "@tanstack/react-router";
import { ToolingPage } from "@/components/tooling/tooling-page";
import { toolingSearch } from "@/components/tooling/tooling-search";

export const Route = createFileRoute("/_staff/tooling/plates")({
  validateSearch: toolingSearch,
  component: PlatesPage,
});

function PlatesPage() {
  const navigate = Route.useNavigate();
  return (
    <ToolingPage
      kind="plate"
      search={Route.useSearch()}
      setSearch={(patch) => navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })}
    />
  );
}
