import { useLayoutMode } from "~/hooks/useSettings";

/** Send in the VS Code-like layout: the text color with the message box's color as its arrow. */
export const PLAIN_SEND_COLORS =
  "bg-foreground text-(--chat-composer-glass-surface) enabled:hover:bg-foreground/85 disabled:bg-foreground/12 disabled:text-muted-foreground";
export const PLAIN_SEND_CLASS = `flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none [&_svg]:pointer-events-none ${PLAIN_SEND_COLORS}`;
/** The arrow joined to the right of Send, with a thin line between the two. */
export const PLAIN_SEND_ARROW_CLASS = `flex h-7 w-5 shrink-0 cursor-pointer items-center justify-center rounded-e-lg border-(--chat-composer-glass-surface)/40 border-s outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none [&_svg]:pointer-events-none ${PLAIN_SEND_COLORS}`;
const PLAIN_STOP_COLORS =
  "border-foreground/25 bg-foreground/12 text-destructive-foreground hover:bg-foreground/20";
const PLAIN_STOP_ARMED_COLORS = "border-harm bg-harm text-white";
export const plainStopClass = (armed: boolean) =>
  `${armed ? PLAIN_STOP_ARMED_COLORS : PLAIN_STOP_COLORS} ${PLAIN_STOP_SHAPE}`;
const PLAIN_STOP_SHAPE =
  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-64 [&_svg]:pointer-events-none";

export const usePlainMessageActions = (): boolean => useLayoutMode() === "vscode";
