import type { UnusedHalfShade } from "@t3tools/contracts/settings";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";

// A dark theme darkens in its text what a light one darkens in its ground. Above 38 % the usual
// #ccc on #1f1f1f falls below a contrast of 4.5.
const SHADE = {
  off: "hidden",
  light: "opacity-20",
  medium: "opacity-32",
  strong: "opacity-45 dark:opacity-38",
} satisfies Record<UnusedHalfShade, string>;

/**
 * Darkens the part it is the last child of: the chat, or the side chat beside it, that is not in
 * use. As the last one it lies over all of that part, and menus and drop marks lie over it.
 * `className` stretches it over that part's own border.
 */
export function UnusedHalfLayer({ className }: { readonly className?: string }) {
  const shade = useClientSettings((settings) => settings.unusedHalfShade);
  return (
    <div
      aria-hidden
      data-unused-half={shade}
      className={cn("pointer-events-none absolute inset-0 z-40 bg-black", SHADE[shade], className)}
    />
  );
}
