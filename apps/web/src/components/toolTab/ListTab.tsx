import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { lazy, Suspense } from "react";

import { type ListTabKind, listTabSearch, setListTabSearch, useListTabStore } from "../../listTabs";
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
        ) : (
          <IssueListTab threadRef={threadRef} />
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
