# Updating T3 Code

T3 Code clients and servers can run on different machines and must share a compatible orchestration protocol. When a server or provider is behind, the sidebar update button (in the VS Code-like layout the gear and the bell below the session list) and **Settings → Updates** handle updates.

## Update everything at once

On a machine that is always on (up about 22 hours a day for two of the last three days), the desktop app and the T3 Code background service download updates for their current track in advance. On other machines, such as laptops and new installs, updates download when you choose to update. Preparing an update leaves the app and server running. Choose when to install it, since restarting can interrupt work. The desktop app also waits for you when Windows or NetworkManager marks the connection as metered.

Click the **Update** button at the bottom of the sidebar (web or desktop) to update outdated providers, behind servers, and the desktop app in one step. While agents update, the button shows the progress; point at it, or tap it, to see each one. A failed update stays on the button until you dismiss it.

In the VS Code-like layout, choose **Update to …** in the menu of the gear at the bottom of the session list, or **Update…** under the bell beside it. A number on the gear says that an update is ready. The row says in words how far a running update is, or what failed; click it, or the bell, for each machine and to retry.

- Hover to preview what will update; click while running to view per-machine progress or retry failures.
- The window is a table: a row for each machine, a column for T3 Code and one for each agent program with an update. Tick what you want, cell by cell, or with the tick of a machine, a column or everything (upper left). The computer you are on can be left out too; the others still get the new version. Updating only agent programs restarts no server.
- Everything starts ticked except **T3 Code** on machines where threads are running, because its restart interrupts them. Tick it if you want it anyway. A Codex you installed yourself starts unticked while a Codex chat runs there. A thread that starts later changes no tick, but the line at the bottom counts what would be interrupted.
- A machine that runs the background service and has the desktop app updates both: **Server, app**, or **App** when only the app is behind. If the app is closed there, it is updated and stays closed. If it is open, it saves what you typed, restarts, and brings its windows back.
- Some apps need you at that machine; rest the pointer on **Server** to see why. A Debian package needs your password once (run `t3 update` there), and on macOS you install the new version yourself. An open Windows app older than 0.1.17-rev.7 needs a restart there.
- An app with unsaved settings or a half-written answer to a question does not restart. Finish that there, then choose **Retry**.
- A machine that can't be updated from here stays in the table, gray, with the reason. A machine that isn't connected isn't listed; it gets its row when it connects.
- Before a server restarts, agents finish the step they are in, such as a command or an edit, and start no new one. This takes a minute or two as a rule and ten minutes at most. The window then says **Waiting for 3 sessions to finish their step**; choose **Update now** to restart at once. Steps that already run for over ten minutes, background commands and open questions of an agent are not waited for. An open question of a tool, such as one from an MCP server, can hold the update until the ten minutes are over. With Cursor, Copilot, OpenCode, Pi, Muse, and many Codex commands, T3 Code can't hold back the next step, so the wait can take longer.
- A desktop app that runs its own server waits the same way before it restarts for its own update. A notice shows how many sessions it waits for, with **Update now**.
- The wait does not apply when you run `t3 update` in a terminal, or when the desktop app asks to update its older [background service](./background-service.md) along with itself.
- Choose **Later** on the desktop restart countdown to restart when ready.

## Continue threads after restarts

**Settings → Sessions → Limits and restarts → Continue after a restart** is enabled by default. After an update, crash, or reboot (once T3 Code starts again), supported active threads automatically resume—and threads waiting on subagents or monitors are woken and notified that background work stopped.

- Threads waiting for your approval/answer/secret—or archived, snoozed, or settled—are not auto-resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.
- Updating from V1? Read [Threads from older T3 Code versions](./thread-migration.md).

## Update a connected server manually

| Situation                           | Action                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Background service / desktop server | Open **Settings → Updates → Choose what to update** (desktop hosts relaunch automatically).           |
| Installed `t3` CLI                  | Run `t3 update <version>` on the host (then `t3 service restart` if you declined the restart prompt). |
| `npx` server                        | Stop the server and relaunch with `npx t3@<version>` and your usual flags.                            |
| Package manager (Nix, AUR)          | Update via your package manager.                                                                      |

