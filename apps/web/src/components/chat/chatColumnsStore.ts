import { ChatColumns, ChatLineWidth } from "@t3tools/contracts/settings";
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
});
type ChatColumnsChoice = typeof ChatColumnsChoice.Type;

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
  const own = useChatColumnsStore(
    ({ choices }) => choices[chatKey] ?? (follows === null ? undefined : choices[follows]),
  );
  const columns = useClientSettings((settings) => settings.chatColumns);
  const fit = useClientSettings((settings) => settings.chatColumnsFit);
  const lineWidth = useClientSettings((settings) => settings.chatLineWidth);
  const minLineWidth = useClientSettings((settings) => settings.chatMinLineWidth);
  const whenNarrow = useClientSettings((settings) => settings.chatColumnsWhenNarrow);
  const fill = useClientSettings((settings) => settings.chatColumnsFill);
  const filledNow = useFilledColumnsStore((state) => state[chatKey] ?? null);
  const filled = fill || chatKey.startsWith(PAGE_KEY_PREFIX) ? filledNow : null;
  return { ...(own ?? { columns, fit, lineWidth }), minLineWidth, whenNarrow, filled };
}

export const useHasOwnChatColumns = (chatKey: string) =>
  useChatColumnsStore((state) => state.choices[chatKey] !== undefined);

/** Gives one chat its own columns, or none when they are what it `follows`. */
export function setOwnChatColumns(
  chatKey: string,
  choice: ChatColumnsChoice,
  follows: string | null = null,
) {
  const { [chatKey]: _, ...others } = useChatColumnsStore.getState().choices;
  const settings = getClientSettings();
  const followed = (follows === null ? undefined : others[follows]) ?? {
    columns: settings.chatColumns,
    fit: settings.chatColumnsFit,
    lineWidth: settings.chatLineWidth,
  };
  const same =
    choice.columns === followed.columns &&
    choice.fit === followed.fit &&
    choice.lineWidth === followed.lineWidth;
  saveChoices(
    same
      ? others
      : Object.fromEntries([
          ...Object.entries(others).slice(1 - MAX_SAVED_CHATS),
          [chatKey, choice] as const,
        ]),
  );
}

export function resetOwnChatColumns(chatKey: string) {
  const { [chatKey]: _, ...others } = useChatColumnsStore.getState().choices;
  saveChoices(others);
}

/** Changes the settings, and with them every chat, also those with columns of their own. */
export function setEveryChatColumns({ columns, fit, lineWidth }: ChatColumnsChoice) {
  const { choices } = useChatColumnsStore.getState();
  saveChoices(
    Object.fromEntries(Object.entries(choices).filter(([key]) => key.startsWith(PAGE_KEY_PREFIX))),
  );
  void updateClientSettings({
    chatColumns: columns,
    chatColumnsFit: fit,
    chatLineWidth: lineWidth,
  });
}
