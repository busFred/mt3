import { formatComposerModelMention } from "@t3tools/client-runtime/composer-model-mentions";
import { formatInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import type {
  EnvironmentContextRecord,
  ThreadContextRecord,
} from "@t3tools/contracts/composerContext";
import {
  environmentContextRecord,
  machineFileContextRecord,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { joinedPath } from "@t3tools/shared/path";
import { type ReactNode, type RefObject, useId, useLayoutEffect, useState } from "react";

import {
  type ComposerTrigger,
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  isComposerMenuShown,
  isPathSuggestionCurrent,
  replaceTextRange,
} from "../../composer-logic";
import { mentionTabBeside } from "./MentionFilterRow";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  environmentContextReference,
  threadContextReference,
} from "../../lib/composerContextRecords";
import { readThreadShell } from "../../state/entities";
import { Popover, PopoverPopup } from "../ui/popover";
import {
  ComposerCommandMenu,
  type ComposerCommandItem,
  composerSuggestionOptionId,
} from "./ComposerCommandMenu";
import { composerFloatingLayerProps } from "./composerEventScope";
import { resolveComposerMenuActiveItemId } from "./composerMenuHighlight";
import { wordsThatFit } from "./LabelWords";
import { type MentionablePicture, useComposerMenuItems } from "./useComposerMenuItems";
import { useComposerTriggerState } from "./useComposerTriggerState";

/** What the message box lends a smaller text of the same message for its @ list. */
export interface NoteMentionTools {
  readonly search: Omit<Parameters<typeof useComposerMenuItems>[0], "composerTrigger" | "pictures">;
  readonly readPictures: (text: string) => ReadonlyArray<MentionablePicture>;
  readonly addRecord: (record: ThreadContextRecord | EnvironmentContextRecord) => void;
  readonly resolvedTheme: "light" | "dark";
}

interface Mention {
  /** As the text stores it, which shows as a chip. */
  readonly chip: string;
  /** For a text of plain words, where nothing can carry an address. */
  readonly words: string;
  readonly record?: ThreadContextRecord | EnvironmentContextRecord;
}

function mentionOf(
  item: ComposerCommandItem,
  pictures: ReadonlyArray<MentionablePicture>,
): Mention | null {
  switch (item.type) {
    case "path": {
      if (!item.onMachine) {
        return { chip: serializeComposerFileLink(item.path), words: `@${item.path}` };
      }
      const { environmentId, cwd, label: machine } = item.onMachine;
      const record = machineFileContextRecord(environmentId, {
        cwd,
        path: item.path,
        kind: item.pathKind,
        machine,
      });
      return {
        chip: formatInlineContextReference(environmentContextReference(record)),
        words: `${joinedPath(cwd, item.path)} (${machine})`,
        record,
      };
    }
    case "picture": {
      const number = pictures.find(
        ({ reference }) => reference.contextId === item.reference.contextId,
      )?.number;
      return {
        chip: formatInlineContextReference(item.reference),
        words: number === undefined ? `"${item.reference.label}"` : `picture ${number}`,
      };
    }
    case "thread": {
      const shell = readThreadShell(item.thread);
      if (!shell) return null;
      const record = threadContextRecord(item.thread, shell.title);
      return {
        chip: formatInlineContextReference(threadContextReference(record)),
        words: `session "${record.label}"`,
        record,
      };
    }
    case "environment": {
      const record = environmentContextRecord(item.environmentId, item.label);
      return {
        chip: formatInlineContextReference(environmentContextReference(record)),
        words: `machine "${record.label}"`,
        record,
      };
    }
    case "model":
      return { chip: formatComposerModelMention(item.instanceId, item.model), words: item.label };
    default:
      return null;
  }
}

/** The @ list of a smaller text of the message, such as the comment on a quote. */
export function useNoteMentions({
  tools,
  text,
  wordsLimit,
  anchorRef,
  apply,
  focus,
}: {
  tools: NoteMentionTools;
  text: string;
  /** The text is plain and this long at most: a mention becomes words and carries no address. */
  wordsLimit?: number;
  anchorRef: RefObject<HTMLElement | null>;
  /** Sets the text and puts the caret in it. */
  apply: (text: string, cursor: number) => void;
  focus: () => void;
}) {
  const listId = useId();
  const [highlighted, setHighlighted] = useState<{ id: string | null; key: string | null }>({
    id: null,
    key: null,
  });
  const state = useComposerTriggerState(() => null);
  const trigger = state.trigger?.kind === "path" ? state.trigger : null;
  const pictures = trigger === null ? [] : tools.readPictures(text);
  const found = useComposerMenuItems({ ...tools.search, composerTrigger: trigger, pictures });
  // Fetching a project onto this machine rewrites the message box itself.
  const items = found.items.filter((item) => item.type !== "path" || !item.elsewhere);
  const { settledTrigger } = found;
  const { settleTrigger, dismissTrigger } = state;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- search results from the server decide whether text typed past a space is still a name
  useLayoutEffect(() => {
    if (settledTrigger !== trigger) settleTrigger(trigger, settledTrigger);
  });

  const isOpen = isComposerMenuShown(trigger, items.length);
  const searchKey = trigger && trigger.query.trim().toLowerCase();
  const activeId = resolveComposerMenuActiveItemId({
    items,
    highlightedItemId: highlighted.id,
    currentSearchKey: searchKey,
    highlightedSearchKey: highlighted.key,
  });
  const highlight = useStableCallback((id: string | null) =>
    setHighlighted({ id, key: searchKey }),
  );

  const insert = (at: ComposerTrigger, replacement: string) => {
    const end = extendReplacementRangeForTrailingSpace(text, at.rangeEnd, replacement);
    const kept = text.length - (end - at.rangeStart);
    const added =
      wordsLimit === undefined ? replacement : wordsThatFit(replacement, kept, wordsLimit);
    const next = replaceTextRange(text, at.rangeStart, end, added);
    apply(next.text, next.cursor);
    state.setTrigger(detectComposerTrigger(next.text, next.cursor));
    setHighlighted({ id: null, key: null });
  };
  const ask = useStableCallback((query: string) => {
    if (trigger) insert(trigger, `@${query}`);
  });
  const select = useStableCallback((item: ComposerCommandItem) => {
    if (item.type === "search-all") {
      item.run();
      return;
    }
    if (item.type === "filter") {
      ask(item.query);
      return;
    }
    if (trigger === null) return;
    if (item.type === "path") {
      const { environmentId, cwd } = item.onMachine ?? {
        environmentId: tools.search.environmentId,
        cwd: tools.search.gitCwd,
      };
      if (!isPathSuggestionCurrent(item.searchTarget, trigger, environmentId, cwd)) return;
    }
    const mention = mentionOf(item, pictures);
    if (!mention) return;
    // An answer to an agent's question carries no machines.
    const asWords =
      wordsLimit !== undefined ||
      (item.type === "path" && item.onMachine && tools.search.answersQuestion);
    if (mention.record && !asWords) tools.addRecord(mention.record);
    insert(trigger, `${asWords ? mention.words : mention.chip} `);
  });
  const dismiss = useStableCallback(() => dismissTrigger(trigger));
  const refocus = useStableCallback(focus);

  const onKey = (key: string, event: KeyboardEvent): boolean => {
    if (!isOpen || event.isComposing || event.keyCode === 229) return false;
    if (key === "Escape") {
      dismiss();
      return true;
    }
    if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
    const active = items.findIndex(({ id }) => id === activeId);
    if ((key === "ArrowDown" || key === "ArrowUp") && items.length > 0) {
      const step = key === "ArrowDown" ? 1 : -1;
      highlight(items[(active + step + items.length) % items.length]?.id ?? null);
      return true;
    }
    if ((key === "ArrowLeft" || key === "ArrowRight") && found.mentionFilterRow) {
      ask(mentionTabBeside(found.mentionFilterRow, key === "ArrowRight" ? 1 : -1));
      return true;
    }
    const item = items[active];
    if ((key !== "Enter" && key !== "Tab") || !item) return false;
    select(item);
    return true;
  };

  const menu: ReactNode = (
    <Popover open={isOpen} onOpenChange={(open) => (open ? undefined : dismiss())}>
      <PopoverPopup
        {...composerFloatingLayerProps}
        anchor={anchorRef}
        align="start"
        padding="none"
        variant="bare"
        className="w-[max(20rem,var(--anchor-width))] max-w-[calc(100vw-2rem)]"
        initialFocus={false}
        finalFocus={false}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <ComposerCommandMenu
          detached
          composerFormRef={anchorRef}
          listId={listId}
          items={items}
          resolvedTheme={tools.resolvedTheme}
          isLoading={found.isLoading}
          triggerKind="path"
          emptyStateText={found.emptyState}
          activeItemId={activeId}
          onHighlightedItemChange={highlight}
          onSelect={select}
          onDismiss={dismiss}
          mentionFilter={found.mentionFilterRow}
          onMentionQuery={ask}
          onRefocus={refocus}
        />
      </PopoverPopup>
    </Popover>
  );
  const listProps = isOpen
    ? {
        suggestionListId: listId,
        activeSuggestionId: activeId ? composerSuggestionOptionId(listId, activeId) : undefined,
      }
    : null;

  return {
    menu,
    listProps,
    isOpen,
    onKey,
    /** After an edit (`edited`) or a move of the caret, both in the stored text. */
    follow: (next: string, cursor: number, edited: boolean, suppressed = false) =>
      (edited ? state.editTrigger : state.followCaret)(next, cursor, suppressed),
  };
}

export type NoteMentions = ReturnType<typeof useNoteMentions>;
