import { useGT } from "gt-react";
import {
  ArrowUpCircleIcon,
  CheckIcon,
  GiftIcon,
  type LucideIcon,
  PlugIcon,
  TriangleAlertIcon,
  UnplugIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { NoticeKind } from "./noticeStore";

export const NOTICE_ICONS: Record<NoticeKind, LucideIcon> = {
  update: ArrowUpCircleIcon,
  trouble: TriangleAlertIcon,
  tools: PlugIcon,
  gift: GiftIcon,
  offline: UnplugIcon,
  back: CheckIcon,
};

const ICON_COLORS: Partial<Record<NoticeKind, string>> = {
  update: "text-success-foreground",
  trouble: "text-warning-foreground",
  tools: "text-warning-foreground",
  offline: "text-warning-foreground",
};

export function NoticeRow({
  kind,
  title,
  detail,
  action,
  onDismiss,
  children,
}: {
  readonly kind: NoticeKind;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly action?: ReactNode;
  readonly onDismiss: () => void;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const Icon = NOTICE_ICONS[kind];
  return (
    <li className="flex items-start gap-2.5 border-t border-border px-3 py-2.5 first:border-t-0">
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", ICON_COLORS[kind])} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium wrap-anywhere">{title}</p>
        {detail ? (
          <p className="mt-0.5 text-xs whitespace-pre-line text-muted-foreground wrap-anywhere">
            {detail}
          </p>
        ) : null}
        {children ? <div className="mt-1.5">{children}</div> : null}
        {/* Below the text, so it never stands beside Dismiss. */}
        {action ? <div className="mt-1.5 flex">{action}</div> : null}
      </div>
      <SharedTooltipTrigger
        label={gt`Dismiss`}
        render={
          <Button
            size="icon-micro"
            variant="ghost-muted"
            data-dismiss-notice=""
            aria-label={gt`Dismiss`}
            onClick={(event) => {
              const list = event.currentTarget.closest("[data-notices]");
              const buttons = [
                ...(list?.querySelectorAll<HTMLElement>("[data-dismiss-notice]") ?? []),
              ];
              const index = buttons.indexOf(event.currentTarget);
              flushSync(onDismiss);
              const next =
                buttons[index + 1] ??
                buttons[index - 1] ??
                list?.querySelector<HTMLElement>("[data-dismissed-fold]");
              next?.focus({ preventScroll: true });
            }}
          />
        }
      >
        <XIcon />
      </SharedTooltipTrigger>
    </li>
  );
}
