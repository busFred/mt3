import {
  HIGHEST_CHAT_MIN_LINE_WIDTH,
  LOWEST_CHAT_MIN_LINE_WIDTH,
} from "@t3tools/contracts/settings";
import { useGT } from "gt-react";

import { NumberRow, SelectRow, useSettingValue } from "../rows";

export function ColumnsWhenNarrowRow() {
  const gt = useGT();
  return (
    <SelectRow
      id="chat-columns-narrow"
      setting="chatColumnsWhenNarrow"
      options={[
        { value: "keep", label: gt`Keep my columns` },
        { value: "one", label: gt`Go to 1 column` },
        { value: "fewer", label: gt`Reduce by 1 column` },
      ]}
    />
  );
}

/** Only for a chat that gives up columns, so it is not there while the chat keeps them. */
export function ShortestLineRow() {
  const gt = useGT();
  const { value: whenNarrow } = useSettingValue("chatColumnsWhenNarrow");
  if (whenNarrow === "keep") return null;
  return (
    <NumberRow
      id="chat-columns-min-width"
      setting="chatMinLineWidth"
      unit={gt`characters`}
      min={LOWEST_CHAT_MIN_LINE_WIDTH}
      max={HIGHEST_CHAT_MIN_LINE_WIDTH}
    />
  );
}

export function ColumnsButtonRow() {
  const gt = useGT();
  return (
    <SelectRow
      id="chat-columns-button"
      setting="chatColumnsButtonScope"
      options={[
        { value: "tab", label: gt`Only that tab` },
        { value: "every", label: gt`Every chat` },
      ]}
    />
  );
}
