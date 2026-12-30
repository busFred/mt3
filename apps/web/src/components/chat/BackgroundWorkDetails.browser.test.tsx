import "~/index.css";
import { EnvironmentId, NodeId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { CommandOutputView } from "@t3tools/client-runtime/state/command-output";
import { EMPTY_TERMINAL_OUTPUT } from "@t3tools/shared/terminalOutput";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
vi.mock(import("./CommandOutputPanel"), () => ({
  useCommandOutputStreaming: () => true,
  CommandOutputPanel: () => <div>Command output stream</div>,
}));
const commandOutput = (text: string) =>
  Atom.make(
    AsyncResult.success<CommandOutputView, never>({
      output: { ...EMPTY_TERMINAL_OUTPUT, text },
      running: true,
    }),
  );
let commandOutputAtom = commandOutput("");
vi.mock(import("../../state/orchestration"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    orchestrationEnvironment: {
      ...actual.orchestrationEnvironment,
      v2: { ...actual.orchestrationEnvironment.v2, commandOutput: () => commandOutputAtom },
    },
  };
});

import { render } from "../../../test/render";
import { BackgroundWorkBar } from "./BackgroundWorkBar";
import { backgroundWorkNowItems } from "./ThreadActivityBanners";
import { ThreadNow } from "./ThreadNow";
import { YourTurnBar } from "./YourTurnBar";

it("offers to open a subagent running in a linked environment", async () => {
  const remoteItemId = TurnItemId.make("subagent-item-1");
  await using screen = await render(
    <ThreadNow
      attention={null}
      goal={null}
      work={
        backgroundWorkNowItems({
          environmentId: EnvironmentId.make("mac"),
          threadId: ThreadId.make("parent"),
          locale: undefined,
          tasks: [
            {
              taskId: "remote-task",
              itemId: remoteItemId,
              kind: "subagent",
              description: "Implement Anzen",
            },
          ],
          turnItems: [
            {
              id: remoteItemId,
              threadId: ThreadId.make("parent"),
              runId: null,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "running",
              title: "Implement Anzen",
              startedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
              completedAt: null,
              updatedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
              type: "subagent",
              subagentId: NodeId.make("subagent-1"),
              origin: "app_owned",
              driver: ProviderDriverKind.make("remote"),
              providerInstanceId: ProviderInstanceId.make("remote"),
              childThreadId: null,
              remoteChild: {
                environmentId: EnvironmentId.make("boat"),
                threadId: ThreadId.make("remote-child"),
                label: "Boat",
              },
              prompt: "",
              result: null,
            },
          ],
          stopDisabled: false,
          stopping: false,
          onStop: async () => undefined,
          onOpenThread: () => undefined,
        }).background
      }
    />,
  );
  await screen.getByRole("button", { name: "Details", exact: true }).click();
  const details = page.getByRole("region", { name: "Background work" });
  await expect.element(details.getByRole("heading", { name: "Subagents" })).toBeVisible();
  const agent = details.getByRole("button", { name: "Open subagent: Implement Anzen" });
  await expect.element(agent.getByText("Running")).toBeVisible();
  await screen.getByRole("button", { name: "Hide", exact: true }).click();
  await expect.element(details).not.toBeInTheDocument();
});

it("names the helpers a Stop left running and offers to stop them", async () => {
  const onStop = vi.fn(async () => undefined);
  const view = (count: number) => (
    <ThreadNow
      attention={null}
      goal={null}
      work={
        backgroundWorkNowItems({
          environmentId: EnvironmentId.make("test"),
          threadId: ThreadId.make("parent"),
          locale: undefined,
          tasks: Array.from({ length: count }, (_, index) => ({
            taskId: `task-${index}`,
            kind: "subagent" as const,
            description: `Check part ${index + 1}`,
          })),
          turnItems: [],
          afterStop: true,
          stopDisabled: false,
          stopping: false,
          onStop,
          onOpenThread: () => undefined,
        }).background
      }
    />
  );
  await using screen = await render(view(5));
  await expect
    .element(page.getByText("5 helpers are still running", { exact: false }).first())
    .toBeVisible();
  await screen.getByRole("button", { name: "Stop them too", exact: true }).click();
  expect(onStop).toHaveBeenCalledTimes(1);
  await screen.rerender(view(1));
  await expect
    .element(page.getByText("1 helper is still running", { exact: false }).first())
    .toBeVisible();
  await expect.element(page.getByText("Check part 1", { exact: false }).first()).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Stop it too" })).toBeVisible();
});

