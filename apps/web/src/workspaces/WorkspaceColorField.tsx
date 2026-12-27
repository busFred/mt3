import { WORKSPACE_COLORS, type WorkspaceColor } from "@t3tools/shared/workspaces";
import { T, msg, useGT, useMessages } from "gt-react";

import { cn } from "../lib/utils";

const COLORS = [
  { value: "teal", label: msg({ context: "color name" })`Teal` },
  { value: "plum", label: msg({ context: "color name" })`Plum` },
  { value: "clay", label: msg({ context: "color name" })`Clay` },
  { value: "olive", label: msg({ context: "color name" })`Olive` },
  { value: "slate", label: msg({ context: "color name" })`Slate` },
  { value: "rose", label: msg({ context: "color name" })`Rose` },
] as const satisfies ReadonlyArray<{ value: WorkspaceColor; label: unknown }>;

/** The color at the top of the workspace's window. `value` is a CSS color, `onChange` its name. */
export function WorkspaceColorField({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (color: WorkspaceColor) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <>
      <h3 className="mt-4 mb-1 text-sm font-medium">
        <T>Color</T>
      </h3>
      <div className="-mx-1.5 flex flex-wrap" role="group" aria-label={gt`Workspace color`}>
        {COLORS.map((color) => {
          const hex = WORKSPACE_COLORS[color.value];
          return (
            <button
              key={color.value}
              type="button"
              aria-label={m(color.label)}
              aria-pressed={value === hex}
              className="flex size-8 cursor-pointer items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:size-11 forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-solid forced-colors:aria-pressed:-outline-offset-2"
              onClick={() => onChange(color.value)}
            >
              <span
                className={cn(
                  "size-4 rounded-sm forced-color-adjust-none",
                  value === hex && "ring-2 ring-foreground/80 ring-offset-2 ring-offset-popover",
                )}
                style={{ backgroundColor: hex }}
              />
            </button>
          );
        })}
      </div>
    </>
  );
}
