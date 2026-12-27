import { createFileRoute } from "@tanstack/react-router";

import { ListTabRedirect } from "../components/ListTabRedirect";
import { IssuesPage } from "../components/issue/IssuesPage";
import { issuesSearchFromUrl } from "../components/issue/issuesSearch.logic";
import { useLayoutMode } from "../hooks/useSettings";
import { useVscodeLayout } from "../vscodeLayout";

export const Route = createFileRoute("/_chat/issues")({
  validateSearch: issuesSearchFromUrl,
  component: IssuesRoute,
});

function IssuesRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const layout = useVscodeLayout(useLayoutMode() === "vscode");
  if (layout) return <ListTabRedirect layout={layout} kind="issue-list" search={search} />;
  return (
    <IssuesPage
      search={search}
      setSearch={(update, options) => void navigate({ search: update, ...options })}
    />
  );
}
