# Terminal

T3 Code includes integrated terminals running on the environment's host machine, with persistent scrollback across reconnects.

## Open one on any of your machines

In the VS Code-like layout, **Terminal** in a group's **+** menu opens a terminal in the chat's folder, as a tab. Rest on it to pick another place:

- **One of your machines.** The chat's machine is first. On another machine the terminal starts in the same project if that machine has it, otherwise in your home folder. Machines that are not connected are listed but off. The tab names the machine.
- **Drawer below the chat**, which has a tick while it is open. The terminal button at the bottom right of the session list shows and hides the same drawer; what runs in it goes on.

With more than one machine connected, the arrow beside **+** in the terminal bar below a chat lists the machines too, and so does a right-click on the terminal button. The terminal then opens in that bar, below the chat. **+** itself opens one on the chat's machine.

**New terminal…** in the command palette lists the same places. It works without a chat too.

A terminal on another machine belongs to no chat, so settling or deleting a chat leaves it alone. Closing its tab ends it, also when the tab is below a chat. If the connection drops, it keeps running and comes back with the connection; below a chat its tab says **not connected** meanwhile. If T3 Code restarts on that machine, the tab opens a new shell in the same folder, below the old text. One whose tab was closed while the machine was away is listed as **still running**; click it to get it back.

## Colors

**Settings → Look → Terminal** sets the colors of the terminals in the web and desktop apps. They start with GNOME Terminal's dark look and the Tango colors.

- **Text and background**: Take a ready-made pair, or **From the theme** to follow your [theme](./appearance.md#custom-themes).
- **Color set**: The 16 colors programs use for red, green and so on, the bright ones in the lower row.
- **Your own**: Click a color to change it. `Esc` puts it back.

## Fold it, or move it

In the VS Code-like layout, the drawer has a title row with a tab per terminal.

- **Fold it** with the arrow at the left of the row, or pull the drawer's top edge all the way down. The row stays, the commands go on, and it says **still running** while one does. The arrow, a tab, the terminal button below the session list or the shortcut opens it again.
- **Move a terminal** by dragging its tab: to a side of a group for a group of its own, onto other tabs to join them, or out of the window for its own window. The tab's right-click menu does the same. The shell goes on.
- **Put it back** by dragging its tab onto the drawer, folded or not. When a chat shows no drawer, drop it on the **Terminal bar** strip at the bottom edge. Or use **Move below the chat** in the tab's menu. A terminal of another machine goes below the chat you drop it on, or from the menu below the chat you used last in that window.
- **Hide it** with the button at the right end of the row. Closing a tab ends its terminal.

## Choose a shell

Set `T3CODE_TERMINAL_SHELL` in the T3 server's environment to an executable name or full path (no quotes or arguments) to override the platform default shell for new terminals. This does not affect agent commands or project setup/settle scripts.

Example for Git Bash on Windows (PowerShell, then fully quit and reopen T3 Code):

```powershell
[Environment]::SetEnvironmentVariable('T3CODE_TERMINAL_SHELL', 'C:\Program Files\Git\bin\bash.exe', 'User')
```

> Note: Use `bin\bash.exe`, not `git-bash.exe`. Remove with `$null` to restore the default.

## Links that open a browser

When a command in a terminal on a Linux host opens a web page, such as `gh auth login --web` or a dev server's `--open`:

- **Desktop app on that host**: the page follows **Open links in** (**Settings → Agents / Providers → Browser**), which picks your default browser (the default) or a new tab in the thread's built-in browser.
- **Other hosts**, such as a server started with `t3` on a headless or remote machine: the page opens as a new tab in the thread's built-in browser, so you see it on web and mobile.
- **A terminal without a chat**: the page opens in that machine's own browser, and the terminal prints its address.

Pages that aren't `http` or `https`, such as local files, open in the host's default browser. T3 Code also prints the URL in the terminal, unless the command hides that output, so you can open it yourself if no page appears.

A `BROWSER` you set is kept, even an empty one. You can set it in your shell profile, in the environment that launches T3 Code, or in a provider instance's environment. If a provider instance removes `BROWSER`, it stays removed. Not available on Windows or macOS, or when the T3 Code data folder path has spaces or quotes. There, commands open pages as before.

## Scrollback and navigation

Each terminal retains up to **5,000 lines** and **8 MiB** of scrollback on the server.

| Action                     | macOS                              | Windows / Linux                              |
| -------------------------- | ---------------------------------- | -------------------------------------------- |
| Scroll page up/down        | `Shift+PageUp` / `Shift+PageDown`  | `Shift+PageUp` / `Shift+PageDown`            |
| Jump to start / latest     | `Cmd+Shift+Home` / `Cmd+Shift+End` | `Ctrl+Shift+Home` / `Ctrl+Shift+End`         |
| Select all retained output | `Cmd+A`                            | `Ctrl+Shift+A` (`Ctrl+A` stays shell home)   |
| Paste                      | `Cmd+V`                            | `Ctrl+V` on Windows, `Ctrl+Shift+V` on Linux |
| Next / previous terminal   | `Cmd+Shift+]` / `Cmd+Shift+[`      | `Ctrl+Alt+]` / `Ctrl+Alt+[`                  |

On iOS/iPadOS, long-press the terminal to paste or choose **Select Text**.

## fish shell

T3 Code launches `fish` with `no-query-term` to avoid startup delays, which overrides universal `fish_features`. To keep custom flags or re-enable `query-term`, export `fish_features` in the environment that launches T3 Code.
