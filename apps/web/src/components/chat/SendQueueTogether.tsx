import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { QueuedSendChoice } from "@t3tools/contracts/orchestrationV2";
import type { JoinQueuedMessages } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { Button } from "../ui/button";
import { Group, GroupSeparator } from "../ui/group";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useJoinQueuedMessages } from "./useJoinQueuedMessages";

/** Sends the waiting messages as one now, and behind the arrow says how they go out by themselves. */
export function SendQueueTogether(props: {
  readonly choices: ReadonlyArray<QueuedSendChoice>;
  readonly hint: string;
  readonly disabled: boolean;
  readonly onSend: (choice: QueuedSendChoice) => void;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const labels: Record<QueuedSendChoice, string> = {
    all: gt`Send all`,
    mine: gt`Send mine`,
    agents: gt`Send agents'`,
  };
  return (
    <Group aria-label={labels.all}>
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
      <GroupSeparator />
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button size="icon-xs" variant="outline" aria-label={gt`More ways to send`} />
              }
            />
          }
          label={gt`More ways to send`}
        >
          <ChevronDownIcon />
        </SharedTooltipTrigger>
        <MenuPopup side="top" align="end" width="content">
          {props.choices.map((choice) => (
            <MenuItem key={choice} disabled={props.disabled} onClick={() => props.onSend(choice)}>
              {labels[choice]}
            </MenuItem>
          ))}
          <WhenReadyChoices environmentId={props.environmentId} />
        </MenuPopup>
      </Menu>
    </Group>
  );
}

/** Mounted with the open menu, so the queue itself follows no settings. */
function WhenReadyChoices({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const join = useJoinQueuedMessages(environmentId);
  if (join === null) return null;
  const joins: ReadonlyArray<{
    readonly value: JoinQueuedMessages;
    readonly label: string;
    readonly hint: string;
  }> = [
    {
      value: "one-by-one",
      label: gt`One by one`,
      hint: gt`Each of your messages gets its own turn`,
    },
    {
      value: "mine",
      label: gt`Mine as one`,
      hint: gt`Your waiting messages go out together, agents' messages in their own turn`,
    },
    {
      value: "all",
      label: gt`All as one`,
      hint: gt`Your messages, agents' messages and results go out together, each with its author`,
    },
  ];
  return (
    <>
      <MenuSeparator />
      <MenuGroup>
        <MenuGroupLabel variant="heading">{gt`When the agent is ready`}</MenuGroupLabel>
        <MenuRadioGroup
          value={join.value}
          disabled={!join.canChange}
          onValueChange={(value: JoinQueuedMessages) => join.set(value)}
        >
          {joins.map(({ value, label, hint }) => (
            <SharedTooltipTrigger
              key={value}
              render={
                <MenuRadioItem
                  value={value}
                  variant="tick"
                  className="data-disabled:pointer-events-auto"
                />
              }
              label={
                join.managedBy === undefined
                  ? hint
                  : gt`Managed by ${{ organization: join.managedBy }}.`
              }
              side="left"
            >
              {label}
            </SharedTooltipTrigger>
          ))}
        </MenuRadioGroup>
      </MenuGroup>
    </>
  );
}
