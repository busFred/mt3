import "~/index.css";

import { createRef, useState, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";

const layout = vi.hoisted(() => ({ mode: "native", asks: false }));

vi.mock("~/hooks/useSettings", () => ({
  useLayoutMode: () => layout.mode,
  useEnvironmentIdentificationMode: () => "none",
  useClientSettings: () => layout.asks,
}));
vi.mock("../SidebarStageBackdrop", () => ({
  StageBackdropButtonArt: () => null,
  useSidebarStageBackdropVariant: () => null,
}));

import {
  CollapsedComposerStopAction,
  ComposerPrimaryActions,
  type ComposerStopHandle,
} from "./ComposerPrimaryActions";

function setup() {
  return {
    compact: true,
    canOperateThread: true,
    pendingAction: null,
    isRunning: true,
    canInterrupt: true,
    canResume: false,
    isSendBusy: false,
    sendDisabledReason: null,
    isEnvironmentUnavailable: false,
    isPreparingWorktree: false,
    hasSendableContent: false,
    onPreviousPendingQuestion: vi.fn(),
    onInterrupt: vi.fn(),
    onResume: vi.fn(),
    onSubmitMessage: vi.fn(),
  } satisfies ComponentProps<typeof ComposerPrimaryActions>;
}

function setLayout(mode: string, asks: boolean) {
  Object.assign(layout, { mode, asks });
  return { [Symbol.dispose]: () => void Object.assign(layout, { mode: "native", asks: false }) };
}

const question = {
  questionIndex: 0,
  isLastQuestion: true,
  canAdvance: true,
  isResponding: false,
  isComplete: true,
};

/** Answers and sends as the chat does: the button's place changes hands within the click. */
function Chat({
  start,
  running = true,
  log,
}: {
  start: "question" | "two questions" | "message";
  running?: boolean;
  log: string[];
}) {
  const [step, setStep] = useState(0);
  const last = start === "two questions" ? 2 : 1;
  const asking = start !== "message" && step < last;
  const submit = () => {
    log.push(asking ? "answer" : "send");
    setStep(step + 1);
  };
  return (
    <form
      style={{ display: "flex", justifyContent: "flex-end", gap: "8px", width: "400px" }}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <ComposerPrimaryActions
        {...setup()}
        compact={false}
        pendingAction={asking ? { ...question, isLastQuestion: step === last - 1 } : null}
        isRunning={running || step > 0}
        canInterrupt={running || step > 0}
        // The message that waited behind the card is back in the box.
        hasSendableContent={start === "question" || step === 0}
        onInterrupt={() => log.push("stop")}
      />
    </form>
  );
}

const cases = ["native", "vscode", "vscode, Stop asks"].flatMap((mode) =>
  (["question", "two questions", "message"] as const).flatMap((start) =>
    [true, false].map((running) => ({ mode, start, running })),
  ),
);

it.each(cases)(
  "a double click sends once and never stops ($mode, $start, running: $running)",
  async ({ mode, start, running }) => {
    using _layout = setLayout(mode === "native" ? mode : "vscode", mode.endsWith("asks"));
    for (const x of [3, 0.5, -3]) {
      const log: string[] = [];
      await using screen = await render(<Chat start={start} running={running} log={log} />);
      const send = screen
        .getByRole("button", { name: /^(Submit|Next|Steer)/ })
        .element() as HTMLElement;
      const width = send.offsetWidth;
      await userEvent.dblClick(send, {
        position: { x: x === 0.5 ? width / 2 : x < 0 ? width + x : x, y: 12 },
      });
      expect(log).toEqual([start === "message" ? "send" : "answer"]);
      expect(page.getByText("Click again", { exact: false }).elements()).toEqual([]);
    }
  },
);

it("keeps Stop where it is until the pointer that sent leaves the row", async () => {
  layout.mode = "vscode";
  using _layout = { [Symbol.dispose]: () => void (layout.mode = "native") };
  const log: string[] = [];
  await using screen = await render(<Chat start="question" log={log} />);
  const stop = () => screen.getByRole("button", { name: "Stop generation" }).element();
  const before = stop().getBoundingClientRect().left;
  await userEvent.click(screen.getByRole("button", { name: "Submit answer" }), {
    position: { x: 3, y: 12 },
  });
  await expect.element(screen.getByRole("button", { name: "Steer message" })).toBeVisible();
  expect(stop().getBoundingClientRect().left).toBe(before);
  await userEvent.hover(stop());
  expect(stop().getBoundingClientRect().left).toBe(before);
  await userEvent.click(stop());
  expect(log).toEqual(["answer", "stop"]);
  await userEvent.hover(document.body, { position: { x: 5, y: 300 } });
  await expect
    .poll(
      () =>
        screen
          .getByRole("button", { name: "Stopping", exact: true })
          .element()
          .getBoundingClientRect().left,
    )
    .toBeGreaterThan(before);
});

it("does nothing on Stop for a key that is held or began on another button", async () => {
  const props = setup();
  await using screen = await render(<ComposerPrimaryActions {...props} />);
  const stop = screen.getByRole("button", { name: "Stop generation" }).element() as HTMLElement;
  const key = (type: string, name: string, repeat = false) =>
    stop.dispatchEvent(
      new KeyboardEvent(type, { key: name, repeat, bubbles: true, cancelable: true }),
    );
  await act(() => stop.focus());
  expect(key("keydown", "Enter", true)).toBe(false);
  expect(key("keydown", " ", true)).toBe(false);
  expect(key("keyup", " ")).toBe(false);
  expect(key("keydown", " ")).toBe(true);
  expect(key("keyup", " ")).toBe(true);
  // A press on Stop itself leaves the focus where it was.
  await act(() => stop.blur());
  await userEvent.click(stop);
  expect(document.activeElement).not.toBe(stop);
  expect(props.onInterrupt).toHaveBeenCalledTimes(1);
});

it("asks for a second Escape within two seconds before it stops", async () => {
  const props = setup();
  const stopRef = createRef<ComposerStopHandle>();
  await using screen = await render(<ComposerPrimaryActions {...props} stopRef={stopRef} />);
  using _timers = fakeTimers();
  const hint = () => screen.getByRole("status").query();
  await act(() => stopRef.current?.requestEscapeStop());
  expect(hint()?.textContent).toBe("Press Escape again to stop");
  await act(() => vi.advanceTimersByTime(2_000));
  expect(hint()).toBeNull();
  await act(() => stopRef.current?.requestEscapeStop());
  expect(props.onInterrupt).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTime(1_999));
  await act(() => stopRef.current?.requestEscapeStop());
  expect(props.onInterrupt).toHaveBeenCalledTimes(1);
  expect(hint()).toBeNull();
});

