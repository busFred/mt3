import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ComponentProps, type ReactNode, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { noteQuestionOption, pickQuestionOption, typedAnswerText } from "../../pendingUserInput";
import type { PendingUserInput } from "../../session-logic";
import { cardSlack } from "./cardRoom";
import type { ChatComposerHandle } from "./ChatComposer";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useQuestionWindows } from "~/questionAttachments";
import { type OptionNoteTools, OptionNoteToolsContext } from "./OptionNoteBox";
import { useChatShortcuts } from "./useChatShortcuts";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("question-shortcuts"),
  createdAt: "2026-10-31T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live",
  questions: [
    {
      id: "question",
      header: "Rollout",
      question: "How should this ship?",
      options: [{ label: "Incremental", description: "One module at a time" }],
      multiSelect: true,
    },
  ],
};

function panel(
  onToggleOption: (questionId: string, optionValue: string) => void,
  answers: ComponentProps<typeof ComposerPendingUserInputPanel>["answers"] = {},
  activeRequestId: RuntimeRequestId | null = prompt.requestId,
  onNoteOption: ComponentProps<typeof ComposerPendingUserInputPanel>["onNoteOption"] = () => {},
  shown: PendingUserInput = prompt,
) {
  return (
    <ComposerPendingUserInputPanel
      pendingUserInputs={[shown]}
      activeRequestId={activeRequestId}
      onToggle={() => {}}
      cwd={undefined}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={answers}
      questionIndex={0}
      onToggleOption={onToggleOption}
      onNoteOption={onNoteOption}
      onDismiss={vi.fn()}
      onCite={vi.fn(() => true)}
      onPasteOutside={vi.fn(() => false)}
      onShowQuestion={vi.fn()}
      onAnswerSlot={vi.fn()}
      onFocusAnswer={vi.fn()}
    />
  );
}

