import type { QueuedSendChoice } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { Button } from "../ui/button";
import { Group, GroupSeparator } from "../ui/group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Sends the waiting messages as one: all of them, or, behind the arrow, one kind. */
export function SendQueueTogether(props: {
  readonly choices: ReadonlyArray<QueuedSendChoice>;
  readonly hint: string;
  readonly disabled: boolean;
  readonly onSend: (choice: QueuedSendChoice) => void;
}) {
  const gt = useGT();
  const labels: Record<QueuedSendChoice, string> = {
    all: gt`Send all`,
    mine: gt`Send mine`,
    agents: gt`Send agents'`,
  };
  const sendAll = (
    <SharedTooltipTrigger
      render={
        <Button
          size="xs"
          variant="outline"
          // Not `disabled`, which would hide the hint that says why.
          aria-disabled={props.disabled || undefined}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!props.disabled) props.onSend("all");
          }}
        />
      }
      label={props.hint}
    >
      {labels.all}
    </SharedTooltipTrigger>
  );
  if (props.choices.length < 2) return sendAll;
  return (
    <Group aria-label={labels.all}>
      {sendAll}
      <GroupSeparator />
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              disabled={props.disabled}
              render={<Button size="icon-xs" variant="outline" aria-label={gt`Choose whose`} />}
            />
          }
          label={gt`Choose whose`}
        >
          <ChevronDownIcon />
        </SharedTooltipTrigger>
        <MenuPopup side="top" align="end" width="content">
          {props.choices.map((choice) => (
            <MenuItem key={choice} onClick={() => props.onSend(choice)}>
              {labels[choice]}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    </Group>
  );
}