it("offers Details for a task the line already shows only when the line is cut off", async () => {
  const view = (width: number) => (
    <div style={{ width }}>
      <ThreadNow
        attention={null}
        goal={null}
        work={
          backgroundWorkNowItems({
            environmentId: EnvironmentId.make("test"),
            threadId: ThreadId.make("thread"),
            locale: undefined,
            tasks: [
              {
                taskId: "shell-task",
                itemId: TurnItemId.make("shell-item"),
                kind: "command",
                description: "sleep 600 && echo done",
                command: "sleep 600 && echo done",
                awaited: true,
              },
            ],
            // A running command whose output can stream, as OpenCode reports a background shell.
            turnItems: [
              {
                id: TurnItemId.make("shell-item"),
                threadId: ThreadId.make("thread"),
                runId: null,
                nodeId: null,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 1,
                status: "running",
                title: null,
                startedAt: null,
                completedAt: null,
                updatedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
                type: "command_execution",
                input: "sleep 600 && echo done",
              },
            ],
            stopDisabled: false,
            stopping: false,
            onStop: async () => undefined,
            onOpenThread: () => undefined,
          }).background
        }
      />
    </div>
  );
  await using screen = await render(view(600));
  await expect.element(page.getByText("Waiting · sleep 600 && echo done")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Details", exact: true }))
    .not.toBeInTheDocument();

  await screen.rerender(view(160));
  await screen.getByRole("button", { name: "Details", exact: true }).click();
  const details = page.getByRole("region", { name: "Background work" });
  await expect.element(details.getByText("sleep 600 && echo done")).toBeVisible();
  await screen.getByRole("button", { name: "Hide", exact: true }).click();

  // Once the command prints, Details shows its output even when the line fits.
  commandOutputAtom = commandOutput("ready\n");
  await screen.rerender(view(600));
  commandOutputAtom = commandOutput("");
  await screen.rerender(view(601));
  await screen.getByRole("button", { name: "Details", exact: true }).click();
  await expect.element(details.getByText("Waiting")).toBeVisible();
  await expect.element(details.getByText("Command output stream")).toBeVisible();
});

it("keeps the ticking timer out of the alert that says a task waits on you", async () => {
  await using _screen = await render(
    <ThreadNow
      work={null}
      goal={null}
      attention={
        backgroundWorkNowItems({
          environmentId: EnvironmentId.make("test"),
          threadId: ThreadId.make("thread"),
          locale: "en",
          tasks: [
            {
              taskId: "sign-in",
              itemId: TurnItemId.make("sign-in-item"),
              kind: "command",
              description: "Wait for sign-in",
              awaited: true,
              needsUserAction: true,
            },
          ],
          turnItems: [
            {
              id: TurnItemId.make("sign-in-item"),
              threadId: ThreadId.make("thread"),
              runId: null,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: {
                driver: ProviderDriverKind.make("claudeAgent"),
                nativeId: "sign-in",
                strength: "strong",
              },
              parentItemId: null,
              ordinal: 1,
              status: "running",
              title: null,
              startedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
              completedAt: null,
              updatedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
              type: "command_execution",
              input: "wait-for-sign-in",
            },
          ],
          stopDisabled: false,
          stopping: false,
          onStop: async () => undefined,
          onOpenThread: () => undefined,
        }).userAction
      }
    />,
  );
  await expect
    .element(page.getByRole("alert").getByText("Waiting on you", { exact: false }))
    .toBeVisible();
  const timer = page.getByText(/^\d.*[dhms]$/);
  await expect.element(timer).toBeVisible();
  // Every tick inside an alert is announced again.
  expect(timer.element().closest("[aria-live], [role]")?.getAttribute("role")).not.toBe("alert");
});

it("opens the bar on the message box with a click anywhere, and offers Stop only there", async () => {
  const onStop = vi.fn(async () => undefined);
  await using screen = await render(
    <div style={{ width: 400 }}>
      <BackgroundWorkBar
        item={
          backgroundWorkNowItems({
            environmentId: EnvironmentId.make("test"),
            threadId: ThreadId.make("parent"),
            locale: undefined,
            tasks: Array.from({ length: 40 }, (_, index) => ({
              taskId: `task-${index}`,
              kind: "subagent" as const,
              description: `Check part ${index + 1}`,
            })),
            turnItems: [],
            stopDisabled: false,
            stopping: false,
            onStop,
            onOpenThread: () => undefined,
          }).background!
        }
      />
    </div>,
  );
  const bar = screen.getByRole("region", { name: "Background work" });
  const stop = bar.getByRole("button", { name: "Stop", exact: true });
  await expect.element(bar.getByText("Check part 1, ", { exact: false })).toBeVisible();
  await expect.element(stop).not.toBeInTheDocument();
  await bar.click({ position: { x: 380, y: 12 } });
  await expect.element(bar.getByText("Check part 1", { exact: true })).toBeVisible();
  expect(bar.element().getBoundingClientRect().height).toBeLessThan(400);
  await stop.click();
  expect(onStop).toHaveBeenCalledTimes(1);
  await expect.element(stop).toBeVisible();
});

it("says what only the user can do, and opens the full text and the command that waits", async () => {
  const since = "2026-12-29T14:02:00.000Z";
  const view = (task: { readonly userAction?: string; readonly needsUserActionAt?: string }) => (
    <YourTurnBar
      timestampFormat={{ time: "24-hour", date: "locale" }}
      item={
        backgroundWorkNowItems({
          environmentId: EnvironmentId.make("test"),
          threadId: ThreadId.make("parent"),
          locale: undefined,
          tasks: [
            {
              taskId: "login",
              kind: "command",
              description: "Wait for sign-in",
              command: "acme login",
              awaited: true,
              needsUserAction: true,
              ...task,
            },
          ],
          turnItems: [],
          stopDisabled: false,
          stopping: false,
          onStop: async () => undefined,
          onOpenThread: () => undefined,
        }).userAction!
      }
    />
  );
  // An older server sends neither the sentence nor the time.
  await using screen = await render(view({}));
  const bar = screen.getByRole("region", { name: "Your turn" });
  await expect.element(bar.getByRole("alert")).toHaveTextContent("Your turnWait for sign-in");

  await screen.rerender(view({ userAction: "Approve the sign-in.", needsUserActionAt: since }));
  await expect.element(bar.getByRole("alert")).toHaveTextContent("Your turnApprove the sign-in.");
  await bar.getByRole("button", { name: /^Your turn/ }).click();
  await expect.element(bar.getByText(/^since .*\d\d:\d\d$/)).toBeVisible();
  await expect.element(bar.getByText("acme login")).not.toBeInTheDocument();
  await bar.getByRole("button", { name: "Show", exact: true }).click();
  await expect.element(bar.getByText("acme login")).toBeVisible();
  await bar.getByRole("button", { name: "Your turn", exact: true }).click();
  await expect.element(bar.getByText("acme login")).not.toBeInTheDocument();
});
