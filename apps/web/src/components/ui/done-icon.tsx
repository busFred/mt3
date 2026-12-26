import { CheckIcon, CircleCheckIcon, type LucideIcon, type LucideProps } from "lucide-react";

import { useLayoutMode } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";

/** The color in the other layout. This one is always the same dark green. */
const PLAIN_TONES = {
  success: "text-success",
  strong: "text-success-foreground",
  inherit: "",
};

type DoneIconProps = Omit<LucideProps, "ref"> & { readonly tone?: keyof typeof PLAIN_TONES };

/**
 * A check that means "done", such as a finished subagent or a passed check. The VS Code-like layout
 * fills it, so a small one stays easy to see. A tick for a choice or a copy is a `CheckIcon`.
 */
export function DoneIcon(props: DoneIconProps) {
  return <FilledCheck plain={CheckIcon} {...props} />;
}

/** The same mark where the other layout has a check in a circle. */
export function CircleDoneIcon(props: DoneIconProps) {
  return <FilledCheck plain={CircleCheckIcon} {...props} />;
}

function FilledCheck({
  plain: Plain,
  tone = "success",
  className,
  strokeWidth,
  ...props
}: DoneIconProps & { readonly plain: LucideIcon }) {
  if (useLayoutMode() !== "vscode")
    return (
      <Plain
        {...props}
        className={cn(PLAIN_TONES[tone], className)}
        {...(strokeWidth === undefined ? {} : { strokeWidth })}
      />
    );
  return (
    <svg
      viewBox="0 0 16 16"
      width={16}
      height={16}
      fill="none"
      aria-hidden={props["aria-label"] === undefined}
      {...props}
      className={cn("shrink-0", className)}
    >
      <circle cx={8} cy={8} r={8} className="fill-done" />
      <path
        d="M4.6 8.4 7 10.7l4.4-5"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-white dark:stroke-black"
      />
    </svg>
  );
}
