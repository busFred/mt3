import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, MinusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { shortcutLabelForCommand } from "~/keybindings";
import { primaryServerKeybindingsAtom } from "~/state/server";

/** Folds the question to one row above the message, with what was answered so far. */
export function FoldQuestionButton({
  onFold,
  minus = false,
}: {
  readonly onFold: () => void;
  /** As in the question's large window, among the buttons at the end. */
  readonly minus?: boolean;
}) {
  const gt = useGT();
  const shortcut = useAtomValue(primaryServerKeybindingsAtom, (keybindings) =>
    shortcutLabelForCommand(keybindings, "composer.toggleQuestion"),
  );
  const label = minus ? gt`Fold to one line` : gt`Fold the question`;
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      aria-expanded="true"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      onClick={onFold}
    >
      {minus ? <MinusIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
    </Button>
  );
}

/** Asks first: going back keeps a question, and this takes it from the agent. */
export function DismissQuestionButton({
  disabled,
  onDismiss,
}: {
  readonly disabled: boolean;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="destructive"
        disabled={disabled}
        data-pending-user-input-dismiss
        aria-label={gt`Dismiss question`}
        title={gt`Dismiss question`}
        onClick={() => setAsking(true)}
      >
        <Trash2Icon aria-hidden className="hidden @max-[24rem]/composer-surface:block" />
        <span className="@max-[24rem]/composer-surface:hidden">
          <T context="verb, dismiss a question">Dismiss</T>
        </span>
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        {/* React hands a portal's events on to the card, which would hide or answer the question. */}
        <AlertDialogPopup
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Dismiss this question?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>The agent gets no answer.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T context="verb, keep the question open">Keep</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setAsking(false);
                onDismiss();
              }}
            >
              <T context="verb, dismiss a question">Dismiss</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
