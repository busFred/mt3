import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { SessionUpdateId, SessionUpdateSectionId } from "@t3tools/contracts/sessionUpdates";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { hostedSegment } from "./threadLinks.ts";

export const UPDATE_LINK_PROTOCOL = "t3-update";

const PREFIX = `${UPDATE_LINK_PROTOCOL}://v1/`;

export interface UpdateLink {
  readonly environmentId: EnvironmentId;
  /** The session that keeps the page. */
  readonly threadId: ThreadId;
  readonly pageId: SessionUpdateId;
}

const decodeLink = Schema.decodeUnknownOption(
  Schema.Struct({ environmentId: EnvironmentId, threadId: ThreadId, pageId: SessionUpdateId }),
);

/**
 * The address of an update page, for a Markdown link. It has a protocol of its own because readers
 * of `t3-thread://`, the phone apps among them, take all that follows the environment as a thread id.
 */
export const updateLinkHref = ({ environmentId, threadId, pageId }: UpdateLink): string =>
  PREFIX + [environmentId, threadId, pageId].map(hostedSegment).join("/");

/** The address as a Markdown link that shows `label`. */
export const formatUpdateLink = (link: UpdateLink, label: string): string =>
  `[${label.replace(/[[\]\\*_`~<&]/g, "\\$&")}](${updateLinkHref(link)})`;

export function parseUpdateLinkHref(href: string): UpdateLink | null {
  if (!href.startsWith(PREFIX)) return null;
  const segments = href.slice(PREFIX.length).split("/");
  if (segments.length !== 3) return null;
  try {
    const [environmentId, threadId, pageId] = segments.map(decodeURIComponent);
    return Option.getOrNull(decodeLink({ environmentId, threadId, pageId }));
  } catch {
    return null;
  }
}

/** Words of an update page, as a file quote whose section says where they stand. */
export interface UpdateCitationPlace {
  readonly link: UpdateLink;
  /** Null for words above the first section. */
  readonly sectionId: SessionUpdateSectionId | null;
  /** What stands around the words, to find them again. */
  readonly prefix: string;
  readonly suffix: string;
}

export const UPDATE_CITATION_VERSION_PREFIX = "Version of ";
const FILE_PREFIX = "file:";

export const updateCitationSectionId = (place: UpdateCitationPlace): string =>
  `${FILE_PREFIX}${updateLinkHref(place.link)}#${new URLSearchParams({
    section: place.sectionId ?? "",
    prefix: place.prefix,
    suffix: place.suffix,
  })}`;

export function parseUpdateCitationSectionId(sectionId: string): UpdateCitationPlace | null {
  if (!sectionId.startsWith(FILE_PREFIX + PREFIX)) return null;
  const at = sectionId.indexOf("#");
  const link = parseUpdateLinkHref(sectionId.slice(FILE_PREFIX.length, at));
  if (at < 0 || link === null) return null;
  const place = new URLSearchParams(sectionId.slice(at + 1));
  const section = place.get("section")?.trim();
  return {
    link,
    sectionId: section ? SessionUpdateSectionId.make(section) : null,
    prefix: place.get("prefix") ?? "",
    suffix: place.get("suffix") ?? "",
  };
}
