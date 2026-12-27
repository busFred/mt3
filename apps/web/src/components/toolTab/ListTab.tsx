import { lazy, Suspense } from "react";

import { type ListTabKind, useListTabStore } from "../../listTabs";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { PageTabContext } from "../pageTab";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";

const PullRequestsPage = lazy(() =>
  import("../pullRequest/PullRequestsPage").then((page) => ({ default: page.PullRequestsPage })),
);
const IssuesPage = lazy(() =>
  import("../issue/IssuesPage").then((page) => ({ default: page.IssuesPage })),
);

/** The page with every pull request or issue, as a tab. */
export function ListTab({
  kind,
  focused,
}: {
  readonly kind: ListTabKind;
  readonly focused: boolean;
}) {
  return (
    <PageTabContext value={{ focused }}>
      <Suspense fallback={null}>
        {kind === "pull-request-list" ? <PullRequestListTab /> : <IssueListTab />}
      </Suspense>
    </PageTabContext>
  );
}

function PullRequestListTab() {
  const search =
    useListTabStore((state) => state["pull-request-list"]) ?? readPullRequestListPreferences();
  return (
    <PullRequestsPage
      search={search}
      setSearch={(update) =>
        useListTabStore.setState((state) => ({
          "pull-request-list": update(state["pull-request-list"] ?? search),
        }))
      }
    />
  );
}

function IssueListTab() {
  const search = useListTabStore((state) => state["issue-list"]) ?? readIssueListPreferences();
  return (
    <IssuesPage
      search={search}
      setSearch={(update) =>
        useListTabStore.setState((state) => ({
          "issue-list": update(state["issue-list"] ?? search),
        }))
      }
    />
  );
}
