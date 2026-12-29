/// <reference lib="dom" />
// What a check works with: the app's windows, the filled sessions by name, and real input.
import type { Locator, Page } from "playwright-core";
import { PNG } from "pngjs";

import { SMALL_WINDOW, type StartedApp, WINDOW } from "./app.ts";
import { MACHINES, type Seeded } from "./home.ts";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export type Color = readonly [red: number, green: number, blue: number];

export interface Problem {
  /** The part of the line that is broken; a break on purpose names it too. */
  readonly part: string;
  readonly measured: string;
  readonly picture: string | null;
}

/** How a line is broken on purpose, to see that its check notices. */
export interface Break {
  readonly how: string;
  /** The part that has to fail then, and does not fail without it. */
  readonly part: string;
  readonly css?: string;
  /** Runs in each window of the app as soon as it is there. */
  readonly script?: string;
  /** For what no style or script can break: a changed value that the check looks at. */
  readonly value?: string;
}

type ClientSettings = Readonly<Record<string, unknown>>;
interface SettingsBridge {
  readonly getClientSettings: () => Promise<ClientSettings | null>;
  readonly setClientSettings: (settings: ClientSettings) => Promise<unknown>;
}

export const PICTURE = "[data-chat-composer-expanded-image]";
/** For what the replay agent does: on a busy computer it starts late. */
export const AGENT_LIMIT = 45_000;
const PICTURES_PER_LINE = 4;
const ORIGIN = "t3code://app";

const escaped = (key: string) => key.replaceAll("\\", "\\\\").replaceAll('"', '\\"');