it("hears a second real Escape while the hint shows", async () => {
  const props = setup();
  const stopRef = createRef<ComposerStopHandle>();
  await using screen = await render(<ComposerPrimaryActions {...props} stopRef={stopRef} />);
  const onKey = () => act(() => stopRef.current?.requestEscapeStop());
  window.addEventListener("keydown", onKey);
  using _listener = { [Symbol.dispose]: () => window.removeEventListener("keydown", onKey) };
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("status")).toBeVisible();
  expect(props.onInterrupt).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => props.onInterrupt.mock.calls.length).toBe(1);
});

it("stops once for a shortcut and allows a retry after ten seconds", async () => {
  const props = setup();
  const stopRef = createRef<ComposerStopHandle>();
  await using screen = await render(<ComposerPrimaryActions {...props} stopRef={stopRef} />);
  using _timers = fakeTimers();
  await act(() => stopRef.current?.requestStop());
  await act(() => stopRef.current?.requestStop());
  expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
  expect(props.onInterrupt).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTime(10_000));
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  expect(props.onInterrupt).toHaveBeenCalledTimes(2);
});

it("keeps a pending stop when the run id clears and resets it for a different run", async () => {
  const props = setup();
  await using screen = await render(<ComposerPrimaryActions {...props} runId="first" />);
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  await screen.rerender(<ComposerPrimaryActions {...props} runId={null} />);
  expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
  await screen.rerender(<ComposerPrimaryActions {...props} runId="second" />);
  expect(screen.getByRole("button", { name: "Stop generation" }).element()).toBeEnabled();
});

it("shows Stop left of the collapsed composer's send button, which keeps its place", async () => {
  const collapsed = (canInterrupt: boolean) => (
    <div style={{ display: "flex", justifyContent: "flex-end", width: "300px" }}>
      <CollapsedComposerStopAction
        canOperateThread
        canInterrupt={canInterrupt}
        runId="run"
        onInterrupt={() => undefined}
      >
        <button type="button">Send message</button>
      </CollapsedComposerStopAction>
    </div>
  );
  await using screen = await render(collapsed(false));
  const send = screen.getByRole("button", { name: "Send message" }).element();
  const { left } = send.getBoundingClientRect();
  await screen.rerender(collapsed(true));
  const stop = screen.getByRole("button", { name: "Stop generation" }).element();
  expect(stop.getBoundingClientRect().right).toBeLessThanOrEqual(left);
  expect(send.getBoundingClientRect().left).toBe(left);
});

