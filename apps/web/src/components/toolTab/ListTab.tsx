import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { lazy, Suspense } from "react";

import { type ListTabKind, listTabSearch, setListTabSearch, useListTabStore } from "../../listTabs";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { PageTabContext } from "../pageTab";
import type { ScheduledTasksSearch } from "../scheduledTasks/scheduledTasks.logic";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";

const PullRequestsPage = lazy(() =>
  import("../pullRequest/PullRequestsPage").then((page) => ({ default: page.PullRequestsPage })),
);
const IssuesPage = lazy(() =>
  import("../issue/IssuesPage").then((page) => ({ default: page.IssuesPage })),
);
const ScheduledTasksTab = lazy(() =>
  import("../scheduledTasks/ScheduledTasksTab").then((page) => ({
    default: page.ScheduledTasksTab,
  })),
);

/** The page with every pull request, issue or scheduled task, as a tab. */
export function ListTab({
  threadRef,
  kind,
  focused,
}: {
  /** Whose list tab it is; see `listTabsRef`. */
  readonly threadRef: ScopedThreadRef;
  readonly kind: ListTabKind;
  readonly focused: boolean;
}) {
  return (
    <PageTabContext value={{ focused }}>
      <Suspense fallback={null}>
        {kind === "pull-request-list" ? (
          <PullRequestListTab threadRef={threadRef} />
        ) : kind === "issue-list" ? (
          <IssueListTab threadRef={threadRef} />
        ) : (
          <ScheduledTaskListTab threadRef={threadRef} />
        )}
      </Suspense>
    </PageTabContext>
  );
}

function PullRequestListTab({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const search =
    useListTabStore((state) => listTabSearch(state, threadRef, "pull-request-list")) ??
    readPullRequestListPreferences();
  return (
    <PullRequestsPage
      search={search}
      setSearch={(update) =>
        setListTabSearch(threadRef, "pull-request-list", (current) => update(current ?? search))
      }
    />
  );
}

const NO_FILTER: ScheduledTasksSearch = {};

function ScheduledTaskListTab({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const search =
    useListTabStore((state) => listTabSearch(state, threadRef, "scheduled-task-list")) ?? NO_FILTER;
  return (
    <ScheduledTasksTab
      search={search}
      setSearch={(update) =>
        setListTabSearch(threadRef, "scheduled-task-list", (current) => update(current ?? search))
      }
    />
  );
}

function IssueListTab({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const search =
    useListTabStore((state) => listTabSearch(state, threadRef, "issue-list")) ??
    readIssueListPreferences();
  return (
    <IssuesPage
      search={search}
      setSearch={(update) =>
        setListTabSearch(threadRef, "issue-list", (current) => update(current ?? search))
      }
    />
  );
}
