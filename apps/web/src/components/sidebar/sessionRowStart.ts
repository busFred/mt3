/**
 * Where a session's row starts what it holds, from the level it is in. The middle of its arrow
 * stands over the line of its items, one level further in. The arrow is a strip that ends before
 * the title. "root" is a session beside the projects, whose title has more room before it.
 */
export const SESSION_ROW_START = {
  root: { arrow: "w-5 pe-px", title: "ps-6" },
  list: { arrow: "ms-0.75 w-4", title: "ps-4.75" },
} as const;

export type SessionRowPlace = keyof typeof SESSION_ROW_START;
