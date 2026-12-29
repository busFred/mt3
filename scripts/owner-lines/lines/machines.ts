/// <reference lib="dom" />
// Lines 17 and 18: updates and projects with a second machine.
import type { Desk, OwnerLine } from "../desk.ts";
import { MACHINES } from "../home.ts";

const APP_VERSION = "99.0.0";
const PROVIDERS = ["Codex", "Claude"];
const OFFERED = new Set(["codex", "claudeAgent"]);
const LABELS = { [MACHINES.first]: "Workstation", [MACHINES.second]: "Lab computer" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Changes what a server says about itself, so an update is on offer without any download. */
const offerUpdates = (value: unknown): void => {
  if (Array.isArray(value)) {
    for (const each of value) offerUpdates(each);
    return;
  }
  if (!isRecord(value)) return;
  if (typeof value["driver"] === "string" && "status" in value && OFFERED.has(value["driver"]))
    Object.assign(value, {
      enabled: true,
      installed: true,
      status: "ready",
      version: "1.0.0",
      versionAdvisory: {
        status: "behind_latest",
        currentVersion: "1.0.0",
        latestVersion: "1.1.0",
        updateCommand: "true",
        canUpdate: true,
        checkedAt: "2026-01-01T00:00:00.000Z",
        message: null,
      },
    });
  const capabilities = value["capabilities"];
  if (value["environmentId"] === MACHINES.second && isRecord(capabilities))
    capabilities["serverSelfUpdate"] = "boot-service";
  for (const each of Object.values(value)) offerUpdates(each);
};

const PART = "\u001e";
const PART_RECEIVED = '{"_tag":"Pong"}';

async function routeServers(desk: Desk) {
  // The app reads a machine's description on its own too, and the later one counts.
  await desk.main.route("**/.well-known/t3/environment", async (route) => {
    const response = await route.fetch();
    const content: unknown = await response.json();
    offerUpdates(content);
    await route.fulfill({ response, json: content });
  });
  await desk.main.routeWebSocket(/^ws:/, (socket) => {
    const server = socket.connectToServer();
    let held = "";
    server.onMessage((message) => {
      if (typeof message !== "string") return socket.send(message);
      if (message.startsWith(PART)) {
        held += message.slice(PART.length);
        return socket.send(PART_RECEIVED);
      }
      const whole = held + message;
      held = "";
      if (!/"(driver|serverVersion)"/.test(whole)) return socket.send(whole);
      const content: unknown = JSON.parse(whole);
      offerUpdates(content);
      socket.send(JSON.stringify(content));
    });
  });
}

async function checkUpdateChoice(desk: Desk) {
  const { main } = desk;
  const state = {
    enabled: true,
    status: "available",
    channel: "latest",
    currentVersion: "0.0.1",
    hostArch: "x64",
    appArch: "x64",
    runningUnderArm64Translation: false,
    availableVersion: APP_VERSION,
    downloadedVersion: null,
    releaseNotes: [],
    omittedReleaseCount: 0,
    downloadPercent: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
  await desk.app.inMain(
    `const state = ${JSON.stringify(state)};
     for (const [channel, answer] of [["desktop:update-get-state", state], ["desktop:update-check", { checked: true, state }]]) {
       electron.ipcMain.removeHandler(channel);
       electron.ipcMain.handle(channel, () => answer);
     }`,
  );
  await routeServers(desk);
  await desk.connectMachine();
  await desk.fresh();
  const dialog = main.getByRole("alertdialog");
  const openDialog = async () => {
    await main
      .locator('[data-app-sidebar] button[aria-label^="Menu"], button[aria-label^="Menu"]')
      .first()
      .click();
    await main.getByRole("menuitem", { name: /update/i }).click();
    await dialog.waitFor();
  };
  await openDialog();
  const machines = Object.values(LABELS);
  const rows = async () =>
    (await dialog.locator("tbody tr").allInnerTexts()).map((text) => text.replaceAll(/\s+/g, " "));
  const tick = (name: string) => dialog.getByRole("checkbox", { name, exact: true });
  const isOn = async (name: string) => (await tick(name).getAttribute("aria-checked")) === "true";
  const wanted = machines.flatMap((machine) => [
    `Everything on ${machine}`,
    ...["mt3", ...PROVIDERS].map((what) => `${what} on ${machine}`),
  ]);
  const missingNow = async () => {
    const counts = await Promise.all(wanted.map((name) => tick(name).count()));
    return wanted.filter((_, index) => counts[index] !== 1);
  };
  // The window skips a machine that is not connected yet when it opens, so open it again then.
  for (let round = 0; round < 6; round++) {
    if (await desk.comes(async () => (await missingNow()).length === 0, 2_500)) break;
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "hidden" });
    await openDialog();
  }
  const missing = await missingNow();
  if (missing.length > 0) {
    await desk.problem(
      "each can be chosen",
      `No tick for: ${missing.join(", ")}. Rows: ${(await rows()).join(" | ")}`,
    );
    return;
  }
  const [own = "", other = ""] = await Promise.all(
    machines.map(async (machine) => (await rows()).find((text) => text.includes(machine)) ?? ""),
  );
  if (!/Server, app/.test(own) || !/Server/.test(other))
    await desk.problem("server and app are named", `The rows say “${own}” and “${other}”.`);

  // Each tick alone: off, and no other cell and no other machine changes.
  const cells = machines.flatMap((machine) =>
    ["mt3", ...PROVIDERS].map((what) => `${what} on ${machine}`),
  );
  for (const name of cells) if (!(await isOn(name))) await tick(name).click();
  for (const name of cells) {
    await tick(name).click();
    const states = await Promise.all(cells.map(isOn));
    const wrong = cells.filter((each, index) => states[index] !== (each !== name));
    if (wrong.length > 0)
      await desk.problem(
        "each can be chosen",
        `Taking “${name}” out also changes ${wrong.join(", ")}.`,
      );
    await tick(name).click();
  }
  const before = await rows();
  for (const [index, machine] of machines.entries()) {
    await tick(`Everything on ${machine}`).click();
    await desk.settle();
    const now = await rows();
    if (
      now.length !== before.length ||
      machines.some((label) => !now.some((text) => text.includes(label)))
    )
      await desk.problem(
        "no other is hidden",
        `Without “${machine}” the window lists: ${now.join(" | ")}`,
      );
    const rest = machines[1 - index] ?? "";
    for (const what of ["mt3", ...PROVIDERS]) {
      if (await isOn(`${what} on ${machine}`))
        await desk.problem(
          "each can be chosen",
          `“${what} on ${machine}” stays ticked without its machine.`,
        );
      if ((await tick(`${what} on ${rest}`).count()) !== 1 || !(await isOn(`${what} on ${rest}`)))
        await desk.problem(
          "no other is hidden",
          `Leaving “${machine}” out takes “${what} on ${rest}” away.`,
        );
    }
    const button = await dialog.getByRole("button", { name: /^Update/ }).innerText();
    if (!button.includes("1"))
      await desk.problem(
        "each can be chosen",
        `With one machine left the button says “${button}”.`,
      );
    await tick(`Everything on ${machine}`).click();
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "hidden" });
}

