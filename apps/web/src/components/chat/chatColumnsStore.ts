import {
  ChatColumns,
  ChatColumnsWhenNarrow,
  ChatLineWidth,
  ChatMinLineWidth,
  type ClientSettings,
} from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import type { ChatColumnsRequest } from "./chatColumns";

const STORAGE_KEY = "t3code:chat-columns:v1";
const MAX_SAVED_CHATS = 200;

const ChatColumnsChoice = Schema.Struct({
  columns: ChatColumns,
  fit: Schema.Boolean,
  /** Null follows the chat width setting. */
  lineWidth: Schema.NullOr(ChatLineWidth),
  /** Missing where it is that of the settings, or of the chat it follows. */
  minLineWidth: Schema.optionalKey(ChatMinLineWidth),
  whenNarrow: Schema.optionalKey(ChatColumnsWhenNarrow),
});
type ChatColumnsChoice = typeof ChatColumnsChoice.Type;
type FullChoice = Required<ChatColumnsChoice>;

const settingsChoice = (settings: ClientSettings): FullChoice => ({
  columns: settings.chatColumns,
  fit: settings.chatColumnsFit,
  lineWidth: settings.chatLineWidth,
  minLineWidth: settings.chatMinLineWidth,
  whenNarrow: settings.chatColumnsWhenNarrow,
});

const SavedChoices = Schema.Record(Schema.String, ChatColumnsChoice);

/** Chats whose columns differ from the settings, by thread key, the last changed one last. */
const useChatColumnsStore = create<{
  readonly choices: Readonly<Record<string, ChatColumnsChoice>>;
}>(() => ({ choices: readLocalStorageValue(STORAGE_KEY, {}, SavedChoices) }));

function saveChoices(choices: Readonly<Record<string, ChatColumnsChoice>>) {
  useChatColumnsStore.setState({ choices });
  writeLocalStorageValue(STORAGE_KEY, choices, {}, SavedChoices);
}

/** How many columns each chat's content fills, for as long as the app runs. */
const useFilledColumnsStore = create<Readonly<Record<string, number>>>(() => ({}));

export const readFilledChatColumns = (chatKey: string) =>
  useFilledColumnsStore.getState()[chatKey] ?? null;

export function setFilledChatColumns(chatKey: string, count: number) {
  if (readFilledChatColumns(chatKey) !== count)
    useFilledColumnsStore.setState({ [chatKey]: count });
}

/** An update page or a file, which can have columns of its own like a chat. */
const PAGE_KEY_PREFIX = "page:";
export const pageColumnsKey = (kind: "update" | "file", key: string) =>
  `${PAGE_KEY_PREFIX}${kind}:${key}`;

/**
 * What the chat asks for: its own columns, else the settings. A page asks for its own, else for
 * those of the chat it `follows`, and it always shows only the columns it fills.
 */
export function useChatColumnsRequest(
  chatKey: string,
  follows: string | null = null,
): ChatColumnsRequest {
  const own = useChatColumnsStore(({ choices }) => choices[chatKey]);
  const followed = useChatColumnsStore(({ choices }) =>
    follows === null ? undefined : choices[follows],
  );
  const choice = useClientSettings(settingsChoice);
  const fill = useClientSettings((settings) => settings.chatColumnsFill);
  const filledNow = useFilledColumnsStore((state) => state[chatKey] ?? null);
  const filled = fill || chatKey.startsWith(PAGE_KEY_PREFIX) ? filledNow : null;
  return { ...choice, ...followed, ...own, filled };
}

export const useHasOwnChatColumns = (chatKey: string) =>
  useChatColumnsStore((state) => state.choices[chatKey] !== undefined);

/** Gives one chat its own columns, or none when they are what it `follows`. */
export function setOwnChatColumns(
  chatKey: string,
  choice: FullChoice,
  follows: string | null = null,
) {
  const { [chatKey]: _, ...others } = useChatColumnsStore.getState().choices;
  const followed: FullChoice = {
    ...settingsChoice(getClientSettings()),
    ...(follows === null ? undefined : others[follows]),
  };
  const { minLineWidth, whenNarrow, ...own } = choice;
  const kept: ChatColumnsChoice = {
    ...own,
    ...(minLineWidth === followed.minLineWidth ? {} : { minLineWidth }),
    ...(whenNarrow === followed.whenNarrow ? {} : { whenNarrow }),
  };
  const same =
    choice.columns === followed.columns &&
    choice.fit === followed.fit &&
    choice.lineWidth === followed.lineWidth &&
    kept.minLineWidth === undefined &&
    kept.whenNarrow === undefined;
  saveChoices(
    same
      ? others
      : Object.fromEntries([
          ...Object.entries(others).slice(1 - MAX_SAVED_CHATS),
          [chatKey, kept] as const,
        ]),
  );
}

export function resetOwnChatColumns(chatKey: string) {
  const { [chatKey]: _, ...others } = useChatColumnsStore.getState().choices;
  saveChoices(others);
}

/** Changes the settings, and with them every chat, also those with columns of their own. */
export function setEveryChatColumns(choice: FullChoice) {
  const { choices } = useChatColumnsStore.getState();
  saveChoices(
    Object.fromEntries(Object.entries(choices).filter(([key]) => key.startsWith(PAGE_KEY_PREFIX))),
  );
  void updateClientSettings({
    chatColumns: choice.columns,
    chatColumnsFit: choice.fit,
    chatLineWidth: choice.lineWidth,
    chatMinLineWidth: choice.minLineWidth,
    chatColumnsWhenNarrow: choice.whenNarrow,
  });
}