Each server checks npm/Homebrew/pnpm using its own local registry and proxy settings.

## Update providers

Open an agent in **Settings → Agents / Providers → Accounts and models** and click **Update**, or update several at once with **Settings → Updates → Choose what to update**. Running chats keep using their current CLI until they end. Only a Codex you installed yourself, for example with npm, waits: its update stops with a message while a Codex chat runs. New sessions and model catalogs refresh automatically. (**Look for agent updates** in **Settings → Updates** must be enabled to fetch model catalog updates.)

Turn on **Install them automatically** in **Settings → Updates** to install compatible updates when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires **Look for agent updates**).

## Mobile updates

- Update connected environments and providers from **Settings → Environments** on mobile. An account's own page in **Settings → Agents / Providers → Accounts and models** can also install a recommended version and copy the update command, and **Update all** at the top of **Providers** updates every provider that is behind on the environments you have selected. It leaves out environments you can only view and installations T3 Code can't update itself, and it is hidden while a project is selected.
- Update the mobile app via the App Store or Google Play (background over-the-air updates apply on next app switch and preserve drafts/queued messages).
- When a newer store release has been out for about half a day and your device has not installed it, the thread list shows **Update available**. Dismissing it hides that release; **Settings → About** keeps the link.

## Troubleshooting

- **Version mismatch**: Update whichever side (app or server) the connection notice names.
- **Failed update**: Retry once; confirm you updated the host machine (not just the client) and that only one server owns the T3 home directory.
- **Update refused: run the command from the refusal on the server machine**: A background service last started by an older version may roll an update back when its database upgrade takes long. After an earlier timeout, or with a large database, the server refuses the update from the app and keeps running. Update on the host once instead, in a terminal outside T3 Code, since stopping the service closes T3 Code's terminals. It has no time limit but makes no backup, and the server is down until the upgrade ends. On Linux:
  1. Stop the service: `systemctl --user stop t3code`.
  2. Copy the database file that the message names, with any `-wal` and `-shm` files beside it. For the default T3 home: `mkdir -m 700 ~/t3-backup && cp ~/.t3/userdata/statev2.sqlite* ~/t3-backup/`. Versions before 0.1.0 use `state.sqlite` instead of `statev2.sqlite`.
  3. Run the command from the message (`t3 update --yes --base-dir <T3 home>`). It returns right away and the service finishes the upgrade; follow "Upgrading database (N of M)" in `userdata/logs/boot-service.log` in that T3 home. If the upgrade is interrupted, finished steps are kept and only the interrupted one starts over. Later updates can run from the app again, however long the database upgrade takes.
- **T3 Code → mt3 on Windows**: After the update to the first version named mt3, pin the app to the taskbar again. If other computers in your home network can't reach this one, open **Settings → Machines → Set up this computer** and allow the network again: Windows gave the permission to the program's old name.
- **macOS Alpha → Beta**: Open `/Applications/T3 Code (Beta).app` manually and re-pin it to the Dock.
- **Desktop won't start?** If the recovery window reports an incompatible migration history, use the build that last wrote to the database or install a compatible update. Select **Update** if available or **Copy details** for a bug report.

### Update refused: old service launcher

An app update replaces the server process, but an older background service launcher keeps running until the service restarts. Launchers from before `0.1.17-nightly.20261217.6373` (or launchers whose version cannot be verified) can damage the database if an update rolls back, so T3 Code refuses the remote update and leaves everything running unchanged.

#### If the error gives a `t3 service restart` command

Your service definition already points to a safe launcher, and only the old launcher process is still running. Run the `t3 service restart` command from the error on the server machine (keeping its `--base-dir` flag if shown), wait for the server to reconnect, and update from the app again. You do not need the manual steps below.

#### Manual update on the server

Use these steps when a restart is not enough or the running launcher could not be verified.

> **Warning:** This manual update path makes **no automatic database backup**. Do not skip the backup step below.

First, identify the T3 home directory (`<T3 home>`) and database path for the service:

