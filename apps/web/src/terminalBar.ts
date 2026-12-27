import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { createContext } from "react";

const TERMINAL_BARS = EnvironmentId.make("terminal-bars");

/**
 * Where the terminals at the bottom of a window are kept in the VS Code-like layout: with no chat,
 * as the bar stays while its tabs change. `paneWindowBar` has the names.
 */
export const terminalBarRef = (name: string): ScopedThreadRef =>
  scopeThreadRef(TERMINAL_BARS, ThreadId.make(name));

/** The bar's name; null for a thread's own drawer. */
export const terminalBarName = (ref: ScopedThreadRef): string | null =>
  ref.environmentId === TERMINAL_BARS ? ref.threadId : null;

/** The bar of the window something is drawn in. Null in the other layouts, which have drawers. */
export const TerminalBarContext = createContext<ScopedThreadRef | null>(null);
