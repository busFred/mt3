import { MAX_CHAT_LINE_WIDTH, MIN_CHAT_LINE_WIDTH } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { useState } from "react";

import { clampLineWidth, LINE_WIDTH_SAMPLE } from "~/components/chat/chatColumns";
import { useLayoutMode } from "~/hooks/useSettings";
import { observeResize } from "~/lib/observeResize";

import { useUpdateScopedSettings } from "~/components/settings/useScopedSettings";

import { SelectRow, SwitchRow, useSettingValue } from "../rows";
import { ColumnsButtonRow, ColumnsWhenNarrowRow, ShortestLineRow } from "../rows/ColumnsRows";
import { NumberControl, SelectControl } from "../ui/controls";
import { Page } from "../ui/Page";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

export default function LookChat() {
  const gt = useGT();
  const hasTabs = useLayoutMode() === "vscode";
  return (
    <Page id="look-chat">
      <Section id="chat-columns-section">
        <ColumnsRow />
        <SwitchRow id="chat-columns-fill" setting="chatColumnsFill" />
        <LineWidthRow />
        <ColumnsWhenNarrowRow />
        <ShortestLineRow />
        <ColumnsButtonRow />
      </Section>
      <Section id="chat-web-pages">
        <SelectRow
          id="html-preview-width"
          setting="htmlPreviewWidth"
          options={[
            { value: "chat", label: gt`Same as chat` },
            { value: "wide", label: gt`Wide` },
            { value: "full", label: gt({ context: "HTML preview width" })`Full` },
          ]}
        />
      </Section>
      <Section id="chat-messages">
        <SelectRow
          id="tool-call-visibility"
          setting="toolCallVisibility"
          options={[
            { value: "showAll", label: gt`Show all` },
            { value: "hideSuccessful", label: gt`Hide successful` },
            { value: "hideAll", label: gt`Hide all` },
            { value: "zen", label: gt`Final answers only` },
          ]}
        />
        {hasTabs ? (
          <SelectRow
            id="while-working"
            setting="whileWorking"
            options={[
              { value: "newest-message", label: gt`Newest message` },
              { value: "one-line", label: gt`One line` },
              { value: "everything", label: gt`Everything` },
            ]}
          />
        ) : null}
        <SwitchRow id="open-threads-at-last-user-message" setting="openThreadsAtLastUserMessage" />
        <SwitchRow id="justified-text" setting="justifiedText" />
        <SwitchRow id="math-rendering" setting="mathRenderingEnabled" />
        <SwitchRow id="pseudocode" setting="pseudocodeEnabled" />
        <SwitchRow id="figures-and-updates" setting="figuresAndUpdatesEnabled" />
        {hasTabs ? (
          <SelectRow
            id="update-page-click"
            setting="updatePageClick"
            options={[
              { value: "chat", label: gt`Beside the chat` },
              { value: "tab", label: gt`As tabs of their own` },
            ]}
          />
        ) : null}
        {hasTabs ? (
          <SelectRow
            id="unused-half-shade"
            setting="unusedHalfShade"
            options={[
              { value: "off", label: gt`Off` },
              { value: "light", label: gt({ context: "how dark" })`Light` },
              { value: "medium", label: gt({ context: "how dark" })`Medium` },
              { value: "strong", label: gt({ context: "how dark" })`Strong` },
            ]}
          />
        ) : null}
      </Section>
      <Section id="chat-message-box">
        <SelectRow
          id="effort-display"
          setting="effortDisplay"
          options={[
            { value: "label", label: gt`Name` },
            { value: "bars", label: gt({ context: "show effort as bars" })`Bars` },
          ]}
        />
      </Section>
      <Section id="chat-screen-reader">
        <SelectRow
          id="screen-reader-announcements"
          setting="screenReaderAnnouncements"
          options={[
            { value: "status", label: gt`Status` },
            { value: "messages", label: gt`Status and messages` },
            { value: "everything", label: gt`Everything` },
          ]}
        />
        <SwitchRow id="screen-reader-window-title" setting="screenReaderWindowTitle" />
      </Section>
    </Page>
  );
}

const COLUMN_CHOICES = [1, 2, 3, 4];

function ColumnsRow() {
  const gt = useGT();
  const { value: count } = useSettingValue("chatColumns");
  const { value: fit } = useSettingValue("chatColumnsFit");
  const update = useUpdateScopedSettings();
  const counts = COLUMN_CHOICES.includes(count) ? COLUMN_CHOICES : [...COLUMN_CHOICES, count];
  return (
    <Row
      id="chat-columns"
      control={
        <SelectControl
          value={fit ? "fit" : String(count)}
          options={[
            ...counts.map((choice) => ({ value: String(choice), label: String(choice) })),
            { value: "fit", label: gt`As many as fit` },
          ]}
          onChange={(choice) =>
            update(
              choice === "fit"
                ? { chatColumnsFit: true }
                : { chatColumns: Number(choice), chatColumnsFit: false },
            )
          }
        />
      }
    />
  );
}

function LineWidthRow() {
  const gt = useGT();
  const { value, set } = useSettingValue("chatLineWidth");
  const [standard, setStandard] = useState<number | null>(null);
  const measureStandard = (line: HTMLElement | null) => {
    const lane = line?.parentElement;
    if (!line || !lane) return;
    return observeResize([line, lane], () => {
      const letter = line.getBoundingClientRect().width / LINE_WIDTH_SAMPLE.length;
      if (letter > 0) setStandard(clampLineWidth(lane.getBoundingClientRect().width / letter));
    });
  };
  return (
    <Row
      id="chat-width"
      control={
        <>
          <span
            aria-hidden
            className="pointer-events-none invisible fixed start-0 top-0 h-0 w-(--chat-content-max-width) overflow-hidden"
          >
            <span ref={measureStandard} className="chat-text inline-block whitespace-pre text-sm">
              {LINE_WIDTH_SAMPLE}
            </span>
          </span>
          <NumberControl
            {...(standard === null ? {} : { placeholder: String(standard) })}
            value={value}
            min={MIN_CHAT_LINE_WIDTH}
            max={MAX_CHAT_LINE_WIDTH}
            unit={value === null ? gt`characters, the standard` : gt`characters`}
            onCommit={set}
            onClear={() => set(null)}
          />
        </>
      }
    />
  );
}