it("previews the action the held modifier selects after paste resets shortcut state", async () => {
  const props = setup();
  await using screen = await render(<ComposerPrimaryActions {...props} hasSendableContent />);
  const send = () => screen.getByRole("button", { name: /(Steer|Queue) message/ }).element();
  const modifier = navigator.platform.toLowerCase().includes("mac") ? "metaKey" : "ctrlKey";
  const key = modifier === "metaKey" ? "Meta" : "Control";

  await act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, [modifier]: true }));
    window.dispatchEvent(new Event("paste"));
    send().dispatchEvent(new PointerEvent("pointermove", { bubbles: true, [modifier]: true }));
  });
  expect(send()).toHaveAccessibleName("Queue message");

  await act(() => window.dispatchEvent(new KeyboardEvent("keyup", { key })));
  expect(send()).toHaveAccessibleName("Steer message");
});

it("says when the answer to a question that can wait goes out", async () => {
  const props = setup();
  const view = (overrides: Partial<ComponentProps<typeof ComposerPrimaryActions>>) => (
    <ComposerPrimaryActions
      {...props}
      pendingAction={{ ...question, canWait: true }}
      alternateShortcutLabel="Ctrl+Enter"
      {...overrides}
    />
  );
  await using screen = await render(view({ followUpBehavior: "queue" }));
  await userEvent.hover(screen.getByRole("button", { name: "Submit" }));
  await expect
    .element(page.getByText("Send after this turn. Ctrl+Enter: send now"))
    .toBeInTheDocument();
  await screen.rerender(view({ followUpBehavior: "steer" }));
  await expect
    .element(page.getByText("Send now. Ctrl+Enter: send after this turn"))
    .toBeInTheDocument();
  await screen.rerender(
    view({ pendingAction: { ...question, canWait: true, onlyAfterTurn: true } }),
  );
  await expect.element(page.getByText("Send after this turn", { exact: true })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Submit" }));
  expect(props.onSubmitMessage).toHaveBeenCalledTimes(1);
});

it.each(["nothing to send", "a follow-up", "a question"])(
  "shows Stop left of Send in every layout, and a plain square Send in the VS Code-like layout (%s)",
  async (kind) => {
    using _layout = { [Symbol.dispose]: () => void (layout.mode = "native") };
    for (const mode of ["native", "vscode"]) {
      layout.mode = mode;
      await using screen = await render(
        <div className="flex gap-2">
          <ComposerPrimaryActions
            {...setup()}
            hasSendableContent={kind === "a follow-up"}
            pendingAction={kind === "a question" ? question : null}
          />
        </div>,
      );
      const [stop, send] = screen.getByRole("button").elements() as [HTMLElement, HTMLElement];
      expect(stop.getAttribute("aria-label")).toBe("Stop generation");
      expect(stop.getBoundingClientRect().right).toBeLessThanOrEqual(
        send.getBoundingClientRect().left,
      );
      expect(send.matches(":disabled")).toBe(kind === "nothing to send");
      if (mode === "vscode" && kind !== "a question") {
        expect([send.offsetWidth, send.offsetHeight]).toEqual([28, 28]);
      }
    }
  },
);

it("asks at the first click on Stop, and stops at the second one within four seconds", async () => {
  using _layout = setLayout("vscode", true);
  const props = setup();
  await using screen = await render(<ComposerPrimaryActions {...props} runId="run" />);
  const button = screen.getByRole("button", { name: "Stop generation" });
  const asks = () => screen.getByRole("status").element().textContent;
  const width = (button.element() as HTMLElement).offsetWidth;
  await userEvent.click(button);
  expect(asks()).toBe("Still running. Click again to stop the agent.");
  await expect
    .element(page.getByText("Click again to stop", { exact: false }).last())
    .toBeVisible();
  expect((button.element() as HTMLElement).offsetWidth).toBe(width);
  await userEvent.keyboard("{Escape}");
  expect(asks()).toBe("");
  await userEvent.click(button);
  await userEvent.click(document.body, { position: { x: 5, y: 300 } });
  expect(asks()).toBe("");
  {
    using _timers = fakeTimers();
    await act(() => (button.element() as HTMLElement).click());
    expect(asks()).not.toBe("");
    await act(() => vi.advanceTimersByTime(4_000));
    expect(asks()).toBe("");
  }
  await act(() => (button.element() as HTMLElement).focus());
  await userEvent.keyboard("{Enter}");
  expect(asks()).not.toBe("");
  // Another turn began under the button, so this press asks again.
  await screen.rerender(<ComposerPrimaryActions {...props} runId="next" />);
  expect(asks()).toBe("");
  expect(props.onInterrupt).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("{Enter}");
  expect(props.onInterrupt).toHaveBeenCalledTimes(1);
});

it.each([true, false])("stops once for a double click on Stop (asks: %s)", async (asks) => {
  using _layout = setLayout("vscode", asks);
  const props = setup();
  await using screen = await render(<ComposerPrimaryActions {...props} />);
  await userEvent.dblClick(screen.getByRole("button", { name: "Stop generation" }));
  expect(props.onInterrupt).toHaveBeenCalledTimes(1);
});
