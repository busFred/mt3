import { useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

/** At the end of a section heading. */
export function RefreshModelsButton({
  isRefreshing,
  disabled = false,
  onClick,
}: {
  readonly isRefreshing: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-xs"
          variant="ghost-muted"
          className="ms-auto"
          aria-label={gt`Refresh models`}
          aria-busy={isRefreshing}
          disabled={isRefreshing || disabled}
          onClick={onClick}
        />
      }
      label={gt`Refresh models`}
    >
      <RefreshIcon refreshing={isRefreshing} />
    </SharedTooltipTrigger>
  );
}