export const distance = (a: Color, b: Color) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const luminance = (color: Color) => {
  const [red = 0, green = 0, blue = 0] = color.map((value) => {
    const part = value / 255;
    return part <= 0.040_45 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

export const contrast = (a: Color, b: Color) => {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].toSorted((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

/** From 0 for a gray to 1 for a pure color. */
export const strength = (color: Color) => (Math.max(...color) - Math.min(...color)) / 255;

export const hex = (color: Color) =>
  `#${color.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

export const fromHex = (text: string): Color => [
  Number.parseInt(text.slice(1, 3), 16),
  Number.parseInt(text.slice(3, 5), 16),
  Number.parseInt(text.slice(5, 7), 16),
];

export function makeDesk(input: {
  readonly app: StartedApp;
  readonly seeded: Seeded;
  readonly artifacts: string;
  readonly repository: string;
  /** Another machine of the same person, for the groups that have one. */
  readonly machine: { readonly url: string; readonly token: string } | null;
  /** What each fresh start puts into the app's storage: the theme, for one. */
  readonly storage: Readonly<Record<string, string>>;
}) {
  const { app, seeded, artifacts } = input;
  const { main } = app;
  let line = 0;
  let round = 0;
  let broken: Break | null = null;
  let problems: Array<Problem> = [];
  let notHere: Array<string> = [];
  let first: ClientSettings | null = null;
  let lineSettings: ClientSettings = {};
  let machineConnected = false;

  const key = (name: string, machine: string = MACHINES.first) => `${machine}:owner-lines-${name}`;

  const rect = async (target: Locator): Promise<Rect> => {
    const box = await target.boundingBox();
    if (box === null) throw new Error(`Not on the screen: ${String(target)}`);
    return box;
  };

  /** Waits until nothing in the window moves for a few pictures. */
  const settle = (page: Page = main) =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const limit = performance.now() + 2_500;
          let last = "";
          let same = 0;
          const look = () => {
            const now = [
              ...document.querySelectorAll(
                "header, form, li, [data-timeline-row-id], [data-slot], [role=menu]",
              ),
            ]
              .map((element) => {
                const { x, y, width, height } = element.getBoundingClientRect();
                return `${x},${y},${width},${height}`;
              })
              .join(" ");
            same = now === last ? same + 1 : 0;
            last = now;
            if (same >= 5 || performance.now() > limit) resolve();
            else requestAnimationFrame(look);
          };
          look();
        }),
    );

  const applyBreak = async (page: Page) => {
    if (broken?.css !== undefined) await page.addStyleTag({ content: broken.css });
    if (broken?.script !== undefined) await page.evaluate(broken.script);
  };

  const picture = async (page: Page, name: string) => {
    const path = `${artifacts}/line-${String(line).padStart(2, "0")}-${name}.png`;
    await page.screenshot({ path, animations: "disabled" });
    return path;
  };

  /** Notes that a part of the line is broken, with a picture of the window as it is now. */
  const problem = async (part: string, measured: string, page: Page = main) => {
    const number = problems.length + 1;
    problems.push({
      part,
      measured,
      picture:
        number > PICTURES_PER_LINE
          ? null
          : await picture(page, `${broken === null ? "" : `broken-${round}-`}${number}`).catch(
              () => null,
            ),
    });
  };

  const resize = async (size: { readonly width: number; readonly height: number }, page = main) => {
    await page.evaluate(({ width, height }) => {
      window.resizeTo(width + outerWidth - innerWidth, height + outerHeight - innerHeight);
    }, size);
    await page.waitForFunction(
      ({ width, height }) =>
        Math.abs(innerWidth - width) <= 2 && Math.abs(innerHeight - height) <= 2,
      size,
      { timeout: 5_000 },
    );
    await settle(page);
  };

  const ready = async () => {
    await main.locator('[data-sidebar-row="top:needs-you"]').waitFor({ timeout: 20_000 });
    await applyBreak(main);
    await settle();
  };

  const reload = async () => {
    await main.reload();
    await ready();
  };

  const setClientSettings = (settings: ClientSettings) =>
    main.evaluate(async (next) => {
      await (
        window as unknown as { readonly desktopBridge: SettingsBridge }
      ).desktopBridge.setClientSettings(next);
    }, settings);

  /** The settings of this app before any line changed them. */
  const firstSettings = async () => {
    first ??= await main.evaluate(
      async () =>
        (await (
          window as unknown as { readonly desktopBridge: SettingsBridge }
        ).desktopBridge.getClientSettings()) ?? {},
    );
    return first;
  };

  const closeOthers = async () => {
    for (const page of app.pages().slice(1))
      if (!page.url().includes("#/tray-window"))
        await page.close({ runBeforeUnload: false }).catch(() => undefined);
  };

  /** The main window as after a first start: no tabs, no open menus, the usual size. */
  const fresh = async (storage: Readonly<Record<string, string>> = {}) => {
    await closeOthers();
    // On a page of its own, as the app writes its tabs again while it leaves.
    await main.goto(`${ORIGIN}/manifest.webmanifest`);
    await main.evaluate(
      (entries) => {
        localStorage.clear();
        for (const [name, value] of Object.entries(entries)) localStorage.setItem(name, value);
      },
      {
        ...input.storage,
        ...(machineConnected
          ? { "t3code:my-machines": JSON.stringify([MACHINES.first, MACHINES.second]) }
          : {}),
        ...storage,
      },
    );
    await setClientSettings({ ...(await firstSettings()), ...lineSettings });
    await resize(WINDOW);
    await main.goto(`${ORIGIN}/#/`);
    await ready();
  };

  /** Connects the second machine, once per app. */
  const connectMachine = async () => {
    const { machine } = input;
    if (machine === null) throw new Error("This group has no second machine.");
    // The app keeps the key only encrypted, and a hidden screen has no keyring.
    await app.inMain("electron.safeStorage.setUsePlainTextEncryption(true);");
    const about = { connectionId: "lab", environmentId: MACHINES.second, label: "Lab computer" };
    const saved = await main.evaluate(
      async (catalog) => {
        const { desktopBridge } = window as unknown as {
          readonly desktopBridge: {
            readonly setConnectionCatalog: (catalog: string) => Promise<boolean>;
          };
        };
        return desktopBridge.setConnectionCatalog(catalog);
      },
      JSON.stringify({
        schemaVersion: 1,
        targets: [{ _tag: "BearerConnectionTarget", ...about }],
        profiles: [
          {
            _tag: "BearerConnectionProfile",
            ...about,
            httpBaseUrl: machine.url,
            wsBaseUrl: machine.url.replace("http", "ws"),
          },
        ],
        credentials: [
          {
            connectionId: about.connectionId,
            credential: { _tag: "BearerConnectionCredential", token: machine.token },
          },
        ],
        remoteDpopTokens: [],
        disabledEnvironmentIds: [],
        pinnedEnvironmentIds: [],
      }),
    );
    machineConnected = saved;
    if (!saved) throw new Error("The app does not save the second machine.");
  };

  const row = (name: string, page: Page = main, machine?: string) =>
    page.locator(`[data-app-sidebar] [data-sidebar-row="${key(name, machine)}"]`).first();

  const project = (name: string, page: Page = main) =>
    page.locator(`[data-project-folder$="/${name}"]`).first();

  const openProject = async (name: string, open = true, page: Page = main) => {
    const band = project(name, page);
    await band.scrollIntoViewIfNeeded();
    if ((await band.getAttribute("aria-expanded")) !== String(open)) await band.click();
    await page
      .locator(`[data-project-folder$="/${name}"][aria-expanded="${open}"]`)
      .first()
      .waitFor({ timeout: 15_000 });
    const more = page.locator(`[data-sidebar-row$="/${name}:more"]`);
    if (open && (await more.count()) > 0) await more.click();
    await settle(page);
  };

  const session = (name: string) => {
    const found = seeded.sessions.find((each) => each.name === name);
    if (found === undefined) throw new Error(`No session is filled in as ${name}.`);
    return found;
  };

  const activePane = (page: Page = main) =>
    page.locator('section[data-chat-pane-focused="true"]').first();

  const tab = (name: string, page: Page = main) =>
    page
      .locator("[data-chat-pane-tab]")
      .filter({ has: page.getByRole("tab", { name: session(name).title }) })
      .first();

  const shown = async (name: string, page: Page = main) => {
    await page
      .locator('[role="tab"][aria-selected="true"]')
      .filter({ hasText: session(name).title })
      .first()
      .waitFor({ timeout: 20_000 });
    await page
      .locator("section[data-chat-pane] [data-timeline-row-id][data-message-role]")
      .first()
      .waitFor({ timeout: 20_000 });
    await settle(page);
  };

  /** Opens a session to stay, as a double click on its row does. */
  const open = async (name: string, page: Page = main) => {
    const target = row(name, page);
    if ((await target.count()) === 0) await openProject(session(name).project, true, page);
    await target.scrollIntoViewIfNeeded();
    const front = page
      .locator('[role="tab"][aria-selected="true"]')
      .filter({ hasText: session(name).title });
    // For half a second after rows moved by themselves the list takes no press, on purpose.
    for (let round = 0; round < 3; round++) {
      await target.dblclick({ position: { x: 90, y: 10 } });
      if (await comes(async () => (await front.count()) > 0, 4_000)) break;
    }
    await shown(name, page);
  };

  const selectTab = async (name: string, page: Page = main) => {
    await tab(name, page).getByRole("tab").click();
    await shown(name, page);
  };

  const editor = (page: Page = main) =>
    activePane(page).locator('[data-testid="composer-editor"][contenteditable="true"]').first();

  const paint = async (area: Rect, page: Page = main) => {
    const clip = {
      x: Math.max(0, Math.floor(area.x)),
      y: Math.max(0, Math.floor(area.y)),
      width: Math.max(1, Math.ceil(area.width)),
      height: Math.max(1, Math.ceil(area.height)),
    };
    const image = PNG.sync.read(
      await page.screenshot({ clip, animations: "disabled", caret: "hide" }),
    );
    const scale = image.width / clip.width;
    const at = (x: number, y: number): Color => {
      const column = Math.min(image.width - 1, Math.max(0, Math.round((x - clip.x) * scale)));
      const line = Math.min(image.height - 1, Math.max(0, Math.round((y - clip.y) * scale)));
      const start = (line * image.width + column) * 4;
      return [image.data[start] ?? 0, image.data[start + 1] ?? 0, image.data[start + 2] ?? 0];
    };
    return {
      at,
      /** The color that covers the most of the area. */
      most: (): Color => {
        const counts = new Map<string, number>();
        for (let start = 0; start < image.data.length; start += 4) {
          const color = `${image.data[start]},${image.data[start + 1]},${image.data[start + 2]}`;
          counts.set(color, (counts.get(color) ?? 0) + 1);
        }
        const [first = "0,0,0"] = [...counts].toSorted((a, b) => b[1] - a[1])[0] ?? [];
        const [red = 0, green = 0, blue = 0] = first.split(",").map(Number);
        return [red, green, blue];
      },
    };
  };

  /** Pastes a picture or a link into the message box, as the clipboard hands it over. */
  const paste = async (what: "picture" | "link", page: Page = main) => {
    const image = new PNG({ width: 320, height: 200 });
    image.data.fill(0xff);
    for (let start = 0; start < image.data.length; start += 4) image.data[start] = start % 251;
    await editor(page).evaluate(
      (element, { bytes, isPicture }) => {
        const held = new DataTransfer();
        if (isPicture)
          held.items.add(new File([Uint8Array.from(bytes)], "plot.png", { type: "image/png" }));
        else {
          held.setData("text/plain", "the page");
          held.setData("text/html", '<a href="https://example.invalid/page">the page</a>');
        }
        element.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: held, bubbles: true, cancelable: true }),
        );
      },
      { bytes: [...PNG.sync.write(image)], isPicture: what === "picture" },
    );
  };

  /** Waits for a state; the answer tells whether it came. */
  const comes = async (check: () => Promise<boolean>, within = 4_000) => {
    const limit = performance.now() + within;
    do {
      if (await check()) return true;
      await main.waitForTimeout(40);
    } while (performance.now() < limit);
    return false;
  };

  const workspaceWindow = async (id: string) => {
    const heading = main.locator('[data-sidebar-row="workspaces"]');
    if ((await heading.getAttribute("aria-expanded")) === "false") await heading.click();
    const before = new Set(app.pages());
    await main.locator(`button[data-workspace="${id}"]`).dblclick();
    let opened: Page | undefined;
    await comes(async () => {
      opened = app.pages().find((page) => !before.has(page) && page.url() === "about:blank");
      return opened !== undefined;
    }, 20_000);
    if (opened === undefined) throw new Error(`The window of the workspace ${id} did not open.`);
    await opened.locator("[data-app-sidebar] [data-sidebar-row]").first().waitFor();
    await applyBreak(opened);
    await settle(opened);
    return opened;
  };

  const settingsWindow = async (page: string) => {
    await main.evaluate(
      (path) =>
        (
          window as unknown as {
            readonly desktopBridge: { readonly openSettingsWindow: (path: string) => unknown };
          }
        ).desktopBridge.openSettingsWindow(path),
      `/settings-window/${page}`,
    );
    let opened: Page | undefined;
    await comes(async () => {
      opened = app.pages().find((each) => each.url().includes(`#/settings-window/${page}`));
      return opened !== undefined;
    }, 10_000);
    if (opened === undefined) throw new Error("The settings window did not open.");
    await opened.locator("main h1").first().waitFor();
    await applyBreak(opened);
    await settle(opened);
    return opened;
  };

  return {
    app,
    main,
    seeded,
    repository: input.repository,
    WINDOW,
    SMALL_WINDOW,
    key,
    escaped,
    rect,
    settle,
    resize,
    reload,
    ready,
    fresh,
    closeOthers,
    connectMachine,
    /** Settings of this computer's app that this line's next fresh start has. */
    withSettings: (settings: ClientSettings) => void (lineSettings = settings),
    machine: input.machine,
    row,
    project,
    openProject,
    session,
    activePane,
    tab,
    shown,
    open,
    selectTab,
    editor,
    paint,
    comes,
    paste,
    workspaceWindow,
    settingsWindow,
    applyBreak,
    picture,
    problem,
    brokenValue: () => broken?.value ?? null,
    /** A part that this computer or this program cannot check, with the reason. */
    notCheckedHere: (reason: string) => void notHere.push(reason),
    begin: (number: number, onPurpose: Break | null) => {
      round = onPurpose === null ? 0 : round + 1;
      line = number;
      broken = onPurpose;
      problems = [];
      notHere = [];
      lineSettings = {};
    },
    found: () => ({ problems, notHere }),
  };
}

export type Desk = ReturnType<typeof makeDesk>;

export interface OwnerLine {
  readonly number: number;
  /** The owner's own sentence. */
  readonly says: string;
  /** Lines of one group share an app; the groups run side by side. */
  readonly group: "list" | "chat" | "typing" | "look" | "windows";
  readonly check: (desk: Desk) => Promise<void>;
  readonly breaks: ReadonlyArray<Break>;
}