it.each<{ focus: string; control: ReactNode; toggles: boolean }>([
  { focus: "a page button", control: <button type="button" aria-label="Focused" />, toggles: true },
  {
    focus: "a dialog",
    control: (
      <div role="dialog">
        <button type="button" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
])(
  "digit shortcut with focus in $focus toggles an option: $toggles",
  async ({ control, toggles }) => {
    const onToggleOption = vi.fn();
    await using screen = await render(
      <>
        {control}
        {panel(onToggleOption)}
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    screen.getByLabelText("Focused").element().focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
  },
);

it("picks an option with Alt+1 from the answer box while keeping bare digits typing", async () => {
  const onToggleOption = vi.fn();
  await using screen = await render(
    <>
      <button type="button" aria-label="Outside" />
      <div contentEditable data-testid="composer-editor" role="textbox" aria-label="Answer" />
      {panel(onToggleOption)}
    </>,
  );
  const optionButton = screen.getByRole("button", { name: /Incremental/ });
  await expect.element(optionButton.getByText(/^1$/)).toBeVisible();

  screen.getByLabelText("Answer").element().focus();
  await expect.element(optionButton.getByText(/^(?:⌥|Alt\+)1$/)).toBeVisible();

  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("");

  await userEvent.keyboard("{Meta>}1{/Meta}{Alt>}{Shift>}1{/Shift}{/Alt}1");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("1");

  screen.getByLabelText("Outside").element().focus();
  await expect.element(optionButton.getByText(/^1$/)).toBeVisible();
});

it.each<{ focus: string; html: string; nested?: boolean; typed: string; toggles: boolean }>([
  {
    focus: "a file editor",
    html: '<div data-focus contenteditable="true"></div>',
    typed: "1",
    toggles: false,
  },
])(
  "digit shortcut with focus in $focus inside a shadow root toggles an option: $toggles",
  async ({ html, nested, typed, toggles }) => {
    const onToggleOption = vi.fn();
    await using screen = await render(
      <>
        <div data-testid="shadow-host" />
        {panel(onToggleOption)}
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    let root = screen.getByTestId("shadow-host").element().attachShadow({ mode: "open" });
    if (nested)
      root = root.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
    root.innerHTML = html;
    const focused = root.querySelector<HTMLElement>("[data-focus]")!;
    focused.focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
    expect("value" in focused ? focused.value : focused.textContent).toBe(typed);
  },
);

function PanelWithChatShortcuts({
  composerKeys,
  answers,
  activeRequestId,
  onToggleOption,
}: {
  activeRequestId?: null;
  composerKeys: string[];
  answers?: ComponentProps<typeof ComposerPendingUserInputPanel>["answers"];
  onToggleOption: (questionId: string, optionValue: string) => void;
}) {
  useChatShortcuts({
    enabled: true,
    keybindings: [],
    scriptKeybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
      modelPickerOpen: false,
    }),
    threadFindActive: false,
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          composerKeys.push(key);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: {},
    fallback: () => undefined,
  });
  return (
    <>
      <div tabIndex={0} aria-label="Timeline">
        Timeline
      </div>
      {panel(onToggleOption, answers, activeRequestId)}
    </>
  );
}

it("lets active option digits answer the question before type-to-focus types into the composer", async () => {
  const composerKeys: string[] = [];
  const onToggleOption = vi.fn();
  await using screen = await render(
    <PanelWithChatShortcuts composerKeys={composerKeys} onToggleOption={onToggleOption} />,
  );
  await expect.element(screen.getByText("Incremental")).toBeVisible();

  await userEvent.click(screen.getByLabelText("Timeline"));
  await userEvent.keyboard("12a");

  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(composerKeys).toEqual(["2", "a"]);

  await screen.rerender(
    <PanelWithChatShortcuts
      composerKeys={composerKeys}
      activeRequestId={null}
      onToggleOption={onToggleOption}
    />,
  );
  await userEvent.click(screen.getByLabelText("Timeline"));
  await userEvent.keyboard("1");

  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(composerKeys).toEqual(["2", "a", "1"]);
});

it("types on the card into the message box, digits too once it has text", async () => {
  const composerKeys: string[] = [];
  const onToggleOption = vi.fn();
  await using screen = await render(
    <PanelWithChatShortcuts
      composerKeys={composerKeys}
      answers={{ question: { customAnswer: "version ", selectedOptionValues: ["Incremental"] } }}
      onToggleOption={onToggleOption}
    />,
  );
  const option = screen.getByRole("button", { name: /^Incremental/ });
  await expect.element(option).toHaveAttribute("aria-pressed", "true");

  option.element().focus();
  await userEvent.keyboard("1 a");
  expect(composerKeys).toEqual(["1", " ", "a"]);
  expect(onToggleOption).not.toHaveBeenCalled();

  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
});

it("stays within a chat that a terminal below makes low, and leaves the message box its room", async () => {
  const long: PendingUserInput = {
    ...prompt,
    context: [{ type: "markdown", markdown: "A long explanation.\n\n".repeat(40) }],
  };
  await using screen = await render(
    <div data-chat-canvas data-testid="chat" className="relative w-120" style={{ height: 420 }}>
      <div data-chat-composer-overlay className="absolute inset-x-0 bottom-0">
        {panel(vi.fn(), {}, prompt.requestId, () => {}, long)}
        <div data-testid="box" style={{ height: 120 }} />
      </div>
    </div>,
  );
  const chat = screen.getByTestId("chat").element();
  const above = () =>
    chat.getBoundingClientRect().top -
    chat.querySelector("[data-question-card]")!.getBoundingClientRect().top;
  await expect.poll(above).toBeLessThanOrEqual(0);
  screen.getByTestId("box").element().style.height = "180px";
  await expect.poll(above).toBeLessThanOrEqual(0);
  expect(cardSlack(chat)).toBeGreaterThan(0);
});

it("shows the next question from the top after the previous one was scrolled", async () => {
  const tallQuestion = (index: number) => ({
    id: `tall-${index}`,
    header: `Topic ${index + 1}`,
    question: `Question ${index + 1} text`,
    options: Array.from({ length: 12 }, (_, option) => ({
      label: `Option ${index + 1}.${option + 1}`,
      description: "A description long enough to make the card taller than its scroll area.",
    })),
    multiSelect: false,
  });
  const tallPrompt: PendingUserInput = { ...prompt, questions: [tallQuestion(0), tallQuestion(1)] };
  const tallPanel = (questionIndex: number) => (
    <div style={{ height: 400 }}>
      <ComposerPendingUserInputPanel
        pendingUserInputs={[tallPrompt]}
        activeRequestId={tallPrompt.requestId}
        onToggle={() => {}}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={questionIndex}
        onToggleOption={vi.fn()}
        onNoteOption={vi.fn()}
        onDismiss={vi.fn()}
        onCite={vi.fn(() => true)}
        onPasteOutside={vi.fn(() => false)}
        onShowQuestion={vi.fn()}
        onAnswerSlot={vi.fn()}
        onFocusAnswer={vi.fn()}
      />
    </div>
  );
  await using screen = await render(tallPanel(0));
  await expect.element(screen.getByText("Question 1 text")).toBeVisible();
  const viewport = document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight);
  viewport.scrollTop = viewport.scrollHeight;
  expect(viewport.scrollTop).toBeGreaterThan(0);

  await screen.rerender(tallPanel(1));
  await expect.element(screen.getByText("Question 2 text")).toBeInTheDocument();

  const current = document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  expect(current.scrollTop).toBe(0);
});

describe("the large window and notes", () => {
  const asked: PendingUserInput = {
    ...prompt,
    questions: [
      {
        ...prompt.questions[0]!,
        context: [{ type: "markdown", markdown: "What the parts are." }],
        options: [
          { label: "The list", description: "" },
          { label: "The icons", description: "" },
        ],
      },
    ],
  };
  const onToggle = vi.fn();
  const noteTools: OptionNoteTools = {
    isAnswer: true,
    contextRecords: new Map(),
    contextActions: {
      environmentId: null,
      expandImage: () => {},
      expandVideo: () => {},
      openFile: () => {},
      openMention: () => {},
      openPullRequest: () => {},
    },
    onPaste: () => {},
    mentions: {
      search: {
        environmentId: threadRef.environmentId,
        linkedEnvironments: new Map(),
        gitCwd: null,
        activeThreadId: null,
        selectedProviderSkills: [],
        modelMentions: { instanceEntries: [], modelOptionsByInstance: new Map() },
      } as unknown as OptionNoteTools["mentions"]["search"],
      readPictures: () => [],
      addRecord: () => {},
      resolvedTheme: "light",
    },
    addFiles: () => {},
    nameNewPictures: () => {},
    onMovePictures: () => {},
    onDiscard: () => {},
    onTextChange: () => {},
    onFocus: () => {},
    onClose: () => {},
  };
  function Card() {
    const [drafts, setDrafts] = useState<
      ComponentProps<typeof ComposerPendingUserInputPanel>["answers"]
    >({});
    const change = (
      update: (
        question: PendingUserInput["questions"][number],
        draft: (typeof drafts)[string] | undefined,
      ) => (typeof drafts)[string],
    ) => setDrafts((before) => ({ question: update(asked.questions[0]!, before.question) }));
    return (
      <OptionNoteToolsContext value={noteTools}>
        <ComposerPendingUserInputPanel
          pendingUserInputs={[asked]}
          activeRequestId={asked.requestId}
          onToggle={onToggle}
          cwd={undefined}
          threadRef={threadRef}
          respondingRequestIds={[]}
          answers={drafts}
          questionIndex={0}
          onToggleOption={(_, value) =>
            change((question, draft) => pickQuestionOption(question, draft, value))
          }
          onNoteOption={(_, value, text) =>
            change((question, draft) => noteQuestionOption(question, draft, value, text))
          }
          onDismiss={vi.fn()}
          onCite={vi.fn(() => true)}
          onPasteOutside={vi.fn(() => false)}
          onShowQuestion={vi.fn()}
          onAnswerSlot={vi.fn()}
          onFocusAnswer={vi.fn()}
        />
        <output>{typedAnswerText(drafts.question)}</output>
      </OptionNoteToolsContext>
    );
  }
  const sent = () => expect.poll(() => document.querySelector("output")!.textContent);

  it("keeps a note through picks, takes digits as text and closes when it is empty", async () => {
    await using _view = await render(<Card />);
    await page.getByRole("button", { name: "Add a note to The icons" }).click();
    const note = page.getByRole("textbox", { name: "Note on The icons" });
    await userEvent.keyboard("2 more{Shift>}{Enter}{/Shift}first");
    await sent().toBe('Note on "The icons" (not chosen): 2 more\n  first');
    await page.getByRole("button", { name: "The icons", exact: false }).first().click();
    await sent().toBe('Note on "The icons": 2 more\n  first');
    await note.click();
    await userEvent.keyboard("{Control>}a{/Control}{Delete}");
    await sent().toBe("");
    await userEvent.keyboard("{Escape}");
    await expect.element(note).not.toBeInTheDocument();
    await sent().toBe("");
  });

  it("opens in its window when set to, but not under someone who types elsewhere", async () => {
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, questionOpensAs: "window" });
    using _reset = {
      [Symbol.dispose]: () => {
        __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
        useQuestionWindows.setState({}, true);
      },
    };
    const back = page.getByRole("button", { name: "Back to the card" });
    const large = page.getByRole("button", { name: "Open the question large" });
    {
      await using _view = await render(<Card />);
      await expect.element(back).toBeInTheDocument();
      await page.getByRole("button", { name: "Fold to one line" }).click();
      expect(onToggle).toHaveBeenCalledWith(asked.requestId);
      await back.click();
      await expect.element(back).not.toBeInTheDocument();
    }
    {
      await using _again = await render(<Card />);
      await expect.element(large).toBeInTheDocument();
      expect(back.query()).toBeNull();
    }
    {
      // The same question, open in another app window.
      const [key] = Object.keys(useQuestionWindows.getState());
      const frame = document.body.appendChild(document.createElement("iframe"));
      useQuestionWindows.setState({ [key!]: frame.contentWindow });
      await using _elsewhere = await render(<Card />);
      await expect.element(large).toBeInTheDocument();
      expect(back.query()).toBeNull();
      frame.remove();
    }
    useQuestionWindows.setState({}, true);
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    await using _typing = await render(<Card />);
    await expect.element(large).toBeInTheDocument();
    expect(back.query()).toBeNull();
    field.remove();
  });

  it("keeps the tabs of its questions in one row, with Dismiss above when both have no room", async () => {
    await page.viewport(1200, 800);
    const ask = (headers: ReadonlyArray<string>): PendingUserInput => ({
      ...asked,
      dismissible: true,
      questions: headers.map((header) => ({ ...asked.questions[0]!, id: header, header })),
    });
    const show = (headers: ReadonlyArray<string>) =>
      panel(vi.fn(), {}, prompt.requestId, vi.fn(), ask(headers));
    const rows = () => {
      const card = document.querySelector('[data-slot="dialog-popup"]')!;
      const boxOf = (button: Element) => button.getBoundingClientRect();
      const tabs = [...card.querySelectorAll("[data-question-tabs] button")].map(boxOf);
      const dismiss = boxOf(card.querySelector("[data-pending-user-input-dismiss]")!);
      return {
        rowsOfTabs: new Set(tabs.map(({ top }) => top)).size,
        isDismissAbove: dismiss.bottom <= tabs[0]!.top,
      };
    };
    // Four fit in one row, and Dismiss does not fit beside them, whatever font there is.
    const widths = document.head.appendChild(document.createElement("style"));
    widths.textContent = "[data-question-tabs] button { width: 100px }";
    await using view = await render(show(["First version", "Page", "Which commands", "Trials"]));
    await page.getByRole("button", { name: "Open the question large" }).click();
    await expect.poll(rows).toEqual({ rowsOfTabs: 1, isDismissAbove: true });
    await view.rerender(show(["Page", "Trials"]));
    await expect.poll(rows).toEqual({ rowsOfTabs: 1, isDismissAbove: false });
    await page.getByRole("button", { name: "Back to the card" }).click();
    widths.remove();
  });

  it("is resized by its edges, corner and middle line, and remembers it", async () => {
    await page.viewport(1200, 800);
    localStorage.removeItem("t3code:question-window:v1");
    await using _view = await render(<Card />);
    const open = () => page.getByRole("button", { name: "Open the question large" }).click();
    await open();
    const box = () => {
      const { x, y, width, height } = document
        .querySelector('[data-slot="dialog-popup"]')!
        .getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    };
    await expect.poll(box).toEqual([24, 16, 1152, 768]);
    const drag = (selector: string, dx: number, dy: number) => {
      const target = document.querySelector<HTMLElement>(selector)!;
      target.setPointerCapture = () => {};
      const { x, y } = target.getBoundingClientRect();
      const send = (type: string, clientX: number, clientY: number) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            clientX,
            clientY,
          }),
        );
      send("pointerdown", x, y);
      send("pointermove", x + dx, y + dy);
      send("pointerup", x + dx, y + dy);
    };
    drag('[data-window-edge="nw"]', 100, 50);
    await expect.poll(box).toEqual([124, 66, 1052, 718]);
    const answers = () =>
      Math.round(
        document.querySelector("[data-window-line]")!.parentElement!.getBoundingClientRect().width,
      );
    const before = answers();
    drag("[data-window-line]", -100, 0);
    await expect.poll(answers).toBe(before + 100);
    await page.getByRole("button", { name: "Back to the card" }).click();
    await page.viewport(1000, 600);
    await open();
    await expect.poll(box).toEqual([8, 8, 984, 584]);
    await page.viewport(1200, 800);
    await expect.poll(box).toEqual([124, 66, 1052, 718]);
    const title = page.getByText("asked", { exact: false }).last();
    await userEvent.dblClick(title);
    await expect.poll(box).toEqual([0, 0, 1200, 800]);
    await userEvent.dblClick(title);
    await expect.poll(box).toEqual([124, 66, 1052, 718]);
  });
});
