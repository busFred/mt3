import { useLayoutMode } from "~/hooks/useSettings";

/** Send in the VS Code-like layout: the text color with the message box's color as its arrow. */
export const PLAIN_SEND_COLORS =
  "bg-foreground text-(--chat-composer-glass-surface) enabled:hover:bg-foreground/85 disabled:bg-foreground/12 disabled:text-muted-foreground";
export const PLAIN_SEND_CLASS = `flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none [&_svg]:pointer-events-none ${PLAIN_SEND_COLORS}`;
export const PLAIN_STOP_CLASS =
  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-foreground/25 bg-foreground/12 text-foreground outline-none hover:bg-foreground/20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-64 [&_svg]:pointer-events-none";

export const usePlainMessageActions = (): boolean => useLayoutMode() === "vscode";
