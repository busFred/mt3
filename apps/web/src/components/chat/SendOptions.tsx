import { T, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useRef } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuShortcut, MenuTrigger } from "../ui/menu";
import { Popover } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { formatDraftTime, isAhead } from "./draftTime";
import { PLAIN_SEND_ARROW_CLASS } from "./plainMessageActions";
import { SendTimePopup } from "./SendTimePicker";
import type { ComposerDrafts } from "./useSessionDrafts";

/** The arrow right of Send: keep the message as a draft, or give it a time. */
export function SendOptions(props: {
  readonly drafts: ComposerDrafts;
  readonly hasMessage: boolean;
  readonly canSend: boolean;
  /** What Send does now: start a turn, wait for this one, or go into it. */
  readonly sends: "now" | "queue" | "steer";
  readonly enterSends: boolean;
  readonly saveShortcutLabel: string | null;
  readonly closeShortcutLabel: string | null;
  readonly onSend: () => void;
  readonly onSendAndClose: () => void;
  readonly onFocusComposer: () => void;
}) {
  const gt = useGT();
  const { drafts } = props;
  const arrow = useRef<HTMLButtonElement>(null);
  const now = new Date(`${useNowMinute()}Z`);
  const disabled = !props.hasMessage || drafts.isSaving;
  return (
    <>
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              ref={arrow}
              aria-label={gt`More ways to send`}
              disabled={disabled}
              render={<button type="button" className={PLAIN_SEND_ARROW_CLASS} />}
            />
          }
          label={gt`More ways to send`}
        >
          <ChevronDownIcon className="size-3.5" />
        </SharedTooltipTrigger>
        <MenuPopup side="top" align="end" className="min-w-60">
          <MenuItem disabled={!props.canSend} onClick={props.onSend}>
            {props.sends === "queue" ? (
              <T>Send after this turn</T>
            ) : props.sends === "steer" ? (
              <T>Send into the current turn</T>
            ) : (
              <T>Send</T>
            )}
            {props.enterSends ? <MenuShortcut>Enter</MenuShortcut> : null}
          </MenuItem>
          <MenuItem disabled={!props.canSend} onClick={props.onSendAndClose}>
            <T>Send and close the tab</T>
            {props.closeShortcutLabel ? (
              <MenuShortcut>{props.closeShortcutLabel}</MenuShortcut>
            ) : null}
          </MenuItem>
          <MenuItem onClick={() => void drafts.save()}>
            <T>Save as draft</T>
            {isAhead(drafts.keptSendAt, now) ? (
              <MenuItemDetail>
                {formatDraftTime(drafts.keptSendAt, drafts.timestampFormat)}
              </MenuItemDetail>
            ) : null}
            {props.saveShortcutLabel ? (
              <MenuShortcut>{props.saveShortcutLabel}</MenuShortcut>
            ) : null}
          </MenuItem>
          <MenuItem onClick={() => drafts.setPickingTime(true)}>
            <T>Send at a time…</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
      <Popover open={drafts.isPickingTime} onOpenChange={drafts.setPickingTime}>
        <SendTimePopup
          anchor={arrow}
          finalFocus={() => {
            props.onFocusComposer();
            return false;
          }}
          sendAt={drafts.keptSendAt}
          timestampFormat={drafts.timestampFormat}
          isSaving={drafts.isSaving}
          onSave={(sendAt) =>
            void drafts.save(sendAt).then((saved) => {
              if (saved) drafts.setPickingTime(false);
            })
          }
          onCancel={() => drafts.setPickingTime(false)}
        />
      </Popover>
    </>
  );
}
