import { useGT } from "gt-react";

import { isMacPlatform } from "~/lib/utils";

import { EverywhereRow } from "../everywhere/EverywhereRow";
import { NumberRow, SelectRow, SwitchRow, useSettingValue } from "../rows";
import { Page } from "../ui/Page";
import { Section } from "../ui/Section";

export default function SessionsSendingMessages() {
  const gt = useGT();
  const modifier = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  return (
    <Page id="sessions-messages">
      <Section id="messages-while-working">
        <SelectRow
          id="follow-up-behavior"
          setting="followUpBehavior"
          options={[
            { value: "queue", label: gt`Queue` },
            { value: "steer", label: gt`Steer` },
          ]}
        />
        <SwitchRow id="batch-queued-agent-messages" setting="batchQueuedAgentMessages" />
        <SelectRow
          id="join-queued-messages"
          setting="joinQueuedMessages"
          options={[
            { value: "one-by-one", label: gt`One by one` },
            { value: "mine", label: gt`Mine as one` },
            { value: "all", label: gt`All as one` },
          ]}
        />
        <SwitchRow id="hold-agent-messages" setting="holdAgentMessages" />
        <NumberRow
          id="later-message-hold"
          setting="laterMessageHoldMinutes"
          unit={gt`minutes`}
          min={1}
          max={60}
        />
        <NumberRow
          id="subagent-result-hold"
          setting="subagentResultHoldMinutes"
          unit={gt`minutes`}
          min={0}
          max={60}
        />
      </Section>
      <Section id="messages-box">
        <SelectRow
          id="send-shortcut"
          setting="sendShortcut"
          options={[
            { value: "enter", label: gt`Enter` },
            { value: "mod-enter", label: gt`${{ modifier }}+Enter` },
            { value: "mod-enter-multiline", label: gt`Enter, if only one line` },
          ]}
        />
        <SwitchRow id="composer-rich-text" setting="composerRichTextEnabled" />
        <SwitchRow id="composer-formatting-buttons" setting="composerFormattingButtons" />
        <SwitchRow id="composer-list-assist" setting="composerListAssist" />
        <SwitchRow id="composer-describe-pictures" setting="composerDescribePictures" />
        <CutTakesRows />
        <SwitchRow id="skills-in-slash-menu" setting="showSkillsInSlashMenu" />
        <SwitchRow id="stop-second-click" setting="stopNeedsSecondClick" />
        <EverywhereRow id="resize-image-attachments" />
      </Section>
      <Section id="messages-answers">
        <SelectRow
          id="response-streaming"
          setting="responseStreamingMode"
          options={[
            { value: "paragraph", label: gt`Paragraph` },
            { value: "turn", label: gt`Whole turn` },
          ]}
        />
        <SelectRow
          id="question-opens-as"
          setting="questionOpensAs"
          options={[
            { value: "row", label: gt`One line` },
            { value: "card", label: gt`Card` },
            { value: "window", label: gt`Window` },
          ]}
        />
        <SwitchRow id="remind-unasked-questions" setting="remindUnaskedQuestions" />
        <SwitchRow id="prompt-suggestions" setting="promptSuggestionsEnabled" />
      </Section>
    </Page>
  );
}

function CutTakesRows() {
  const { value, mixed } = useSettingValue("composerCutTakesAttachments");
  return (
    <>
      <SwitchRow id="composer-cut-takes-attachments" setting="composerCutTakesAttachments" />
      {value || mixed ? (
        <>
          <EverywhereRow id="composer-cut-takes-named-pictures" />
          <EverywhereRow id="composer-cut-takes-unnamed-pictures" />
          <SwitchRow id="composer-cut-takes-files" setting="composerCutTakesFiles" />
          <SwitchRow id="composer-cut-takes-videos" setting="composerCutTakesVideos" />
          <SwitchRow id="composer-cut-takes-links" setting="composerCutTakesLinks" />
        </>
      ) : null}
    </>
  );
}