async function checkProjectOnce(desk: Desk) {
  const { main } = desk;
  const shared = "weather-station";
  await desk.connectMachine();
  const grouping = desk.brokenValue();
  if (grouping !== null) desk.withSettings({ sidebarProjectGroupingMode: grouping });
  await desk.fresh();
  const twice = (names: ReadonlyArray<string>) =>
    names.filter((name, index) => names.indexOf(name) !== index);
  const expectOnce = async (where: string, names: ReadonlyArray<string>) => {
    const clean = names
      .map((name) => name.replaceAll(/\s+/g, " ").trim())
      .filter((name) => name !== "");
    if (!clean.some((name) => name.includes(shared)))
      await desk.problem(
        "once in each list",
        `${where}: “${shared}” is not there. It lists ${clean.join(", ")}.`,
      );
    const double = [
      ...twice(clean),
      ...(clean.filter((name) => name.includes(shared)).length > 1 ? [shared] : []),
    ];
    if (double.length > 0)
      await desk.problem(
        "once in each list",
        `${where}: ${[...new Set(double)].join(", ")} more than once.`,
      );
  };
  await expectOnce(
    "Session list",
    await main
      .locator("[data-project-folder]")
      .evaluateAll((all) =>
        all.map((each) => each.getAttribute("data-project-folder")?.split("/").at(-1) ?? ""),
      ),
  );
  await desk.openProject(shared);
  const far = desk.row("second-1", main, MACHINES.second);
  if (!(await desk.comes(async () => (await far.count()) > 0, 20_000))) {
    await desk.openProject(shared);
    if (!(await desk.comes(async () => (await far.count()) > 0)))
      await desk.problem(
        "holds all machines",
        `The sessions of the second machine are not under “${shared}”.`,
      );
  }

  await main.keyboard.press("Control+Shift+P");
  await main.getByRole("combobox").last().waitFor();
  await main.keyboard.type("New thread in...");
  const options = main.getByRole("option");
  await options.filter({ hasText: "New thread in..." }).first().click();
  await desk.comes(async () => (await options.filter({ hasText: "music-player" }).count()) > 0);
  await expectOnce(
    "New thread in…",
    (await options.allInnerTexts()).map(
      (text) => text.split("\n").find((part) => part.length > 3) ?? "",
    ),
  );
  await main.keyboard.press("Escape");
  await main.keyboard.press("Escape");
  await options.first().waitFor({ state: "hidden" });

  await main.locator('button[data-workspace="shop-launch"]').click({ button: "right" });
  await main.getByRole("menuitem", { name: "Edit" }).click();
  const dialog = main.getByRole("dialog").filter({ hasText: "Edit workspace" });
  await dialog.waitFor();
  await expectOnce(
    "Projects of a workspace",
    await dialog
      .getByRole("checkbox")
      .evaluateAll((all) =>
        all.map((each) =>
          (each.closest("label, li")?.textContent ?? "").replace(/^[A-Z]{2}(?=[a-z])/, ""),
        ),
      ),
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
}

export const MACHINE_LINES: ReadonlyArray<OwnerLine> = [
  // Before any other line connects the second machine: the app keeps what a machine said about
  // itself, and an update on offer has to be in there.
  {
    number: 17,
    says: "Update lets you choose machine, server, app and each provider; leaving out one machine hides no other.",
    group: "windows",
    check: checkUpdateChoice,
    breaks: [
      {
        how: "A script takes the other row away as soon as a machine is left out.",
        part: "no other is hidden",
        script: `document.addEventListener("click", (event) => { const row = event.target.closest?.("[role=alertdialog] tbody th"); if (row) setTimeout(() => { for (const other of document.querySelectorAll("[role=alertdialog] tbody tr")) if (!other.contains(row)) other.style.display = "none"; }, 20); }, true)`,
      },
      {
        how: "A script takes the tick of one provider away.",
        part: "each can be chosen",
        script: `setInterval(() => document.querySelector('[role=alertdialog] [aria-label="Codex on Lab computer"]')?.removeAttribute("aria-label"), 30)`,
      },
    ],
  },
  {
    number: 18,
    says: "A project that is on several machines stands in a list once.",
    group: "windows",
    check: checkProjectOnce,
    breaks: [
      {
        how: "A changed setting groups the projects by machine again.",
        part: "once in each list",
        value: "separate",
      },
    ],
  },
];
