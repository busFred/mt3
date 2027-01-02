import { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";

/**
 * A Status page has a tab like an update page, under an id that no update page gets: the server
 * names those itself. So an older app that finds such a tab only says that the page does not exist.
 */
export const STATUS_PAGE_ID = SessionUpdateId.make("status");
/** Of the group that the tab's session is in. */
export const GROUP_STATUS_PAGE_ID = SessionUpdateId.make("status-group");

export const isStatusPage = (id: string) => id === STATUS_PAGE_ID || id === GROUP_STATUS_PAGE_ID;
