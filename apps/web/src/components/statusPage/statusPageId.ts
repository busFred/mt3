import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import { pinToken } from "@t3tools/shared/workspaces";

/**
 * A Status page has a tab like an update page, under an id that no update page gets: the server
 * names those itself. So an older app that finds such a tab only says that the page does not exist.
 */
export const STATUS_PAGE_ID = SessionUpdateId.make("status");
const GROUP_PAGE = "status-group";

/** Made of the group's id, which can have letters that the id of a page cannot. */
export const groupStatusPageId = (groupId: string) =>
  SessionUpdateId.make(`${GROUP_PAGE}-${pinToken(groupId)}`);

export const isGroupStatusPage = (id: string) =>
  id === GROUP_PAGE || id.startsWith(`${GROUP_PAGE}-`);
export const isStatusPage = (id: string) => id === STATUS_PAGE_ID || isGroupStatusPage(id);

/** The group a page is of, by any session that is in it. Null once none is. */
export function groupOfPage(
  pageId: string,
  threads: Iterable<{ readonly group?: ThreadGroup | null | undefined }>,
  /** A tab from before pages named their group: that of the session it was opened at. */
  hostGroup: ThreadGroup | null,
): ThreadGroup | null {
  if (pageId === GROUP_PAGE) return hostGroup;
  const asked = new Set<string>();
  for (const { group } of threads) {
    if (!group || asked.has(group.id)) continue;
    if (groupStatusPageId(group.id) === pageId) return group;
    asked.add(group.id);
  }
  return null;
}
