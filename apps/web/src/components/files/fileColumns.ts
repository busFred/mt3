import type { CSSProperties } from "react";

import type { PageColumnsView } from "~/components/pageColumns/usePageColumns";

/** `px-6` of rendered Markdown, on each side. */
const LANE_PADDING_PX = 24;

/** The lane of a Markdown file in one column. */
export const FILE_LANE = {
  laneClassName: "w-4xl px-6 text-sm",
  sidePadding: LANE_PADDING_PX,
  keepsLane: true,
} as const;

/** On what holds the text. */
export const FILE_FLOW_CLASS = "ms-(--file-lane-start) w-(--file-lane-width)";

/** Variables, because the list of a long file does not render its rows anew for another width. */
export function fileLaneStyle({ lane, lineWidth }: PageColumnsView): CSSProperties {
  const width = lane?.width ?? lineWidth;
  return {
    "--file-lane": width === null ? "var(--container-4xl)" : `${width + 2 * LANE_PADDING_PX}px`,
    ...(lane && {
      "--file-lane-start": `${lane.start}px`,
      "--file-lane-width": "var(--file-lane)",
    }),
  } as CSSProperties;
}
