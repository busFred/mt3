# Remote architecture

Each connection joins a client to one environment over HTTP and WebSocket. Direct access, Tailscale,
SSH, and T3 Connect change how the client reaches the server; they do not introduce a different
execution model.

## Identity is independent of the route

- An environment keeps its ID across restarts and endpoint changes. Repository identity can
  correlate clones across environments (preferring `upstream` for PR features, grouping forks by
  `origin`), but work never silently crosses environments.
- [Environment ID initialization](../../apps/server/src/environment/ServerEnvironment.ts) publishes
  atomically and retains repair state so concurrent initializers choose the same winner; do not
  sweep that recovery state as temp cleanup.
- **Routes are untrusted hints.** Only the connecting client can prove reachability. Never fall back
  to loopback when a shareable endpoint is unavailable (loopback names the client's own machine).
  Verify a direct or learned route answers as the expected environment before sending credentials,
  and never let a token paired over HTTPS downgrade to plain HTTP.
- Pull request routing trust covers the saved route set: adding or changing a route revokes trust;
  reordering does not.

## Peer links

A [peer link](../../apps/server/src/peer/PeerLinks.ts) lets one environment's agents work in another
by signing in to the target's `/mcp` as an ordinary OAuth client (`t3code-peer-link`). The receiving
side lists and revokes it in Sharing & access like any other session, and owns its expiry/renewal.

- **Mode ceilings always narrow.** Forwarded calls carry the calling agent's modes in
  `T3-Mode-Limit`, which the receiving `/mcp` can only intersect downward with the link's approved
  access.
- **Non-full-access links are fenced by `linkOrigin`.** Threads launched by a peer link (and their
  derived forks, subagents, and spawned threads) carry an immutable `linkOrigin` stamp enforced in
  shared access rules ([`mcp/linkOrigin.ts`](../../apps/server/src/mcp/linkOrigin.ts)). Below full
  access, linked work can mutate only threads with the same origin, cannot touch projects, settings,
  scheduled tasks, or further links, and skips project setup scripts and worktree layout commands
  (in a project that declares a layout, a worktree launch or handoff for such a thread fails;
  restoring a missing folder brings back plain checkouts). Full-access links are not fenced because
  their agents already run as the receiving OS user. Being unfenced only answers who asked: a
  layout command still runs only with a person's approval of its text, and for an agent only from
  a thread in Full access, both checked in
  [`TaskFolders`](../../apps/server/src/workspace/TaskFolders.ts) at every run.
- **`allowLinkedAgents` is a preference.** Off, `/mcp` answers link sessions with the same 403 as a
  managed policy that turns links off. The other link routes still work, so a full-access link can
  still sign a client in here: it keeps agents away, not a hostile machine.
- **The receiving side owns the deadline.** The linking side stores the `T3-Link-Expires-At` each
  call returns, earlier or later, only while the link still holds the token it was for, and never
  extends a link on its own. A call goes out even after the stored expiry passes, so a renewal
  there takes effect at once; `POST /api/peer-links/refresh-expiry` asks for it right after one.
  The pairing code can give the session another lifetime or never; renewal slides by it and never
  moves an expiry earlier. The linking side reads the session id from its token's signed but
  unencrypted claims and reports it as `peerSessionId`, so a client with access on the receiving
  side can renew that session there.
- **A link back is a second link.** Each is made as a single link is, with a code minted on the
  side being linked to ([`linkBatch`](../../packages/client-runtime/src/linkBatch.ts)). The web
  client can leave an [app invite](./04_environment-auth.md#scoped-sessions-and-delegation)
  ([`appInvite`](../../packages/client-runtime/src/appInvite.ts)) when the link back is full
  access. `t3 environment link --bidirectional` links through `POST /api/peer-links/link`, which
  keeps a link a side already has rather than replacing its working token. It
  checks that the other side has renew, spends one standard code for a session that must manage
  access there, shortened to minutes, and has the other side link back. Linked environments are
  always on since 0.1.16; `POST /api/peer-links/enable` and the link's `enableLinkedEnvironments`
  stay only so a machine on an older version can still ask, and turn nothing on.
- **Namespace idempotency keys.** All callers on the linking side share one session on the receiving
  side, so idempotency keys must be hashed with the caller's namespace before forwarding.
- **The receiving side says when a delegated task ended.** `t3_thread_wait` there names the run that
  answers, by the rule for a task on one machine: what the thread queued to itself holds the task, and
  for its first run so does any message sent before its work ended. A machine on an older version still
  ends the task with its first turn, whatever version the parent runs.
- **Clients read linked threads as standard thread streams.**
  [`PeerThreadRelay`](../../apps/server/src/peer/PeerThreadRelay.ts) proxies the same stream format
  read-only so there is no second transcript schema to maintain.

## Updating skills on every machine

After a [send](../../apps/web/src/settingsWindow/agentFiles/send), the app that sent asks each of the
user's machines itself and keeps the open ones on its own device, as a removal does. No machine makes
another run something: a wanted version in the shared settings could be written by any of them. A
request names a marketplace and plugins, never an address or a path, so a hostile machine can at most
make others fetch what they already have from where they already get it.

## The same skills on every machine

[Skill sync](../../apps/web/src/settingsWindow/agentFiles/sync) goes further. The app carries the
pushed files from the machine with the linked repository to the others, so those need no sign-in to Git, and
no Git. That machine is trusted with all the others, which is why only the user's own machines take part,
and only while the switch is on. An agent's link leads to `live`, and that to a version, all in
`~/.agents/.t3-code-skills`:

- `versions/<plugin>/<tree>` is written once, beside its place and then renamed, and never again. Its name
  is what Git calls its files, so a changed one is known by itself and there is no record that can be wrong.
  A second one of the same files gets `-2`. Nothing deletes a version; one takes about 1 MB.
- `live/plugins/<plugin>` and `live/skills/<skill>` are the only things an update changes, each by a rename.
  So a stop at any step leaves links to whole versions, and the next round finishes. Windows is the exception
  below.
- `kept` has changed versions the user moved aside with a click.
- `unfinished` has what is being made. Only what has the exact name T3 Code gives there is ever deleted.

In an agent's folder T3 Code only creates links that are missing, with a call that fails if something is
there. It replaces and removes nothing, so a link that leads nowhere stays when a plugin is removed; all
three agents skip it. Traps, tried on Linux with Claude 2.1.358, Codex 0.180.0, Muse 1.5.5 and Antigravity
1.6.5:

- Claude and Codex take a link to a whole plugin, Muse only one to each skill. Muse knows a skill by its
  name alone and lists only the first of two.
- Only Claude runs a plugin's hooks from a link. Codex and Muse skip them without a word.
- An installed plugin of the same name hides the link in Claude and shows twice in Codex and Muse. So
  that agent gets no link, and "Send to agents" still updates the installed one.
- Antigravity lists a plugin link only with its own `plugin.json`, and the private folder of T3 Code's
  sessions takes over no plugins. Links to single skills were not tried: that needs a sign-in.
- A running Claude session keeps the text it loaded; a new one has the new text.
- Claude gives the model the path of its own link, Codex the real path of the version. A Codex session from
  before an update can still change the version that was left. Hence versions left less than 14 days ago
  are looked at too; the time a version was left is the time of its folder.
- Python writes `__pycache__` beside a plugin's scripts, and Mac and Windows write `.DS_Store`, `Thumbs.db`
  and `desktop.ini` into folders that are opened. Only those are no change by the user. In files that arrive
  they are not overlooked. A repository with `__pycache__` is refused; the others go along as any file, and a
  change of one is then a change.
- On Windows the links are junctions: symbolic links need Developer Mode or administrator rights. A junction
  must be absolute and stay on the drives of one computer. So the whole machine is refused when `~/.agents`
  is in a network folder, and an agent whose folder is in one is "Not supported"; `notes` in the state says
  why. The repository can be on any drive, since no link leads to it.
- Node makes a junction in two steps, a folder first, and a stop in between leaves the folder. In an agent's
  folder that would pass for the user's own forever. So a junction is made in `unfinished`, or for an agent
  in `.t3-code-skill-links` beside its skills folder, which is on the same drive, and then renamed. What is
  left there goes only if it has T3 Code's exact name and is an empty folder or a link into `live`. If the
  folder for links is a link itself, nothing is read, made or removed there.
- Node's rename on Windows fails at a folder or link, but replaces a file. T3 Code looks for one right before.
- Windows can't rename one link over another. So the old one goes first, and after a stop right then there
  is none until the next round. If the new one can't take its place, the old one is made again.
- Windows takes names that differ only in capitals for one. Of two such plugins the later is refused, of two
  such skills only one gets a link in `live/skills`, so Muse gets only one of their plugins, and a plugin whose capitals changed keeps its links.
  Its folder in `versions` keeps the old capitals, so names and paths are compared with `isSameName`.
- Windows refuses to move a folder with an open file. T3 Code tries for two seconds and then says so; a
  changed version stays where it is, and its line comes back.
- Files on Windows don't say that they are programs, but Git's name for a version counts that. So `programs`
  has a list for each version there. With a lost list, a version counts as changed.
- Files with a name Windows can't have, or that differ only in capitals, are refused before any is written:
  `a:b` would become a hidden part of `a`.
- All three find skills behind a junction. Codex's loader follows links, and Rust counts a junction as one; so
  does Bun, which Claude runs on. Muse 1.5.5 was tried in Windows Sandbox on 2026-12-30, also with a junction
  that leads to another.
- Two apps with different versions in mind switch back and forth until both have asked the repository.
- The lock beside it is an SQLite file, because the system frees that lock when its process dies.
- A skill name in `live` stays with its plugin until that one no longer has it, also when the plugin left
  the repository and another one took the name.
  One exception, left as it is: on Windows a link is removed and then replaced. A stop between the two
  frees the name, and with two plugins that have it, the first in the repository gets it.
- A click carries a digest of the version it is about and of the one it would bring, and is refused when
  either is different now. Only the app can know whether the repository is still linked, so it asks again
  before a click goes out.
- What could not be read is "unknown", never up to date. While the repository can't be read, nothing is up
  to date, since nobody knows the newest version.
- The machine with the repository hands out only plugins of the commit it offered last, and the app passes on
  only those, whatever a machine asks for. The switch, the list of machines and whether the
  repository is still linked are read again before each send.

## Hosted web is a client

The hosted web app stores its connection catalog in the browser and connects directly to each
environment without proxying traffic. A [hosted pairing URL](../../apps/web/src/hostedPairing.ts)
puts the backend target in the query and the pairing secret in the URL fragment so the secret never
reaches the hosted origin, then strips it from history.

## Desktop previews tunnel loopback

A desktop webview for a remote environment keeps `localhost` URLs and tunnels loopback connections
through `/api/preview/tunnel` on the environment's own origin:

- **Fixed SOCKS5 proxy, not PAC.** Chromium ignores PAC scripts for loopback hosts. Use a fixed
  proxy that routes only loopback through the tunnel (excluding link-local addresses) and never
  falls back directly—a failed or disabled tunnel must error rather than silently load the
  reviewer's own localhost.
- **Media tickets and local-owner check.** Desktop main holds no environment credentials, so the
  renderer supplies a media ticket per connection (also tracking route switches). Because Chromium
  cannot authenticate to SOCKS5 and a forwarded port is a plain local port, on Linux and macOS both
  listeners serve only connections the system attributes to the current OS user (`/proc/net/tcp`
  on Linux, `lsof` on macOS), and a connection whose owner cannot be read is refused. On Windows
  the listeners do not check the owner.

## Access and process ownership are separate

- Tailscale supplies an endpoint for normal pairing; auth remains the environment's responsibility.
- [SSH cleanup](../../packages/ssh/src/tunnel.ts) stops a remote server only if the launcher started
  it; a server discovered already running must survive client disconnect.
- Remote servers outlive client releases. Clients negotiate features via advertised capabilities
  rather than assuming version parity. Process replacement uses the
  [update protocol](./07_server-updates.md).

## Folders of another machine in a file window

[`RemoteFolder.ts`](../../apps/desktop/src/shell/RemoteFolder.ts) opens `sftp://` addresses where SSH answers, and
otherwise the address under which the server there hands the folder out. The traps of the first way:

- `xdg-open`, `gio open` and Electron's `openExternal` fail on Linux for a host that is not mounted yet: they
  look for a program registered for `sftp`, and no file manager registers. So the default file manager is
  asked for by name and started with the address. KDE's `kde-open` handles it itself.
- WinSCP downloads the folder when the address has no final slash, and reads its own settings after a `;`.
- Linux's file managers run `ssh`, so they get the alias. WinSCP gets what `ssh -G` says it stands for, and
  cannot go through another host.
- The port check runs once per click and is skipped for a way over another host, which it cannot test.
- Agents cannot open file windows: not supported for any provider. It is a view for a person at the screen.

The second way is WebDAV on the server's own port ([`folders/`](../../apps/server/src/folders)):

- **The address is a key and lands in lists of recent files.** It is signed, names one folder and one session, and
  every request asks whether that session still lives and holds `terminal:operate`. It has no end of its own, or
  file windows would collect dead entries. Its requests are neither traced nor logged: `Destination` holds it too.
- **The route answers before the CORS layer.** That layer's answer to `OPTIONS` has no `DAV` header, and GVfs then
  says "Not a WebDAV enabled share". Pages of other sites get no permission from it, so browsers keep them out.
- **Every name is found step by step and checked as the real path**, so links, 8.3 names and letter case are resolved
  before the check. On Windows no link is followed: resolving one that leads to a share sends the user's sign-in there.
- **Folders that hold the server's own files are not moved, copied or deleted**: in another place the check would
  not know those files.
- **A save goes to a `.<id>.t3-part` file beside the target, then replaces it by a rename.** The file is noted in
  `folder-uploads` of the state directory before it exists, and the next start removes the noted ones and no others.
- **On Windows too, though there a rename loses rights set by hand on that one file and its other streams** (such as
  the mark "from the internet"). Accepted: the new file inherits the folder's rights, and a rename never mixes texts.
- **All changes wait in one queue for the last check and the replacement.** The same file can be reached through
  several opened folders, and a folder above it can be renamed, so a queue per file would let one save undo another.
  A folder into which an upload runs is neither moved nor deleted.
- **A file's version has the time of its last change (`ctime`)**: programs set the modification time back.
- **A folder never replaces or merges with one that is there**, though WebDAV allows it: that deletes files.
- **SSH comes first, and the address is asked for only when SSH is silent**, so a slow server never holds up SSH. SSH
  gets one second then, because Windows' firewall drops the attempt silently.
- **Not over a forward of our own SSH connection.** SSH answers there anyway, the local port changes, and after the
  app ends another program could take the port and be sent the key. The server cannot tell such a forward from a
  program on its own machine, so this is decided in [`remoteFolder.ts`](../../apps/web/src/remoteFolder.ts).
- KDE calls WebDAV `webdav://`, GVfs `dav://` and WinSCP `http://`. The opened folder has a `displayname`, or the
  file window would show the key as its title.

## Links and files in the computer's own browsers

[`InstalledBrowsers.ts`](../../apps/desktop/src/shell/InstalledBrowsers.ts) lists them on Linux and Windows and
starts one. The decisions and traps:

- **The page names a browser by its id, never a command.** The desktop app looks the id up in a list it makes
  itself, takes only `http` and `https`, and starts the program with an argument list, never through a shell.
- **A file's address uses the connection's own `httpBaseUrl`,** which this computer already reaches: a private
  address, SSH's local forward or the tunnel's name. Never pass it through `useOpenInSystemBrowser`, which
  would take the forward's `127.0.0.1` for the other machine's own and forward it again.
- **Ask for the path relative to the folder.** Only then does the address of an HTML page also serve the files
  beside it. An absolute path outside the folder serves that one file.
- **The address stays in the browser's history.** It is signed and needs no sign-in, so its limits in
  [`AssetAccess.ts`](../../apps/server/src/assets/AssetAccess.ts) are the protection: one hour, and one file, or
  for a page the previewable, not hidden files in its folder and below. Never widen them for this menu.
- T3 Code's own process has `CHROME_DESKTOP` set, by which Chromium browsers take themselves for T3 Code, so
  started programs do not get it.
- macOS offers only the default browser: nothing lists the others yet.
- Agents cannot open these browsers: not supported for any provider. It puts a window on a person's screen.

## Set up this computer

[`ComputerSetup.ts`](../../apps/desktop/src/setup/ComputerSetup.ts) changes the system with administrator
rights, so its shape is a security boundary:

- **Only by a person's click in the app's own window.** Never add a server call, an MCP tool, a CLI command or
  a scheduled task for it. It refuses while a custom frontend is loaded.
- **What runs elevated is fixed text** ([`linuxScripts.ts`](../../apps/desktop/src/setup/linuxScripts.ts),
  [`windowsScripts.ts`](../../apps/desktop/src/setup/windowsScripts.ts)). Linux gets it as an argument, with
  constants only, and the app's own path for the AppArmor profile. Windows gets a command under 2,000
  characters, as its prompt may not take more, and a file in the user's temp folder. The command holds the
  file's hash, reads the file once and runs only that text, from memory. Values stand in it as base64 of JSON.
- The elevated PowerShell sets `PSModulePath` before any command, even `Join-Path`. Otherwise a module in the
  user's folder runs elevated. It runs in the global scope, or the firewall commands ignore the error setting.
- **An undo takes back only what the switch changed.** Rules of Windows that were turned off are noted in
  `HKLM\SOFTWARE\T3Code\ComputerSetup`, the rest in `computerSetupAdded` of the desktop settings, and the
  lines of `service.env` with their values in `computerSetupEnv`: one with another value stays. What was
  there before the page has no switch.
- **The service takes over how the network reaches the app now**: before a first install the page writes what
  `service.env` does not name yet. `t3 service install` alone would shut the network out. While the app runs
  its own server, a change of the network goes into those entries too, or the service would undo it.
- **Rows follow the server that runs now**, which after "Use the app's own server this time" is not the
  installed service. The firewall rule names one program, so after a change of server it is shown as made for
  the other one. It is not moved at the start of the app, as that would ask for administrator rights.
- **What cannot be read is `unknown`, never off**, and has no switch. A read-back after each change decides
  what the page shows, not the exit code.
- **Windows' firewall takes seconds per question**, over 20 in all on a slow computer. A change therefore does
  not read it first, and the script asks only about rules that can still change the answer. An empty result is
  an error in PowerShell: only `CmdletizationQuery_NotFound…` means "no such rule".
- **`t3 service stop` disables the service.** On Windows and macOS the row then says that it is set up and not in
  use. On Linux it is off, and the switch enables the service again.
- **Our firewall rule can be there and not count.** A blocking rule wins over it, and so does a policy that
  shuts the profile or ignores local rules. Only the active store shows those, so the state comes from there.
- A script cannot keep an elevated PowerShell from taking .NET settings out of the user's own environment. That is
  a general limit of Windows.
- The app's server and the background service cannot share the data. The service is installed without a start,
  and `startsServiceOnce` makes the next start of the app connect to it. Until then it is not enabled either.
- **The start at sign-in is what the system has**, not a setting of ours: Windows' run key, read together with
  Task Manager's own off switch, and on Linux an autostart file ([`StartAtSignIn.ts`](../../apps/desktop/src/setup/StartAtSignIn.ts)).
  Each start rewrites the file when an update renamed the AppImage. `startsInTray` in `DesktopState` holds back
  every window that would come by itself until the user opens one; a new window made at start must ask it too.
- It does not turn on an SSH server: a switch for that has to keep passwords out and undo itself on every
  system's own settings, which was more code and risk than the feature is worth.