- The default T3 home is `~/.t3` on Linux/macOS and `%USERPROFILE%\.t3` on Windows (`$HOME\.t3` in PowerShell).
- If the service uses a custom home, run `t3 service status` or inspect the installed service definition:
  - **Linux**: Check `T3CODE_HOME` in `systemctl --user cat t3code.service` (`~/.config/systemd/user/t3code.service`).
  - **macOS**: Check `T3CODE_HOME` in `~/Library/LaunchAgents/com.t3tools.t3code.service.plist`.
  - **Windows**: Check the `--base-dir` argument in the `t3code-<domain>-<user>` task's action in Task Scheduler.
- The database is `<T3 home>/userdata/statev2.sqlite` (versions before `0.1.0` use `state.sqlite`).

Then follow these steps in order:

1. **Disconnect all T3 Code SSH environments for this home** on every desktop before stopping the service. Keep them disconnected on every desktop until recovery is complete, so a desktop SSH environment does not reconnect and start another server against the same database while the service is stopped. Regular SSH terminals can stay open.
2. **Stop the running service** while keeping its service definition installed:
   - If you started `__service-launcher` in the foreground, press `Ctrl-C` in its terminal.
   - **Linux**: Run `systemctl --user stop t3code.service`. Keep the unit installed.
   - **macOS**: Run `launchctl bootout gui/$(id -u)/com.t3tools.t3code.service`. Keep the plist (`~/Library/LaunchAgents/com.t3tools.t3code.service.plist`).
   - **Windows**: Open Task Scheduler, find the `t3code-<domain>-<user>` task (for `%USERDOMAIN%` and `%USERNAME%`), **disable** it, and then **End** it. Keep the task.
3. **Wait for both the launcher and server processes to exit completely** before touching the database:
   - **Linux**: Confirm `systemctl --user status t3code.service` shows the service is inactive with no running processes.
   - **macOS**: Confirm `launchctl print gui/$(id -u)/com.t3tools.t3code.service` reports that the service could not be found (plain `bootout` can return before shutdown finishes).
   - **Windows**: Confirm the task shows Ready/Disabled in Task Scheduler and no `t3.exe` process for this home is still running.
4. **Copy the database with its `-wal` and `-shm` files** (this path makes no automatic backup):
   - **Linux / macOS** (replace `~/.t3` with your `<T3 home>` and `statev2.sqlite` with `state.sqlite` if pre-0.1.0):
     ```sh
     mkdir -m 700 ~/t3-backup && cp ~/.t3/userdata/statev2.sqlite* ~/t3-backup/
     ```
   - **Windows (PowerShell)** (replace `$HOME\.t3` with your `<T3 home>` and `statev2.sqlite` with `state.sqlite` if pre-0.1.0):
     ```powershell
     New-Item -ItemType Directory "$HOME\t3-backup" -ErrorAction Stop | Out-Null
     Copy-Item "$HOME\.t3\userdata\statev2.sqlite*" "$HOME\t3-backup\" -ErrorAction Stop
     ```
   Use a new backup directory name if `t3-backup` already exists so you never overwrite an earlier backup or mix `-wal` files from different runs. Verify that the main database file and any `-wal` and `-shm` files beside it were copied.
5. **Run the update in a fresh terminal outside T3 Code** (a fresh PowerShell window on Windows):
   - **Linux / macOS**:
     ```sh
     t3 update --yes --base-dir ~/.t3
     ```
   - **Windows (PowerShell)**:
     ```powershell
     t3 update --yes --base-dir "$HOME\.t3"
     ```
   Replace `~/.t3` / `$HOME\.t3` with your `<T3 home>` so an outside shell's `T3CODE_HOME` cannot redirect the update. Pass `--channel nightly` if this host tracks Nightly, or pass an exact release (`t3 update <version> --yes --base-dir <T3 home>`).
6. **Check and repair the service**: With the updated `t3` CLI and the same `--base-dir`, check `t3 service status --base-dir <T3 home>`. If the service is stopped, disabled, or missing (including on Windows after disabling the Task Scheduler task), run `t3 service install --base-dir <T3 home>`. Once the service is running again, you can reconnect the T3 Code SSH environments from step 1.
