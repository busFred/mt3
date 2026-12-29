# Built-in browser

T3 Code includes a built-in preview browser beside your conversation so you and your agents can inspect local dev servers, annotate UI issues, record flows, and test web apps without leaving the thread.

## Open and navigate

- Open the right panel in a thread and choose **Browser** (or click a running dev server in the thread's **Servers** list).
- **Local vs. remote**: On the desktop app, tabs for your local environment run natively. On web, mobile, or remote environments, tabs stream from the host's headless Chromium (~120 MB one-time download; see [Browser host setup](./remote-access.md#browser-host-setup)). On desktop, tabs you open for a remote environment can also load locally over the [preview tunnel](./remote-access.md#browser-on-a-remote-environment).
- **Passkeys**: Streamed tabs can't use passkeys from the device you're viewing on. If nothing answers a passkey sign-in or registration you start, it fails after about 30 seconds. Use another sign-in method or your own browser.
- **Find on page**: Press `mod+f` inside a desktop browser tab (or use its **⋮** menu if the page intercepts `mod+f`).
- **Default browser (macOS)**: You can set the desktop app as your [default web browser](./default-browser.md).
- **From the terminal**: On Linux hosts, pages that commands in a thread's terminal open, like sign-in links, can open as tabs here. On the desktop app this follows **Open links in** ([details](./terminal.md#links-that-open-a-browser)).

## Open in another browser

Right-click a web link, or an HTML, PDF, picture or video file, to open it in a browser. Files have this in the chat, the file list, the Diff pane and on their tab.

- **Desktop**: **Open in browser** lists the built-in browser, your default browser, and every browser installed on the computer you sit at. With only one browser installed, or on macOS, the menu has just **Open in integrated browser** and **Open in default browser**. A browser you install while T3 Code runs appears after you restart it.
- **Web**: **Open in default browser** opens a new tab.
- **Files on another machine** open the same way. The machine must be connected.
- **The address of a file** works for one hour, for anyone who has it and can reach that machine. It stays in the browser's history. For an HTML page in the project it also opens the pictures, styles, scripts and similar files in the page's folder and the folders below it, but no hidden files. For any other file it opens only that file.

Agents cannot open these browsers.

## Profiles, viewports, and settings

Configure defaults in **Settings → Agents / Providers → Browser**:

- **Profiles**: Maintain separate cookie/storage profiles, and choose the **Profile** new tabs use. Desktop users can copy signed-in cookies from Chrome, Safari, Firefox, Zen, or Helium ([Import browser sessions](./browser-import.md)).
- **New tabs**: Set the **Size** (fill, or a phone/tablet size), the **Zoom**, and **Light or dark**.
- **Links & search**: Configure **Open links in** and **Search with**.

## Pick elements, annotate, and record

- **Element picker & annotations**: Pick elements or annotate regions on the page to attach them directly into the composer as inline context chips.
- **Screen recordings**: Record browser interactions directly from the tab toolbar. Configure **Smoothness**, **Show key presses**, and **Show mouse clicks** in **Settings → Agents / Providers → Browser**.

## Agent browser access

Agents can open tabs, navigate, click, type, inspect accessibility snapshots, and take screenshots using T3 Code's `preview_*` tools.

- Toggle **Settings → Agents / Providers → Browser → Agents can use the browser** (choose **⋯** to make it different for some machines or projects; takes effect when the next agent session starts). When it is off, T3 Code also stops turning on [Claude in Chrome](./providers-claude.md#claude-in-chrome) automatically. Your own Claude in Chrome settings, such as `--chrome`, still apply.
- **Floating preview**: By default, agent-opened tabs float over chat, and closing the right panel floats its browser tab (**Settings → Agents / Providers → Browser → Show it when an agent opens it**). In the VS Code-like layout the float lies over the chat, which keeps its place; drag it by its title bar. Turn this off to open agent tabs in the right panel instead and to close the panel without a float.
- **Take control**: Click **Take control** before interacting with an agent's tab, and release control when you want the agent to resume.
