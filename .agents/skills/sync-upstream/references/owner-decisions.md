# Owner decisions a sync must never undo

Upstream brings these back. After the rebase, run each check from the repo root, fix what differs,
and paste the output into the report. A renamed file or test means finding the new name and
updating the check here, not skipping it.

The comment above each entry is its line in the list of everything mt3 adds or changes,
[mt3-changes.md](../../../../docs/user/mt3-changes.md): `<!-- list: Area | One plain sentence -->`, with ✓ before the
sentence when `scripts/check-owner-lines.ts` tries it before a release. The owner, 2026-12-29: "shouldn't that be kept as a list of
features that we have added or changed in general?" and "Only on GitHub". Write the line with the entry, then run
`node scripts/mt3-changes.ts`. Never call the checked ones a list of their own.

<!-- list: The program itself | ✓ It is called mt3, has its own icon and says that it is unofficial; an update keeps its taskbar pin -->

**The app is called mt3 and has its own icon** (owner, 2026-12-28), so nobody takes it for T3 Tools' app.
The source keeps upstream's "T3 Code": the web and desktop builds rename it in the texts they show
(`scripts/lib/app-name.ts`), so a sync has nothing to merge there. A new upstream text that means
upstream itself, or that another program reads, goes into the list of kept texts in that file. The server, the `t3`
command, what agents read, `.t3`, the app id, the package name `t3code` (the Linux keyring entry has that name) and the
names of the release files stay. The icons are in `assets/mt3` (white t3 before an M in the two blues of the extension's ribbon); never run `icons:export` for production. Both READMEs open
with a red box that the project is unofficial. Texts say "unofficial fork of T3 Code" and never spell
out the owner's username; it stands only in links. Never change `productName` again: it names the Windows program,
and an update that renames it removes the Start menu entry and the taskbar pin. Other updates keep both. Expect `mt3` three times, the icons, and a passing test:

```bash
git grep -nE 'productName|APP_BASE_NAME =|"short_name"' -- apps/desktop/package.json apps/desktop/src/app/DesktopEnvironment.ts apps/web/public/manifest.webmanifest
git grep -n 'assets/mt3' -- scripts/lib/brand-assets.ts
git grep -n '\[!CAUTION\]' -- README.md
vp test run scripts/lib/app-name.test.ts
```

<!-- list: Settings, usage and sound | One line per setting; the explanation shows when the mouse rests on it -->

**Settings rows are one line:** name, control, and what the setting does in a hint that opens where the mouse comes to
rest on the row (`HintRow`), like classic Windows hints. There is no info icon to aim at; only a touch screen shows
one (`InfoTip`). Rows get higher only for a finger: larger in tablet mode, as before in laptop mode (owner, 2026-12-29).
Only the flip changes a size, never a touch or a mouse (owner, 2026-12-31: "i flip my screen and i still see button
width and text jumping around when i touch my screen"): `fingerRoom.ts` asks Windows for the position when Windows says
that it changed, because the media query `pointer: coarse` can miss a flip in both directions. The variants `finger`,
`pointer-coarse` and `pointer-fine` all follow it, so no style asks the media query (the last line expects nothing). The main window grows by one fifth in tablet mode, except its text
(`--spacing: 0.3rem` instead of `0.25rem`); heights written in plain rem do not follow it. Only what is true right
now, such as a problem or an address, stays visible (`Row` has `status` for that and `help` for the rest). The window
opens 840 px wide (`SETTINGS_WINDOW_SIZE`). Rows stand at the left in a column of 35 rem, so a wider window does not
pull a name and its control apart; only the pages in `FILL_PAGES` use the width. Rows are indented a little under
their heading. Lists with ticks have the tick at the left and Select all beside the heading. Hint boxes with more than
one thing to say are bullet points with tight lines. Expect the files, then one line each:

```bash
ls apps/web/src/components/HintRow.tsx apps/web/src/components/ui/info-tip.tsx apps/web/src/settingsWindow/ui/TickRow.tsx
grep -n 'SETTINGS_WINDOW_SIZE = { width: 840' apps/desktop/src/window/SettingsWindow.ts
grep -n -e '--spacing: 0.3rem;' apps/web/src/index.css
vp test run apps/web/src/lib/fingerRoom.browser.test.ts
git grep -nE '@media ?\(pointer' -- apps/web/src
```

<!-- list: Machines and updates | One list of machines; only you decide which are yours -->

**One machine list, driven by the owner's app:** no server decides who belongs to "My machines",
and only the client that started a removal finishes it by itself. A machine is the owner's only
once they confirmed it, never because it gives the app every right. Once on one device is enough: the
desktop app on another computer follows the list its own computer holds, and a browser never does.
One computer is one row: its app and its links to other machines are folded under it, also when a link
still carries an older name of it. A link sign-in that fits no computer has a row of its own ("Unknown
sign-in"); phones and other sign-ins are folded away. A removed computer leaves the list and the saved
connections of every device (`forgetRemovedMachines`), never only the device that removed it. Expect both
files, the rule, and no route or RPC in the server that names a machine list. While other machines are
known and no list is confirmed, every settings page says that nothing is shared (`MineNotice`), also
after "Not now", and ⋯ stays beside each setting. Expect a passing test:

```bash
ls apps/web/src/settingsWindow/machines/{machineRemoval,sharedRemovals}.ts
git grep -n 'export const countsAsMine' -- apps/web/src/state/ownMachines.ts
git grep -nE 'my-machines|myMachines|machineRemoval' -- apps/server/src packages/contracts/src
vp test run apps/web/src/state/ownMachines.test.ts
```

<!-- list: Machines and updates | Only you send skills to your machines -->

**Sending skills to all machines:** only a person can press it, and the app that sent it finishes
machines that were off; no machine makes another one run something. Codex's copies that nobody edited
are replaced and don't show under "My own skills". Expect no line from the first command, the method
set from the second, and passing tests:

```bash
git grep -nE 'agentFiles(Send|CheckSend|UpdatePlugins)|SkillSend|PluginUpdate' -- apps/server/src/mcp apps/server/src/cli apps/server/src/peer
git grep -n 'PERSON_ONLY_METHODS' -- apps/server/src/auth/RpcAuthorization.ts
vp test run apps/server/src/agentFiles apps/server/src/auth/RpcAuthorization.test.ts apps/web/src/settingsWindow/agentFiles/send/openSends.test.ts
```

<!-- list: Machines and updates | One switch keeps your skills the same on every machine -->

**"Yes, build it like this", 2026-12-26: the same skills everywhere.** One switch on the Skills page, off
until the owner turns it on, gives the agents on every machine the pushed plugins of the linked repository.
Each version of a plugin has a folder of its own that is written once, and the agents get links that lead
to the newest: no install commands, no copies, no clone. Nothing the owner changed is lost, or moved
without a click. A changed plugin alone gets no updates until the owner clicks "Use the new one", which
moves the changed version aside and deletes nothing. In an agent's folder T3 Code only creates links that
are missing; a plugin or skill that an agent has of its own is never touched. Only a person turns the
switch or clicks. An agent that can't take part says "Not supported". Windows takes part with junctions,
its links that need no special rights, but not for a folder on another computer, and a line says so. Expect
no line from the first command, four from the second, and passing tests:

```bash
git grep -nE 'skillSync|SkillSync' -- apps/server/src/mcp apps/server/src/cli apps/server/src/peer
git grep -n 'WS_METHODS.skillSync' -- apps/server/src/auth/RpcAuthorization.ts
vp test run apps/server/src/agentFiles/SkillSync.test.ts apps/web/src/settingsWindow/agentFiles/sync
```

<!-- list: The program itself | English only -->

**English only:** no web or desktop catalogs, no catalog scripts, the line in `AGENTS.md`. Expect
one line, from `AGENTS.md`:

```bash
git ls-files 'apps/web/src/i18n/translations' 'apps/desktop/src/i18n/translations' scripts/i18n-check.ts
git grep -nE 'i18n:(check|generate|translate)' -- '*package.json' .github scripts
grep -n '^- English only' AGENTS.md
```

<!-- list: Settings, usage and sound | Settings apply on all machines -->

**Settings apply everywhere, with differences:** the type check fails until each new upstream setting
is sorted in `everywhereSettingLists.ts`. A setting that decides what runs, what agents may do or
what is deleted is `power`: no connected machine may reach the others through the app. Shortcuts are
kept by operating system, and an update must not count as an edit of `keybindings.json`. Expect
passing checks and tests:

```bash
vp run check packages/shared/src/everywhereSettingLists.ts
vp test run packages/shared/src/everywhereSettings.test.ts apps/web/src/settingsWindow/everywhere/appCopy.test.ts apps/server/src/keybindings.test.ts
```

<!-- list: Settings, usage and sound | A value that differs between machines is set in one table -->

**A value that differs between machines is set in one table** (`ValueTable.tsx`), never machine by machine and
never with a "Same" to choose: a row per machine and a last one for new machines, a column per value, a round
choice in each cell, in the look of the update window's table (`machine-table.ts`). "All" is a small plain button on
the line of the value, not a link and not below it. A number, text or model is edited in the head of its column, for
all its machines. Giving new machines another value changes no machine there is. Projects are rows below, with "Like
its machine". Closed, the row says what holds, such as "13 on 6 machines, 15 on 3". Expect no line from the first
command, and passing tests:

```bash
git grep -nE '`Same`|differentForText|DifferenceControl' -- apps/web/src/settingsWindow
vp test run apps/web/src/settingsWindow/everywhere/scopes.test.ts
```

<!-- list: Queue, drafts and waiting | Settling a session pauses its repeating checks -->

**Settling pauses repeating checks:** settling a thread (by a person, an agent or a merged or closed pull
request) or archiving it holds back the interval and fixed-time tasks that wake it, and reopening it
lets exactly those go on. The inactivity rule and a quiet run settle without pausing. Upstream lets
tasks wake every settled thread. Expect passing tests:

```bash
vp test run apps/server/src/scheduledTasks/ScheduledTaskService.settling.test.ts apps/server/src/orchestration-v2/ThreadSettlementService.test.ts
```

<!-- list: The program itself | Agents may add a check to their scheduled tasks -->

**Agents may set a scheduled task's gate script:** upstream leaves `gateScript` out of `schedule_task`.
Here it is in, behind the check in `saveAsAgent`; no other path may save one for an agent. A gate that
cannot run lets a run start after three skips. If upstream adds the field itself, keep our check.
Expect passing tests:

```bash
vp test run apps/server/src/mcp/OrchestratorMcpService.schedules.test.ts apps/server/src/scheduledTasks/ScheduledTaskService.interval.test.ts
```

<!-- list: Settings, usage and sound | ✓ Settings are a window of their own, and no setting gets lost -->

**Settings are a window of their own, one set of pages:** the desktop app opens a separate window,
a browser a separate tab, and upstream's `/settings/*` pages only lead there. The test fails for each
setting upstream added: give it a row in `settingsWindow/registry/`, or a reason in
`droppedSettings.ts`. Expect passing tests and one line:

```bash
vp test run apps/web/src/settingsWindow/registry.test.ts apps/web/src/settingsWindow/openSettings.test.ts apps/desktop/src/window/SettingsWindow.test.ts
grep -n 'beforeLoad: redirectSettingsEntry' apps/web/src/routes/_chat.settings.tsx
```

<!-- list: Settings, usage and sound | Settings open at once -->

**Settings open at once:** never the splash. The desktop app keeps the next settings window ready,
hidden; it shows in no taskbar, talks to no other machine and never keeps the app running. Expect two
lines:

```bash
git grep -nE 'yield\* settingsWindow.prepare;|data-boot-window="settings"\]:not' -- apps/desktop/src apps/web/index.html
```

<!-- list: Settings, usage and sound | Tokens and cost are one page -->

**Usage → Tokens and Cost are one low page** (`UsageOverview.tsx`): a line of totals, a chart half as
high, thin bars by type, and providers with their models in one table. Limits has the same width and place,
at most 1080 px in the middle, so nothing moves sideways between the three. Upstream's changes to its larger
page in `UsagePage.tsx` go in there; no figure may get lost. Expect one line each:

```bash
git grep -n '<UsageOverview$' -- apps/web/src/components/usage/UsagePage.tsx
git grep -n '<WorkspacePageContainer width="table">' -- apps/web/src/components/usage/UsagePage.tsx
```

<!-- list: Settings, usage and sound | Usage limits are one table, with a mark for the even pace -->

**Usage limits are one table,** one line per account, also for Antigravity, whose two model families are
groups of columns. Each provider has its own columns, evenly wide, and one bar alone is as long as one of
two. A dark line on each bar, also in the card over the usage icon and on an account's page, shows the
even pace (`evenPaceMarkPercent`), and a number under 10 % is red. No chart, no pooled total. Usage → Limits
shows this `LimitsTable`; upstream's pooled bars in
`UsageLimitsPooled.tsx` stay out. New things upstream adds to those bars go into the table or are left
out. E-mail addresses are never blurred there, nor in the card over the usage icon. Owner, 2026-12-28: no
separate window for the limits; the small tray window shows them itself. Expect
passing tests and two lines, the use of the table and the tray window's button:

```bash
vp test run apps/web/src/limitsWindow/limitGroups.test.ts
git grep -nE '<LimitsTable$|<LimitsTable |kind: "usage-limits"' -- apps/web/src
```

<!-- list: Settings, usage and sound | Every account can have a name -->

**The user can name every account,** also one that only a usage hub reports: **Rename…** on its line, or
the pencil beside it. The name replaces the e-mail address in the table, the card over the usage icon and
the chat's limits; the address stays in the hint. It is one `everywhere` entry per account
(`packages/shared/src/accountNames.ts`, also read by the extension), found by the account's identity,
never by its place in a list. An account signed in on a machine is renamed there. Expect passing tests:

```bash
vp test run packages/shared/src/accountNames.test.ts
```

<!-- list: The program itself | Messages name a setting, not its place -->

**Messages name a setting, not its place:** upstream's texts say "Settings → Labs", which is wrong here
and breaks when a place moves. Write "Turn on Thread groups in Settings". Settings search also finds
the names of the old pages. Expect four lines, from `mcpApps.ts` (another product),
`sidebarRowLayout.ts` (a tool description; changing it needs an eval run) and the two that tell an agent
where a gate script is set:

```bash
git grep -nE '(Settings|Labs) *(→|->|>) *[A-Z]' -- apps/{server,web,desktop}/src 'packages/*/src/**' |
  grep -vE '\.test\.|(System|Xcode) Settings|:[0-9]+: *(//|/?\*)|index\.css'
```

<!-- list: The program itself | Only stable versions -->

**Stable releases only:** no nightly choice in a settings page or menu. Expect `= false` once, the
two places that read it, and two `value="nightly"` options, both in `SettingsPanels.tsx` behind it:

```bash
git grep -nE 'OFFERS_UPDATE_TRACK( =|:| \?| &&)|value="nightly"' -- apps/web/src
```

A stable desktop build takes a saved nightly track as unset and refuses to switch to one, also when
another machine asks. The release workflow starts nothing here on a schedule and no nightly by hand.
Expect one line and passing tests:

```bash
git grep -nF "'busFred/mt3' && github.event_name != 'schedule' && inputs.channel != 'nightly'" -- .github/workflows/release.yml
vp test run apps/desktop/src/settings/DesktopAppSettings.test.ts -t 'saved nightly track as unset'
vp test run apps/desktop/src/updates/DesktopRemoteUpdates.test.ts -t 'keeps a stable build on stable'
```

<!-- list: The program itself | Versions are numbered after the T3 Code version they are made from -->

**Versions:** `-rev.N` publishes as stable, and no fork version is above upstream's latest stable
release. The version rules of the release live in `.github/scripts/release-version.cjs`. Expect one regex
line, passing tests, and a fork version whose `X.Y.Z` is not above upstream's:

```bash
grep -nF '(-rev\.\d+)?$' .github/scripts/release-version.cjs
node --test .github/scripts/release-version.test.cjs
vp test run packages/shared/src/semver.test.ts packages/shared/src/cliRelease.test.ts
gh release view -R busFred/mt3 --json tagName -q .tagName
gh release view -R pingdotgg/t3code --json tagName -q .tagName
```

<!-- list: The program itself | Windows and Linux; nothing is sent about your use until you allow it -->

**No macOS builds, AppImage-only Linux, telemetry off by default.** Upstream has the levels Off,
Minimal and Full and starts at Minimal; here nothing is sent until the owner picks a level. Expect two
macOS jobs that need `pingdotgg/t3code`, one `--skip-mac`, two `target: AppImage`, two
`target: [target]`, one `"off"`, no `.deb` upload and passing tests:

```bash
grep -nE -A3 '^  desktop_mac_' .github/workflows/release.yml | grep -oE "[a-z_0-9]+:$|repository == '[^']+'"
grep -nE -o -e '--skip-mac|target: AppImage' .github/workflows/release.yml
grep -nF 'target: [target],' scripts/build-desktop-artifact.ts
grep -n 'export const DEFAULT_TELEMETRY_TIER' packages/contracts/src/settings.ts
grep -nE '\*\.deb' .github/workflows/release.yml .github/workflows/release-desktop.yml
vp test run apps/server/src/telemetry/AnalyticsService.test.ts
```

<!-- list: The program itself | Links, downloads and updates come from this repository -->

**Links, downloads and updates go to the fork,** and nothing offers to report an issue, as the fork has no GitHub
issues. Expect the fork in the download page, the release page, the boot error page (download only) and
`cliRelease.ts`. Upstream may remain only as the accepted old update feed, the "upstream released" notice and one link
to user docs. The triage agent (`apps/server/src/triage`) still works against upstream.

```bash
git grep -nE 'busFred/mt3' -- apps/web/src packages/shared/src ':!*.test.*'
git grep -nE 'pingdotgg/t3code|t3\.codes/download' -- apps/web/src apps/desktop/src packages/shared/src ':!*.test.*'
```

<!-- list: Tabs and windows | A session's title bar has a Files button, and its machine's load is one small button -->

**"ther eisn't an easy way to browse files associated with a project that i am currently looking at i always hae to us
ethe plus ... rather than a quick button in the session title bar to open it"** (owner, 2027-01-01). The title bar of a
session has, in the VS Code-like layout and in this order: Updates, the changes, Files with its arrow, the machine's
load, ⋯. Nothing else stands between the changes and the load; linked items and project scripts follow the load.

- Files is an icon only and opens the "Files" tab beside the chat. Its arrow opens the folder in another program, the
  file manager first, then the editors with the shortcut; "Open with" is no longer in the ⋯ menu. The words: "i would
  just try to use icon to indicate it's open in-app file explorer; howeve,r there could also hav ean option ilke like of
  a dropdwon menu to open it with something liek file explorer or winscp;". The row names the program that opens.
- The load is one button in every width, never meters: "in space constraint view, i wouldn't show those machine workload
  status kind of auxiliary infomration; show them in information hover button or something, but not clutter the session
  title bar with not curicial information and sav eit for more commonly used button with practical functioanalities.",
  and on the card "Should the title bar of a session look like this?": "One button always", with the note "i would move
  the files button to between git diff and the perfomrance meter icon". It is filled orange or red under load, and its
  numbers are read only for the hint.
- Every session with a folder has the Files button, also one without a project. It is the last to leave for the ⋯
  menu, and only when that button itself would be cut off.

Expect passing tests, then none:

```bash
vp test run apps/web/src/components/chat/ChatHeader.browser.test.tsx
vp test run apps/web/src/components/ChatView.browser.test.tsx -t "files from its title bar"
git grep -n 'display="header"' -- apps/web/src
```

<!-- list: Session list | Pin, snooze and settle are in the right-click menu -->

**VS Code-like layout:** pin, snooze and settle only in the right-click menu of session rows; status
only as a dot at the end of the row, right before the time; the arrow of a session's items on the left, before the title, as a strip over the whole height of the entry that never opens the session or starts a drag; the same step to the right for every level, project, session, heading, "Settled" below a heading, and row, with each line under its arrow (numbers in `sessionRowStart.ts`); no agent icon and no machine names in the list; tools as tabs, not a side panel;
separate windows with tabs; message columns; a tight chat header with the folder beside its branch and one ⋯
button (no VS Code button; the editors are in the menu beside Files in the title bar); one shared menu for rows, tabs, ⋯ and side chats; Cite and Ask in side chat
only in the right-click menu, never a floating bar. Expect `!props.sessionRow &&` under both constants, a
`null` for session rows, passing tests, and the look confirmed in step 6 of the skill:

```bash
F=apps/web/src/components/sidebar/SidebarThreadRow.tsx
grep -nE -A1 'const (showPin|hoverControlRenders) =$' $F
grep -nE 'props.sessionRow \? null : (outline|hostPressureIcon)|dot=\{' $F
vp test run apps/web/src/chatPaneLayout.logic.test.ts apps/web/src/toolTabBridge.test.ts apps/web/src/components/chat/canvasStore.test.ts
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'opens tools as tabs beside the chat|gives a window its own tabs'
```

<!-- list: Tabs and windows | Tabs are in the title bar; the search belongs to the window -->

**Tabs are in the title bar in the VS Code-like layout,** in one row of 40 px over the whole window, with
the session list below it: the sidebar button, tabs, "+", and at the right the group's menu, then the
search, then the window's own buttons, nothing else. The search is the window's, not a group's, and
Settings, Keyboard can take it away; the shortcut stays. No name in the middle, no "New session", "New project" or clock there. Groups
side by side each have their tabs over themselves; a lower group keeps its row. Some of the bar always stays free to drag the
window by, and the session list never moves a tab. The group's menu is a down arrow, "All tabs and layout",
as Firefox has it: it always lists the group's tabs first, also when all fit, with a field to find one from
the ninth tab on; ×, a middle click or Delete closes a tab there and leaves the menu open. Expect four lines
and a passing test:

```bash
git grep -nE 'TAB_FILTER_THRESHOLD = 8|^ +label=\{gt`All tabs and layout`\}' -- apps/web/src/components/ChatPaneHost.tsx
git grep -nE 'createPortal\(tabBar, titleBar\)|hasSearch \? <SearchButton' -- apps/web/src/components/ChatPaneHost.tsx apps/web/src/components/ChatPaneTitleBar.tsx
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'opens tools as tabs beside the chat'
```

<!-- list: Tabs and windows | Settling or archiving a session closes its tab, unless you switch that off -->

**"when i settle a thread, auto close the tab; i guess similar for snoozed, setle, and archvie; snoozed default off, the
rest two default on"** (2026-12-27). A switch each: `closeTabOnSettle` and `closeTabOnArchive` on, `closeTabOnSnooze` off;
none opens a new session. The tab of an archived session that stays can be read and has **Unarchive** in place of the
message box; it also stays when somebody else archived the session. Only the user's own action does this, never an automatic
one or an agent's. Undo brings the tab back. Expect three lines:

```bash
git grep -n 'closeDoneSessionTab(router' -- apps/web/src/hooks/useThreadActions.ts
```

<!-- list: Tabs and windows | Pull requests and issues are tabs -->

**Pull requests and issues are tabs of the "+" menu in the VS Code-like layout,** R and I there, and never
pages over the window. The palette, a link and their addresses open the same tab in the window that asked;
a window has one of each, and a second opening only shows it, with its filters as they are. The other
layouts keep the pages. Expect a passing test:

```bash
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'pull requests as one tab'
```

<!-- list: Terminal | A terminal opens on any of your machines -->

**A terminal opens on any of the owner's machines** from the "+" menu and the command palette, also without a
chat: the chat's machine first, then the others with the folder each starts in, those not connected listed
but off, and last the terminal bar. A click on Terminal, or T, still opens one in the chat's folder. The tab names
the machine. No thread is made for it, on any server. Such a terminal can also stand in the terminal bar: from
the arrow beside "+" there, a click on the terminal button (owner, 2027-01-01: "open the menu when i click the
terminal icon, instead of having to go through right click"), or dropped on it. The button's menu shows and hides
the bar in its first line. With one machine connected there is no arrow, and the button shows and hides the bar. Expect passing tests:

```bash
vp test run apps/web/src/components/terminal/terminalMachines.test.ts
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'keeps a terminal on another machine'
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'click on the terminal button'
```

<!-- list: Terminal | Each window has one terminal bar, which stays when you change tabs -->

**Each window has one terminal bar in the VS Code-like layout**, below all its groups and beside the session list:
the main window, each workspace, each window a tab was dragged into. It stays whatever tab is in front, also with
Settings or no tab, and a tab change never redraws a terminal. Its terminals can be of several chats and machines,
told apart by owner and id, as two chats both have a `term-1`. "+" starts in the folder of the chat in front, and
selected text goes to that chat's message box. What a chat opens by itself lands in the bar of the window that
shows the chat. Settling or deleting a chat touches only its own terminals. One terminal is in one bar only;
another window with its chat offers "Show here". The old drawers of chats move over when their chat is open, and
wait below it until then. The other layouts keep upstream's drawer per chat. Expect passing tests:

```bash
vp test run apps/web/src/terminalBar.test.ts
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'terminals in its own bar'
```

<!-- list: Terminal | Terminals are tabs, can be split, folded and pulled out -->

**The terminal bar has a title row**: the fold arrow at the left, a tab per terminal, "+", and at the right the two
splits; the terminal button hides it. The arrow or pulling the top edge down folds the bar to that row while the
shells run on. A tab dragged out becomes a tab of a group or a window, by menu too, and comes back by dragging or
"Move to the terminal bar". Only while a terminal is dragged, one "Terminal bar" area marks the bar over its full
width, or a strip at the bottom edge while it is hidden; every window's bar takes it. No bin button stands there: a
tab's own X ends its terminal, after asking. Expect a passing test and one line each:

```bash
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'folds the terminal bar'
grep -n '<T>Terminal bar</T>' apps/web/src/components/chat/ThreadContextDragGhost.tsx
```

<!-- list: Terminal | Pulling the terminals up makes the message box smaller, not the window -->

**Pulling the terminals up shortens the message boxes** of all chats above them, down to one line of text and its
rows, in the VS Code-like layout, and never pushes a group below its least height. It comes back while they are pulled down in the same drag, and keeps the size it has at the
end; a double-click on its edge resets it. Expect one line:

```bash
grep -n 'box: composerRoom(chat)' apps/web/src/components/terminal/barRoom.ts
```

<!-- list: Machines and updates | A folder of another machine opens in your file manager, also without SSH there -->

**"Open with" opens a folder of another machine in a file window** (owner, 2026-12-26: "for linux based, can one
use ordinary file explorer to open a remote mahcine directly with whatever file explorer they use on linux?") on the
computer the owner sits at, in the desktop app only: Linux's own file manager, or WinSCP on Windows, which the entry
asks for when it is not there. It goes over SSH where the machine answers. Where it does not, the server there hands
out the folder itself (WebDAV on its own port), over a direct connection and without a switch: the owner dropped
the one that set up SSH ("Yes, without it; new way next"). One plain line says what is missing when neither works,
and Windows shares are never tried. The address comes from another machine: it is checked, and given to the program
as an argument, never to a shell or to the link filter in `ElectronShell.ts`. Expect passing tests, one line, then none:

```bash
vp test run apps/desktop/src/shell/RemoteFolder.test.ts apps/web/src/fileContextMenu.test.ts apps/server/src/folders
git grep -n 'FolderWebDav.layer,' -- apps/server/src/server.ts
git grep -nE 'sftp|dav:' -- apps/desktop/src/electron/ElectronShell.ts
```

<!-- list: Machines and updates | "Set up this computer" does the setup by your click -->

**"Set up this computer"** is a page of Settings → Machines: rows with a switch, a button or "Ready", and no
dialogs but the question before a restart. It changes only the computer the app runs on, by a person's click;
no server call, agent tool or CLI command may do it. "Needs WinSCP" and
the agents' browser lead there. It does not turn on an SSH server. Expect one line, then none:

```bash
grep -n 'customFrontend !== null' apps/desktop/src/ipc/methods/computerSetup.ts
git grep -lE 'changeComputerSetup|setup/ComputerSetup' -- apps/server packages/client-runtime
```

<!-- list: Machines and updates | mt3 can start when you sign in -->

**"Start T3 Code when I sign in"** is a row of that page, off at first, on Windows and Linux. The app then
starts in the tray without any window, also not a splash, a workspace's or one that waits for the background
service. Turning it on also turns on "Keep running" for the closed main window, and the row says so. Expect
passing tests:

```bash
vp test run apps/desktop/src/setup/StartAtSignIn.test.ts
vp test run apps/desktop/src/window/DesktopWindow.test.ts -t 'started at sign-in'
```

<!-- list: Tabs and windows | Tabs have the colors of your VS Code theme -->

**Tabs in the VS Code-like layout** take their colors from the imported VS Code theme, also in what the
theme leaves to VS Code. The tab of a chat that waits for the owner has the color and edge of its row in
the list, by the same rule, in every window; one scrolled out of sight leaves a mark at the strip's end.
Expect passing tests and two lines:

```bash
vp test run packages/shared/src/vscodeThemeImport.test.ts apps/web/src/components/sidebar/needsYou.logic.test.ts
git grep -n 'needsYouSurfaceClassName(.*"tab"' -- apps/web/src/components/ChatPaneHost.tsx
```

<!-- list: Settings, usage and sound | Font and size are those of VS Code -->

**VS Code's font and size in the VS Code-like layout:** Segoe UI, or the bundled Selawik on machines
without it, at size 15, with 600 where Inter has 500. Whoever chose a font or size keeps it, also 16. The
standard layout and the phones keep Inter and 16. Expect three lines and passing tests:

```bash
git grep -n 'Selawik, "Inter Variable"' -- apps/web/index.html apps/web/src/index.css apps/web/src/appearanceFonts.ts
vp test run apps/web/src/appearanceFonts.test.ts apps/web/src/settingsWindow/everywhere/olderSizeChoices.browser.test.ts
```

<!-- list: Chat | The chat has its own font and size -->

**The chat has its own size and font**, also files and diffs, and the interface keeps its size. Upstream has
one size for both. Messages, tool rows, question cards and the message box follow it. Expect at least four
files, one with the message list:

```bash
git grep -lE '"([^"]* )?chat-text[ "]|`chat-text' -- apps/web/src/components
```

<!-- list: Chat | Algorithms are drawn as in a paper -->

**LaTeX algorithms are drawn as pseudocode** when `pseudocodeEnabled` is on, which is off until the owner
says otherwise, in Latin Modern unless a font is picked. Agents are told only while it is on: off, their
instructions stay as they are to the byte. An algorithm stands on the message's own background, never in the
gray box of code (`bare`). Expect passing tests:

```bash
vp test run packages/shared/src/pseudocode.test.ts packages/shared/src/latexAlgorithms.test.ts packages/provider-core/src/server/runtimeInstructions.test.ts
```

<!-- list: Chat | The app draws plain figures from the numbers an agent gives -->

**Agents hand over numbers and the app draws them.** A ` ```figure ` block is a plain paper figure (black on
white, serif, patterns instead of colors), also in dark themes, while `figuresAndUpdatesEnabled` is on, which
it is from the start. The phones show the block's text, so it must read as a table. A refused block shows its
text with the reason, and the agent hears of it once, with the next message; no turn starts by itself. Off,
agents' instructions stay as they are to the byte. Every session reads only a short text, enough for bars and lines,
and gets the other rules from the tool `figure_guide` ("Yes, send it (Recommended)", 2026-12-30); a session without
T3 Code's tools reads them all. On, upstream's "Answer data with a trend or comparison with a chart" is left out of
`orchestrationInstructions.ts`, as it sends agents to an HTML chart instead ("leave it as is unless it interferes with
features in our fork", 2026-12-30). Expect passing tests and one line:

```bash
vp test run packages/shared/src/figure.test.ts packages/shared/src/figureDrawing.test.ts packages/provider-core/src/server/runtimeInstructions.test.ts apps/server/stories/FigureNotes.story.ts
grep -n 'figures ? "Show"' packages/provider-core/src/server/orchestrationInstructions.ts
```

<!-- list: Chat | Figures can have parts (a), (b), (c) and heatmaps with colors you pick -->

**"Yes, both", 2026-12-29: figures have subfigures and heatmaps.** Panels (a), (b), (c) stand in one figure, also of
different kinds. A map starts in Blue, one with values below and above zero in Blue to red, and the reader picks Blue,
Viridis, Gray or Blue to red on the figure; copies keep it, and no other kind has that menu. The agent can name the
colors a map starts with (`Colors: gray`); the reader's choice still wins (decision noted 2026-12-30). A map's numbers
come from a file the agent's script writes, never retyped. A file that is missing, too big or wrong gives a plain
sentence instead of the drawing. Expect passing tests and one line:

```bash
vp test run packages/shared/src/figurePanels.test.ts
(cd apps/web && vp test run --project browser src/components/ChatMarkdown.browser.test.tsx -t 'reads a map from its file')
grep -n 'FIGURE_COLORS = ' packages/shared/src/figure.ts
```

<!-- list: Chat | Histograms, points, log axes, bands, goal lines, contour lines, boxes -->

**"Histogram, Points, Log axes, bands, goal line, Contour lines on a map, Boxes with points", 2026-12-29.**
Not wanted: 3D, two value axes, pie. A map is the only thing with a color scale. The app works out bins,
boxes and contour lines from the given numbers and never smooths or invents any; the caption says what a box
and its ends mean. Expect a passing test:

```bash
vp test run packages/shared/src/figureNumbers.test.ts
```

<!-- list: Chat | Answers have even edges on both sides -->

**Agents' answers have even edges on both sides.** `justifiedText` is on from the start. Off, the page has
the same structure as without this feature, and the rules for dividing words are not loaded. On: only paragraphs and lists of agents'
answers, US English division, no gap over twice a normal space, a short line rather than a wide gap, and
nothing of ours in what is copied. Upstream changes to `ChatMarkdown.tsx` can drop the marks without an
error. Expect one line, then passing tests:

```bash
git grep -n 'justifiedTree(entry.tree)' -- apps/web/src/components/ChatMarkdown.tsx
vp test run apps/web/src/components/chat/justifiedText
```

<!-- list: Chat | The last line of a paragraph takes in a word that nearly fits -->

**"decrease per-character width to fit in one line instaed of putting one vocab the next lien"** (2026-12-30). The
last line of a paragraph moves closer together, by no more than any other line may, rather than leave one word
behind. The tests above cover it.

<!-- list: Chat | A short formula in a sentence does not change the space between the lines -->

**"an inline math symbol just mess up all the linespacing"** (2026-12-30). A formula in a sentence stands on the
line like a word, without a box, padding or height of its own. Its letters are as high as the text's. Only one wider than 12 letters keeps upstream's
scrolling box. Expect one line, then a passing test:

```bash
grep -n 'const LONG_MATH_EM' apps/web/src/markdown/wordsHast.ts
(cd apps/web && vp test run --project browser src/components/chat/justifiedText -t 'formula')
```

<!-- list: Chat | A right-click on an equation enlarges or copies it -->

**An equation has a right-click menu** (decision noted 2026-12-30): **Enlarge**, **Copy LaTeX**, **Copy LaTeX with $
signs** and **Copy MathML**. With text selected, the menu of the message comes instead. There is no **Enlarge** in the
large view itself or in an algorithm. Expect four lines:

```bash
grep -nE 'Copy (LaTeX|MathML)|id: "enlarge"' apps/web/src/components/chat/MarkdownEquationMenu.tsx
```

<!-- list: Chat | Messages can be pinned and found again -->

**Messages can be pinned.** The pin stands below every message of a person and every last answer, and in the
right-click menu. The button in the chat's header, left of the project's icon (owner, 2026-12-29), lists the pins, and beside them the person's own messages
and the last answer of each round, never what agents wrote to each other. Pins live on the session's server
with the drafts, so every window has the same ones; an older server or a session that is not saved yet has
none. A message on its way cannot be pinned, and a jump opens the folded turn. Not supported on purpose: a tool for agents, the phone apps, the extension. Expect two lines, then
passing tests:

```bash
git grep -n '<MessagePinsProvider\|<MessageListControl' -- apps/web/src/components
vp test run apps/server/src/sessionDrafts/SessionDraftService.test.ts
```

<!-- list: Tabs and windows | Pages reach the window's right edge on Windows -->

**Pages reach the window's right edge on Windows.** Upstream keeps 6 px free there for the scrollbar, beside
an edge that resized the window. Since Electron 42 that edge lies outside the page. Expect no line:

```bash
git grep -n 'right-resize-inset' -- apps/web/src
```

<!-- list: Tabs and windows | ✓ Status colors are strong and solid, also behind an open window -->

**Nothing behind an open window goes pale.** In the VS Code-like layout the layer behind dialogs darkens a
little and does not whiten or blur, so status colors stay strong. Thin green icons and text (`text-success`)
are a dark green there, blue and yellow ones dark too, and no status color is see-through: upstream's classes
such as `bg-success/80` are full there. A small dot, ring or line has at least 3:1 to its ground and text
4.5:1; tinted grounds may stay light. A check that means "done" is a filled dark green circle with a white
check (`DoneIcon`, `CircleDoneIcon`), never a thin line; ticks in menus and after a copy stay thin. Look for
new ones with a sync. Expect one line each, and more than 20 files with the done mark:

```bash
git grep -lE '\b(Circle)?DoneIcon\b' -- 'apps/web/src/**/*.tsx' | wc -l
git grep -n '"vscode"\] .dialog-backdrop' -- apps/web/src/index.css
git grep -n '"vscode"\] .text-success' -- apps/web/src/index.css
git grep -n 'class~="bg-success/80"' -- apps/web/src/index.css
```

<!-- list: Tabs and windows | ✓ No rounded corners in windows, menus and dialogs -->

**No rounded corners in the VS Code-like layout,** in any window, menu or dialog. Only circles by meaning
stay: status dots, switches and knobs, radio buttons, spinners, avatars. New upstream
code with a radius of its own needs `--roundness` (docs/internals/10). Expect `--roundness: 0` once, and no
fixed radius beside the slider's thumbs:

```bash
git grep -n -e '--roundness: 0;' -- apps/web/src/index.css
git grep -nE 'rounded(-[a-z]+)?-\[[0-9.]+(rem|px|%)\]' -- 'apps/web/src/**/*.tsx' ':!*.test.tsx'
```

<!-- list: Session list | One list, always in this order: Needs attention, Drafts, Pinned, Groups, Workspaces, Projects -->

**One list, in this order, each part under a thin bar with its count:** **Needs attention** (sessions
that wait for the owner), **Drafts**, **Pinned**, **Groups**, the section **Workspaces**, then the
heading **Projects** with its buttons, a band like the one of Workspaces. A click on a bar folds its part, remembered per device; folded, it
lists nothing and shows a dot while something waits. An empty part has no bar. Workspaces open and close
like a project, remembered per device; closed, the dot of the most urgent one stands beside the word. The
section is not there where there are no workspaces to offer (a workspace's own window, a browser). Each
waiting session is moved to the top, also a pinned one or one in a closed project, listed only there: in
yellow, later red, no state word, one flash when it arrives. It keeps its place among the pins and returns to it. Expect a passing test, the rows
and the flash, the section and the heading, the dot, and the four bars from the last line:

```bash
vp test run apps/web/src/components/sidebar/needsYou.logic.test.ts
grep -nE '\.\.\.shownNeedsYou\.map\(\(\{ key, thread, kind|flashNeedsYou\(' apps/web/src/components/Sidebar.tsx
grep -nE '<(SidebarProjectsHeading|WorkspaceSection)$' apps/web/src/components/Sidebar.tsx
grep -n '<WorkspacesDot />' apps/web/src/workspaces/WorkspaceList.tsx
grep -nE 'topBar\("(drafts|pinned|groups)"|^ +"needs-you",$' apps/web/src/components/Sidebar.tsx
```

<!-- list: Session list | ✓ Waiting and pinned sessions, Workspaces and the Projects heading stay on top; only projects scroll -->

**Only projects scroll.** Waiting sessions, drafts, pins, Workspaces and the Projects heading stay, in workspace
windows too. They take all the height they need, however many there are (the owner rejected a limit of half the list
on 2026-12-29: "nothing can scroll them"). They scroll only in a window too low for them and three rows of projects,
or after the owner pulled the line above Workspaces up. The headings Workspaces and Projects are always in sight.
Arrow keys, Home and End go through both parts. Expect no limit on the height of the part above, and a passing test:

```bash
! grep -n 'data-sidebar-list-top.*max-h-' apps/web/src/components/sidebar/SidebarListParts.tsx
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'one thread in the main window and in a workspace'
```

<!-- list: Session list | The line above Workspaces and Projects makes the projects shorter or longer -->

**"and why i can't make the projects section longer or shorter anymore?"** (2026-12-30). The line above Workspaces
and Projects (mouse, touch or arrow keys) sets the height of the projects, kept per device. Down makes them shorter
at the bottom, with the rest to scroll, also when there is room for all. Up makes them longer, over the sessions'
room too, but never past the last project: an empty strip there once covered pinned sessions and groups. A double
click ends it. Expect a passing test:

```bash
(cd apps/web && vp test run --project browser src/components/sidebar/SidebarListParts.browser.test.tsx)
```

<!-- list: Chat | ✓ The chat is never empty or out of place; only the messages scroll -->

**The chat itself never scrolls away.** Its title bar and message box stay, whatever stands in it; only the messages
scroll. An overflow that is hidden in one direction scrolls in the other, so both boxes around the chat are clipped.
The test above covers it. Expect two lines:

```bash
grep -n 'paneSlots ? "overflow-clip"' apps/web/src/components/ChatView.tsx
```

<!-- list: Chat | The small browser window lies over the chat and can be moved -->

**The small floating window (browser or device) lies over the chat.** The chat never moves or gets narrower for it,
and it can be dragged anywhere by its title bar. Expect a passing test:

```bash
vp test run apps/web/src/components/chat/chatCanvasLayout.test.ts -t 'floats like a window'
```

<!-- list: Chat | A tap with pen or finger does not open a menu -->

**"I got the context menu in my way" (2026-12-29).** A tap of a pen or finger on marked text opens no menu; a long
press does. Expect a passing test:

```bash
vp test run apps/desktop/src/window/DesktopWindow.test.ts -t 'only where there is something for it'
```

<!-- list: Session list | All lines in the list are equally thin and meet -->

**"The vertical line thickness from project down and from the session down is different, that definitely looks odd"
(2026-12-29).** All lines of the session list are one pixel, and the line under a heading reaches the line the heading
hangs on. Expect no match, then one line:

```bash
! grep -n 'border-s-2' apps/web/src/components/sidebar/SidebarSectionLine.tsx
grep -n 'first:before:start-0' apps/web/src/components/sidebar/SidebarSessionChildren.tsx
```

<!-- list: Workspaces | A workspace's name stands above its list, not in the title bar -->

**A workspace's name is no part of the title bar:** it stands above the list of its window with "⋯" for Edit
and Delete, and in the hint of the button that opens a closed list. A suggested name has at most two
projects, then "a + 3 more". Expect one line each:

```bash
grep -n '<WorkspaceHeading' apps/web/src/components/Sidebar.tsx
grep -n 'projectNames.length > 2' apps/web/src/workspaces/WorkspaceDialog.tsx
```

Deleting a workspace asks first, though it deletes no session and can be undone.

<!-- list: Workspaces | Every workspace has a color -->

**A workspace has a color,** one of six dark ones, chosen where it is edited: a line along the top edge of
its windows and the whole corner around the button for its list, up to the divider (the owner rejected a
color on the button alone), nothing else in the window. A workspace nobody
gave a color gets one from its id, the same on every computer. A window without a workspace has neither.
The taskbar and the tray take the color and the two letters from `workspaceMark`. Expect a passing test
and one line:

```bash
vp test run packages/shared/src/workspaces.test.ts -t 'chosen color'
grep -n 'data-workspace-line' apps/web/src/components/ChatPaneTitleBar.tsx
```

<!-- list: Tabs and windows | All windows share one taskbar button -->

**All windows share one taskbar button, on Windows and on Linux.** The owner tried a button for each
workspace and found them scattered. Only the window's own picture differs: the T3 mark with the
workspace's color and letters. Expect one line each from the last two, and nothing from the first:

```bash
grep -rn 'setAppDetails\|StartupWMClass' apps/desktop/src/window
grep -n 'window.setIcon(picture)' apps/desktop/src/window/workspaceTaskbar.ts
grep -n 'await onNamed' apps/web/src/threadPopoutStore.ts
```

<!-- list: Workspaces | A workspace's name has the gray of the headings -->

**A workspace's name above the list of its window has the gray of the headings below it.** Expect one line:

```bash
grep -n 'bg-sidebar-section sidebar-divider-ink' apps/web/src/workspaces/WorkspaceList.tsx
```

<!-- list: Session list | The open session is strong blue after a click on it in the list, and light blue otherwise -->

**"if i click on the empty area, instead of the strong blue highlighting, it could reduce it down to a lighter blue
sort of thing unless i am actually having my mouse click the session" (2026-12-30, chosen from a mock-up).** A click
on a session in the list, or Enter on it, makes its row VS Code's blue with white text, in every theme. The next
click anywhere else, also in another window of the app, makes it light blue with the normal text and dots. A session
opened by its tab, the search, a link or a shortcut is light blue from the start. The focus and the keyboard change
nothing, since opening a session puts the focus into the message box, and neither does a right click on a row. A row
that waits keeps its yellow or red with its outline. The color starts at the line the row hangs on, so it shows the
depth, and an unfolded session has a line under it like any other row. A click renders only the rows that change
color. Expect a passing test and three lines:

```bash
(cd apps/web && vp test run --project browser src/components/Sidebar.browser.test.tsx -t "strong blue by a click")
grep -n 'sidebar-row-open: #3b61ba' apps/web/src/index.css
grep -n 'sidebar-row-open-light: light-dark(#b7c4ee' apps/web/src/index.css
grep -n '"pointer-events-none z-10 self-end border-b' apps/web/src/components/sidebar/SidebarSessionChildren.tsx
```

<!-- list: Session list | What is folded stays folded, and turns light blue while the open session is inside -->

**"even with a tab opened, the group still collapse even if it is still open. same for projects and the rest of
stuff" (2026-12-30, chosen from a mock-up).** A folded group, project, section or line (Working, Snoozed, Settled) no
longer lists the open session below it, and opening a session inside leaves it folded. The outermost folded one turns
light blue instead, never strong blue: only one row at a time has the color. So does a session that is folded around
an open side chat, subagent or session of its sections, or the folded heading inside it. A session that waits
still stands under Needs attention. The hidden session keeps its place in the order, so that settling it and the
shortcuts for the next session go on from there. Expect passing tests:

```bash
(cd apps/web && vp test run --project browser src/components/Sidebar.browser.test.tsx -t "below what is folded|colors the folded headings|own place while its group is folded")
```

<!-- list: Session list | ✓ Headings are darker, and a strip at the left shows what belongs to what; every level is indented the same -->

**The session list in levels** (2026-12-29, chosen from a picture, "darker lines"). The headings of the
sections (Needs attention, Drafts, Pinned, Groups, Workspaces, Projects) are a darker gray with a dark line above
and below. The gray runs down as a strip at the left beside all rows of the section, like a turned L, with
a dark line at its edge. A project does the same in a lighter gray, or in its own color. Every level is
equally wide. Lines between sessions stay light. **No horizontal line may run into a strip:** each ends at
the vertical line, also a heading's lower one. No gaps at any zoom, never two lines side by side: whatever
stands in the list is as high as its place and has its line on its last pixel, and `content-visibility`
stands inside a row, never on it. "No project" is a band like the others. Expect one line each:

```bash
grep -n 'export const sidebarHeadingClassName' apps/web/src/components/sidebar/SidebarSectionLine.tsx
grep -n 'hasRows ? "after:start-3"' apps/web/src/components/sidebar/SidebarSectionLine.tsx
grep -n 'export const SIDEBAR_STRIPED_LIST_CLASS_NAME' apps/web/src/components/sidebar/SidebarSectionLine.tsx
grep -n 'sidebarHeadingClassName("project"' apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx
```

<!-- list: Tabs and windows | A tab that waits for you stands first in its row -->

**A tab that waits for the user stands first in its row** and goes back after the answer, in the order of
the list. It is only shown there: the stored order never changes, so whatever counts places in the row
(Ctrl+1 to 9, next tab, "Close to the right", a drop, the arrow's list) reads `readShownTabs` or
`useShownTabs`, not `pane.tabs`. Nothing moves while the user is at the row, and the open tab stays. Expect two lines, then
one line each:

```bash
grep -n 'readShownTabs(pane)' apps/web/src/chatPaneActions.ts apps/web/src/components/usePaneTabMenu.ts
grep -n 'storedTabIndex(pane.tabs' apps/web/src/chatPaneActions.ts
grep -n 'useTabFront(pane, strip)' apps/web/src/components/ChatPaneHost.tsx
```

<!-- list: Session list | Each project can close all its open sessions at once -->

**A project's band has "Collapse sessions"** left of its dot, only while one of its sessions is open and the pointer
or the keyboard is on it, for touch only in its menu. What is closed is closed as by hand, in one write (`closeAll`),
with the groups inside kept, and the clicked button stays under the mouse. Expect a passing test and two lines, one of
them for "Collapse all":

```bash
vp test run apps/web/src/components/sidebar/openSessions.test.ts
grep -rn 'keepUnderPointer(' apps/web/src/components/Sidebar.tsx apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx
```

<!-- list: Session list | ✓ Whatever asks you is yellow everywhere; after 15 minutes without an answer it turns red -->

**Everything that asks the owner is yellow,** also a question the agent does not wait for: the row, the tab,
the dots of tab, project and workspace, the arrow's list and the mark at the row's end. Only the row's
label and the order in the list still tell the two apart (`"beside"`). **After 15 minutes without an answer the
row and the tab turn red** (`longWaitMinutes`, `null` for never), solid until the session is opened, pale
with a red mark after that. A right-click sets another time for one session (thread tag `long-wait:`). Expect no
line from the first command and passing tests:

```bash
grep -rnE '"beside".*(info|working)|needsYou.*info' apps/web/src/components --include=*.ts --include=*.tsx
vp test run packages/contracts/src/threadTags.test.ts
```

<!-- list: Session list | Waiting and pinned sessions show their whole title, up to two lines, with project and time below -->

**Pinned and waiting sessions** show the title over the full width, up to two lines, and below it one
line with the project's icon and name, the dot and the time. Arrow or state icon and title stand in the
columns of a project's row. No grip: the row itself is dragged, on touch after a hold. Over the list a
line shows its new place, and near the upper or lower edge the list scrolls; outside the list the same drag opens it in a group or window. Alt+Up/Down on
the row and **Move up** / **Move down** in its menu do the same. Expect the line, both uses of the drag,
the keys and the two menu entries:

```bash
grep -n 'const projectLine = rootRow' apps/web/src/components/sidebar/SidebarThreadRow.tsx
grep -nE 'showPinnedRowDrag\(|moveThreadContextDragGhost\($' apps/web/src/components/Sidebar.tsx
grep -n 'Alt+ArrowUp Alt+ArrowDown' apps/web/src/components/sidebar/SidebarThreadRow.tsx
grep -nE '"pin-(up|down)" as const' apps/web/src/components/threadActionMenu.logic.ts
```

<!-- list: Session list | A session lists its scheduled tasks and the agent's own checklist -->

**A session lists its own scheduled tasks** under "Scheduled tasks", and the agent's own checklist under
"To-do", so nobody mixes them up. A task belongs to the session it sends into, or else to the one whose
agent made it, never to two; a session it once started does not count. A click opens the form of the
settings page, a right-click has Run now, Pause, Edit…, Open last session and, apart from them, Delete….
The open form outlives a lost connection and a closed tab, and saving it takes back nothing another device
changed meanwhile. Nothing polls. "Open last session" needs the fork's own column `last_thread_id`. Expect
passing tests, one line for each name, one for the form and four for the column:

```bash
vp test run apps/web/src/components/scheduledTasks/scheduledTasks.logic.test.ts
vp test run apps/server/src/scheduledTasks/ScheduledTaskService.test.ts -t 'fresh-session task launches'
grep -nE 'label=\{gt`(To-do|Scheduled tasks)`\}' apps/web/src/components/sidebar/SidebarSessionChildren.tsx
grep -n 'module.ScheduledTaskEditorDialog' apps/web/src/components/scheduledTasks/TaskEditorHost.tsx
grep -n 'last_thread_id = COALESCE\|AS last_thread_id\|last_thread_id TEXT' apps/server/src/scheduledTasks/ScheduledTaskService.ts apps/server/src/persistence/Migrations/ForkAuthLifetimes.ts
```

<!-- list: Tabs and windows | All scheduled tasks are one tab -->

**All scheduled tasks are one tab** of the VS Code-like layout, opened like Pull requests and Issues; the
main window and each workspace have one. It lists the tasks of all connected machines by project, in the
order of the session list, "No project" last, each project's next run first and paused ones last. The
machine's name stands at a row only where its project is on several; a line names each machine that is not
connected. A workspace's window lists its own projects' tasks until "All projects" is pressed. The settings
page stays. A narrow tab drops the column Session, then When. Expect eight files:

```bash
git grep -l '"scheduled-task-list"' -- apps/web/src/rightPanelStore.ts apps/web/src/listTabs.ts apps/web/src/closedViewStore.ts apps/web/src/components/ReopenClosedViewShortcut.tsx apps/web/src/components/RightPanelTabs.tsx apps/web/src/components/toolTab
```

<!-- list: Session list | No agent icons in the rows, so titles have the room -->

**Titles get the room in the session list:** no agent icon in any row (hover card and screen readers
name it), a time that takes room from the title's first line only, an icon with a hint instead of a
state word, and a line from each section's arrow to its last row. Expect no line from the first command and three `RowState` icons from the second:

```bash
git grep -nE 'SidebarAgentIcon' -- apps/web/src
grep -nE 'icon=\{(tab.agent|server.terminal === null|PauseIcon)' apps/web/src/components/sidebar/SidebarSessionChildren.tsx
```

<!-- list: Tabs and windows | You choose what closing the main window does -->

**Closing the main window** has one row, "Closing the main window": Keep running, Quit, agents keep
working, Quit everything, or Ask, which is the default and shows our dialog. "Keep running" is
upstream's `keepRunningInTray`, and the tray is upstream's too; there is no second switch for it. A
choice saved by a version before 0.1.18 moves over by itself. Expect one line and passing tests:

```bash
grep -n '"keep-running-in-tray"' apps/web/src/settingsWindow/droppedSettings.ts
vp test run apps/desktop/src/window/DesktopTray.test.ts apps/desktop/src/backend/DesktopServiceDecision.test.ts apps/desktop/src/settings/DesktopAppSettings.test.ts
```

<!-- list: Tabs and windows | The tray icon opens a small window with workspaces, waiting sessions and usage -->

**The tray icon opens a small window,** on Windows and on Linux with X11: at most 8 workspaces as big
squares (asking ones first, then those with finished sessions, the pinned ones, and the ones used
last), the sessions that wait for the user or finished unseen, "Open", Settings and usage limits. A
number is yellow while a session asks something, green when all have only finished. It only opens things, nothing is answered
there, and nothing in it moves while it is open. Its page connects to no server. The icon turns
yellow or green as a whole, or gets a dot (`trayIconMark`), but no number, which would cover the T3; it
is gray without a connection; the menu can do everything too, and Quit is only
there. On Wayland there is only the menu. Expect passing tests, one line, and none:

```bash
vp test run apps/desktop/src/window/trayWindowPlace.test.ts
(cd apps/web && vp test run src/trayWindow/trayData.test.ts)
grep -n 'trayWindow/trayPage' apps/web/src/bootstrap.ts
git grep -nE 'AppRoot|startAppServices|connection/' -- apps/web/src/trayWindow/trayPage.tsx apps/web/src/trayWindow/TrayWindow.tsx apps/web/src/trayWindow/useTrayView.ts
```

<!-- list: Tabs and windows | After a restart all windows and the last tab are back -->

**After a restart** every separate window is back, and the tab used last is in front, not a new
thread. Expect `!== false` in the first line and one line from the second:

```bash
grep -n 'isQuitting: ' apps/desktop/src/preload.ts
grep -n 'resumeShownTab' apps/web/src/routes/_chat.index.tsx
```

<!-- list: Questions from agents | A side chat tells you at once when the main session has a fact wrong -->

**"If it finds that the main thread has a fact wrong, it asks you right away."** (the agent's sentence, answered "yes",
2026-12-23), and it asks on a card about decisions and corrections to report. Never without either. The text is in
`makeSideChatContext`; after a change to it run the `side-chats` cases of `evals/mcp-tool-use`. Expect one line:

```bash
grep -c 'has a fact wrong, ask the user right away' apps/server/src/orchestration-v2/ContextHandoffService.ts
```

<!-- list: Chat | Side chats can be settled or become a session -->

**Side chats** (settle, turn into a session), **sections by label, question cards that don't block,
"send later", Choose… for updates.** Expect passing tests, none skipped by a changed name:

```bash
vp test run apps/web/src/components/sidebar/threadSections.logic.test.ts apps/web/src/components/sidebar/sidebarSessionChildren.logic.test.ts
vp test run apps/server/stories/ThreadFork.story.ts -t 'settles idle side chats|turns a side chat into a listed fork'
vp test run apps/server/stories/QueueAndHolds.story.ts -t 'Messages held for later|does not wait on'
vp test run apps/web/src/components/chat/ComposerPendingUserInputPanel.navigation.browser.test.tsx -t 'set aside'
vp test run apps/web/src/components/sidebar/SidebarUpdatePill.browser.test.tsx -t 'answers the settings window'
```

<!-- list: Session list | ✓ A session opens only with its arrow or "Expand all", and stays as you left it after a restart -->

**A session opens only by its arrow or by "Expand all",** never because a chat inside is shown or a session
moves in the list. Every session starts closed; what the user opened is kept on this computer over a restart, for
the main window and each workspace's window on its own, the sections inside too. A closed session that
holds the open chat carries a quiet mark. A project filter opens nothing, as it can stay on for days.
Expect passing tests and no line from the last command:

```bash
vp test run apps/web/src/components/sidebar/openSessions.test.ts
vp test run apps/web/src/components/Sidebar.browser.test.tsx -t 'only by its arrow'
git grep -nE 'startsOpen|sectionReveal\b' -- apps/web/src
```

<!-- list: Queue, drafts and waiting | Agents wake each other less often -->

**Fewer wake-ups:** an idle thread gets its subagents' results, and other agents' ordinary messages,
together in one turn, after 5 minutes at the latest. Only `urgent` starts it at once. Nothing held may
get lost: not at a restart, a settle, a usage limit or behind a person's paused queue. Expect two
defaults of `succeed(5)`, one of `succeed(true)`, and passing tests:

```bash
grep -A2 -E '^  (subagentResultHoldMinutes|laterMessageHoldMinutes|holdAgentMessages): [A-Z]' packages/contracts/src/settings.ts | grep -o 'succeed([a-z0-9]*)'
vp test run apps/server/stories/HeldResults.story.ts apps/server/stories/JoinedWakes.story.ts
```

<!-- list: Questions from agents | An agent never asks without a question card -->

**No question without a card:** an agent whose reply asks the user something, with no card for it, is
sent back once, in the write that ends the turn, so the thread is never announced as finished twice. A card
for another question does not count: the words of the question must stand on one (`unaskedQuestion.ts`).
Never for subagents, and never twice for one turn. Expect one `succeed(true)` and passing tests:

```bash
grep 'remindUnaskedQuestions: Schema.Boolean' packages/contracts/src/settings.ts | grep -o 'succeed(true)'
vp test run apps/server/stories/QuestionReminders.story.ts packages/shared/src/unaskedQuestion.test.ts
```

<!-- list: Questions from agents | A card explains itself, also the next morning -->

**A question card carries its own context,** so it makes sense the next morning without the chat: a
part above the question that scrolls by itself, and a large view with the same half-typed answer. A
message the user sends meanwhile never shows on the card: it is usually about something else. Expect
passing tests and one line for the text agents read:

```bash
vp test run apps/server/stories/QueueAndHolds.story.ts -t 'keeps its context|waits on shows'
vp test run apps/server/src/mcp/toolkits/core.test.ts -t "stores a card's context"
grep -n 'opens it the next morning and remembers nothing' apps/server/src/mcp/toolkits/message/tools.ts
```

<!-- list: Questions from agents | A card is never closed by accident, and can still be answered later -->

**A question is never closed by accident.** No X on a question card. The red **Dismiss** stands a clear gap apart and
asks first. Esc never dismisses. A question that closed without an answer keeps a row in the chat with **Answer after
all**, which opens it again with what was typed; one the agent stood still for is then answered by a message. Phones
read a reopened question like a new one: it is a new request, whose id starts with the first one's, so a late answer
to the closed one is refused. A typed answer is never lost: with its files it stays with its question over a restart,
a dismissal, Stop and a failed session, and goes to the message box under its question when another device answered
first. A file leaves its question only when the server took that very answer or names the file's upload
(`answerUploadIds`), or once it is in the message box. The phone apps key drafts by the exact request. Expect passing
tests, two uses of the button and the capability in the server:

```bash
vp test run apps/server/src/orchestration-v2/runtimeLayer.test.ts -t 'dismisses a message-capable question'
vp test run apps/web/src/components/chat/ComposerPendingUserInputPanel.navigation.browser.test.tsx -t 'opened again'
vp test run apps/web/src/questionAttachments.test.ts apps/web/src/questionAnswers.test.ts
git grep -n '<DismissQuestionButton' -- apps/web/src/components/chat
grep -n 'questionReopen: true' apps/server/src/environment/ServerEnvironment.ts
```

<!-- list: Questions from agents | An agent can take back its own card, and you see why -->

**"i guess those are question card you never get a chance to cancel?"** (2026-12-30, about a card that was overtaken).
`ask_user` takes a card back with `itemId` and `withdraw`, the reason; with new `questions` a new card takes its place in
the same step. The chat then says "Withdrawn", the question and why, with **Answer after all** as on a dismissed card. For
every list, count and the phones it is a dismissal (`withdrawnReason` on the card's item is all that is new), so older
apps and servers go on. Who is first wins: an answer that came first stays and reaches the agent; one that comes after
the withdrawal is refused, and the words stay with the question (on the phone in its message box). Expect passing tests:

```bash
vp test run apps/server/stories/QueueAndHolds.story.ts -t 'its agent took back|an answer that came first'
vp test run apps/server/src/mcp/toolkits/core.test.ts -t "stores a card's context"
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t 'its agent took back')
```

<!-- list: Questions from agents | What an agent assumes never counts as your decision -->

**"Yes, send it (Recommended)"** (2026-12-30, on the card about repairing the texts for agents, after two reviews). An
open or dismissed card decides nothing: agents call their assumption that, in replies, update pages and handoffs, and a
helper's too. A helper marks what it assumed. Its question is answered from the owner's words, the code or the docs; only
a choice that is the owner's goes to the owner.
Each question of a card shows its own assumption. A thread read later says who answered a card. The rule stands once, in
`T3_CODE_QUESTION_INSTRUCTIONS`, and upstream's notice of a helper's question (`DelegatedTaskQuestionReactor.ts`,
`remoteQuestion.ts`) says the same; **"the part shiped wiht upstream t3code leave it as is unless it interferes with features
in our fork"**. After a change to these texts, run the `questions` cases of `evals/mcp-tool-use`. Expect one line each:

```bash
grep -n 'Decided is only what the user said' packages/provider-core/src/server/orchestrationInstructions.ts
grep -n 'as your assumption, not confirmed by the user' apps/server/src/mcp/delegatedTaskModes.ts
```

<!-- list: Questions from agents | A card has its own title bar -->

**A question card has a title bar of its own** in the VS Code-like layout: darker than the bars above it
and the gray card below, "Question · " before the agent's heading, and **Dismiss** as large as the button beside it,
with the same small margin at the right as the buttons of the bars above. Expect one line each:

```sh
grep -n '^:root\[data-layout-mode="vscode"\] \[data-question-title\]' apps/web/src/index.css
grep -n 'data-question-title' apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx
```

<!-- list: Questions from agents | In a narrow window the buttons of a card are icons -->

**A question card in a narrow group** keeps its heading on one line, cut with "…", its buttons beside it
as icons (the red Dismiss too), and has no box inside the box. Expect one
line:

```bash
grep -n '<Trash2Icon' apps/web/src/components/chat/QuestionButtons.tsx
```

<!-- list: Questions from agents | An answer can hold pictures, quotes and files -->

**An answer can hold whatever a message can,** also in the large view of a question: that view shows
the message box itself, moved there, never a plain text field of its own. Nobody has to leave that view
for a screenshot or a quote: a paste or drop anywhere in it goes into the answer, and text on the card
has the chat's right-click **Cite**. Pictures and quotes reach the agent, also for a question it waits
on. Expect passing tests and three lines:

```bash
vp test run apps/server/src/orchestration-v2/Orchestrator.control-reads.test.ts apps/server/src/orchestration-v2/ThreadMessageIntake.test.ts
grep -n 'onPasteOutside(event.clipboardData' apps/web/src/components/chat/QuestionCardDialog.tsx
grep -n 'createPortal(composerSurface, answerSlot)' apps/web/src/components/chat/ChatComposer.tsx
grep -n 'ref={onAnswerSlot}' apps/web/src/components/chat/QuestionCardDialog.tsx
```

<!-- list: Questions from agents | ✓ What you typed in an answer is never taken away -->

**Typed text in a question card is never taken away.** An option and own words are one answer, sent as
the option, an empty line, then the words (`answerWithWords`), or as the last entry of a multi-select.
Picking never touches the text or its files, typing never clears the pick, and a second click takes a
pick back. In the large view the keyboard is in the message box when it opens, after **Next** and after a
tab. A bare digit picks only outside an empty box; Alt+digit picks always. Upstream sets the text aside
instead, and so do the phone apps, through `togglePendingUserInputOptionSelection` in `client-runtime`:
leave that as it is. An adapter that splits answers uses `splitAnswerWithWords`, or sends the readable
text where an agent could skip the words. Expect passing tests and no line:

```bash
vp test run apps/web/src/pendingUserInput.test.ts apps/web/src/components/chat/ComposerPendingUserInputPanel.browser.test.tsx apps/web/src/components/chat/ComposerPendingUserInputPanel.navigation.browser.test.tsx
vp test run packages/client-runtime/src/work-log/userInput.test.ts packages/provider-acp/src/server/elicitationForm.test.ts packages/provider-acp-registry/src/server/opencodeAcp.test.ts apps/server/src/provider/acp/AntigravityProtocol.test.ts
git grep -n 'typed text was set aside\|togglePendingUserInputOptionSelection\|setPendingUserInputCustomAnswer' -- apps/web/src
```

<!-- list: Questions from agents | Each option can have a note -->

**Each option can have a note,** picked or not, in the card and in the large view, but not where only an exact
value counts. Notes stay through picks, **Next**, folding the question and a restart, and go to the message
box with the other words when the question is lost. They are sent inside the words, one line each before the
words for the whole question, such as `Note on "Skills page" (not chosen): not yet`, so no server or agent
needs a new field. `questionAnswers.ts` alone writes and reads them. A note is a small message box
(`OptionNoteBox`): the tool row acts on it, and a picture pasted there stands in its words and goes along with the
answer. Expect passing tests and one file:

```bash
vp test run apps/web/src/components/ChatView.browser.test.tsx -t "pasted into an option"
vp test run packages/shared/src/questionAnswers.test.ts apps/web/src/questionAnswers.test.ts apps/web/src/questionAttachments.test.ts
git grep -lF 'Note on ${JSON' -- apps packages ':!*.test.*'
```

<!-- list: Message box | Undo brings a picture and its label back together -->

**Undo never leaves a picture's label without its picture.** The × on a picture goes through the text
(`removeLabels`), so undo brings back both and redo takes both. A new picture's label stands at once and
its description window opens before the picture is ready; what is typed there is never lost, whatever
happens to the picture. A picture can be named again from the `@` list, where the message's pictures come
first, and from the right-click menu of its tile, which has no entry to remove it. "Replace picture…" there
swaps every label of it in one undo step, also in the comments on quotes, and "Edit description…" opens the
comment when only that names the picture. Expect passing tests and three lines:

```bash
vp test run apps/web/src/components/ChatView.browser.test.tsx -t "pictures removed with the x|described while it is prepared|Replace picture reaches"
grep -n 'removeLabels(contextIds, pictureId)' apps/web/src/components/chat/ChatComposer.tsx
grep -n 'matchPictures(pictures, pathTriggerQuery)' apps/web/src/components/chat/useComposerMenuItems.ts
grep -n 'Name it here in the text' apps/web/src/components/chat/pictureMenu.ts
```

<!-- list: Message box | The comment on a quote can hold pictures and files too -->

**The comment on a quote is a small message box** (`CitationCommentField`): the tool row on top of it, the `@` list, and
pasted pictures and files, which belong to the message, count in its numbers, come and go with undo and leave with a
discarded comment, also the files of an answer to a question, which no words name. A file that goes in by its path stays
in the comment too. Undo of a discard brings the quote back without its box. Its corner changes the size, never beyond
the window, and each computer remembers it. The comment stays inside the quote's link with no new field, so everything
that asks what a text names must use `collectNamedContextReferences`, and what shows or searches a comment never shows
link syntax. A picture's description has the `@` list and takes pasted pictures too, but only as words such as
`picture 3`: a label is one line of plain text, also on the phones, so it has no tool row. Near its limit (`wordsThatFit`) only
what is put in gets shorter, never the words that stood there. Expect passing tests and three files:

```bash
vp test run apps/web/src/components/ChatView.browser.test.tsx -t "into the comment on a quote|nearly full description"
vp test run packages/shared/src/composerContextReferences.test.ts apps/web/src/components/chat/AssistantCitationChip.browser.test.tsx
vp test run apps/web/src/components/ComposerPromptEditorTiptap.citationDraft.browser.test.tsx
git grep -lF 'useNoteMentions({' -- apps/web/src/components/chat ':!*OptionNoteBox*'
```

<!-- list: Questions from agents | The large view is in the app or a window of its own, and can be resized -->

**The large question window opens inside the app or as a window of its own, as Settings says, and is resized** by its edges, corners and the line between
text and answers, and moved by its top row. A double-click brings the standard size back. Each computer
remembers it. It is never over the system's buttons, and fits itself into a smaller app window without
losing the size. Expect passing tests:

```bash
vp test run apps/web/src/components/chat/questionWindow.logic.test.ts apps/web/src/components/chat/ComposerPendingUserInputPanel.browser.test.tsx
```

<!-- list: Message box | ✓ Typed text is never lost, also when a question comes in -->

**A question never takes the box away from a message being written.** With a draft or a file in the box, or
just after typing, it comes in as a yellow band with a plain **Answer** button, and no timer or send opens it.
In the VS Code-like layout the tool row of the message box has the tabs **Answer** and **My message** at its
right end while a question waits, also in the large view; the box then says "Comment on the whole question".
Folding the card is the same as **My message**, and a folded question is a yellow row without a button. Every
question is yellow here, also one the agent does not wait for. One line, 2 px, goes round what the user is
writing: the question, the Answer tab and the box in yellow, or the My message tab and the box in the accent
color; the tool row stays outside, and the open tab has a bold upper edge (`data-outlined`). The
tabs, the arrow and Alt+Q (Ctrl+Q on a Mac) work for blocking questions too. Only the user moves the
box: an open question stays open when another arrives, also a blocking one (`useQuestionPlaces`). A message
sent while a blocking question waits is queued, never steered. An answered question's tab has a solid green
mark. In the VS Code-like layout everything that stands on the message box is 12 px narrower at each side, so it
reads as a thing of its own, and no corner is round. The box in the large
view has the box's own colors (`composerColorsClassName`). Upstream shows the question after 1.5 s without typing and has no way back. Expect passing tests and
no line:

```bash
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'never takes the message box'
git grep -n 'activeUserInput(' -- apps/web/src
```

<!-- list: Questions from agents | Each question of a card shows its own pictures -->

**Each question of a card shows its own page.** `ask_user` refuses a card with several questions whose
shared `context` is long or has pictures while no question has a part of its own. The large view names
the questions as tabs, starts each page at the top, folds the shared part from the second question on
and comes back to where each page was left. Expect passing tests and three lines:

```bash
vp test run apps/server/src/mcp/toolkits/core.test.ts -t "stores a card's context"
git grep -n 'What all questions are about\|<QuestionContextScroll$' -- apps/web/src/components/chat
```

<!-- list: Questions from agents | The tabs of a card's questions stay in one row, with Dismiss above them when both have no room -->

**"when possible, make the tabs of question together and shift dismiss up one row above if it is interfering.."
(2026-12-30).** In the large view the tabs of a card's questions take a second row only when they alone are wider
than their part of the window. Expect a passing test:

```bash
(cd apps/web && vp test run --project browser src/components/chat/ComposerPendingUserInputPanel.browser.test.tsx -t 'keeps the tabs of its questions')
```

<!-- list: Machines and updates | Long lists use the height of the window -->

**A floating list uses the height there is.** The palette starts near the top and grows downwards to the
window's height less 5 % at each end; lists that hang on a button take the room beside it. A short list
stays short, and the search field stays where it is while typing. No fixed cap on a list of its own.
Capped on purpose: the composer's `@` and `/` menu, which would cover the chat, the model picker over
the message box (half the window), and lists inside a page or a form. Expect no line:

```bash
git grep -nE '(ComboboxList|AutocompleteList|CommandList|MenuPopup|SelectContent)[^>]*max-h-[0-9]|23rem|max-h-105' -- apps/web/src/components apps/web/src/workspaces ':!*ComposerCommandMenu.tsx'
```

<!-- list: Tabs and windows | A tab or session dragged to the large blue field in the center opens in a new window -->

**Dragging a tab, or a session from the list,** shows a "New window" field in the center, also in a
maximized window. It is large and solid blue with white text, darker with a white line under the pointer, and smaller
in a small window (owner, 2026-12-29). It wins over the group below it, which still takes the tab around it. Both can
go to any window. Expect five lines or more, two uses of the shared `tabDrag` for sessions, then one line:

```bash
grep -n 'isOverNewWindowSpot\|newWindowSpot' apps/web/src/components/chat/threadContextDrag.ts
grep -c 'tabDrag(view' apps/web/src/components/chat/threadContextDrag.ts
grep -n 'bg-new-window ' apps/web/src/components/chat/ThreadContextDragGhost.tsx
```

<!-- list: Tabs and windows | Only the top row of a window moves it -->

**Only the top row of a window moves it** in the VS Code-like layout. The strip with the gear at the lower left
is no drag region, or the desktop's own window menu opens there; a right-click on it opens the menu of the rows
above. Expect one line:

```bash
grep -n 'isElectron && !layout && "drag-region"' apps/web/src/components/sidebar/SidebarChrome.tsx
```

<!-- list: Session list | A hint never covers the thing it explains -->

**A hint never covers what it explains.** In the VS Code-like layout every hint in the session list, its bottom
strip too, opens beside the list at the height of its row, at the other side when there is no room. A hint
that only repeats text shown in full is not opened. Expect three lines:

```bash
grep -n 'BESIDE_LIST' apps/web/src/components/ui/shared-tooltip.tsx
```

<!-- list: Chat | A right-click opens a menu only where there is something for it -->

**A right-click opens a menu only where there is something for it.** In the app's own windows: a text
field (spelling, Cut, Copy, Paste, Select All), selected text (Copy), a link, an e-mail address or a
picture. Pages in the built-in browser keep the full menu. Ctrl/Cmd+A outside a field, terminal or file
never selects the text of the whole window. Expect a passing test and one line:

```bash
vp test run apps/desktop/src/window/DesktopWindow.test.ts -t 'only where there is something for it'
grep -n 'keepSelectAllInFields();' apps/web/src/appInit.tsx
```

<!-- list: Chat | All right-click menus look like the rest of the app -->

**In the VS Code-like layout the app draws every one of these menus itself** on Windows and Linux, in the look of
its other menus: `menu-styles.ts` is the one place for both. The desktop app sends its menu for text, links and
pictures to the page (`textMenu.ts`) and runs what was chosen there. The system's menu stays on macOS, in the
native layout and for pages in the built-in browser. Expect one line:

```bash
grep -n 'startTextMenu();' apps/web/src/appInit.tsx
```

<!-- list: Tabs and windows | ✓ No tab disappears, also not in a small window -->

**No tab disappears:** when a split half has no room, its tabs stay in the strip of the shown half. Expect two uses:

```bash
grep -c '<OtherPaneTabs ' apps/web/src/components/ChatPaneHost.tsx
```

<!-- list: Settings, usage and sound | Lists and tabs never select text -->

**Lists, tabs and headers never select text**, and full screen leaves no room for window buttons.
Expect one rule and two lines:

```bash
grep -A5 '^\[data-app-sidebar\],' apps/web/src/index.css | grep -c 'user-select: none'
grep -c 'data-window-fullscreen' apps/web/src/index.css
```

<!-- list: Queue, drafts and waiting | What the agent waits for is a bar on the message box -->

**What the agent waits for is a bar on the message box**, above the queued messages, in the VS Code-like layout. A
click anywhere opens it; **Stop** is there only while it is open. Its list has the height limit of the queue and never
scrolls the chat. A helper's question, the goal and "Stopping" stay lines in the chat, and so does this one where
there is no message box. What only the owner can do has a yellow bar of its own, "Your turn". Expect a passing test
and two lines:

```bash
vp test run apps/web/src/components/chat/BackgroundWorkDetails.browser.test.tsx -t 'bar on the message box'
grep -nE 'const workBar|<BackgroundWorkBar' apps/web/src/components/ChatView.tsx
```

<!-- list: Queue, drafts and waiting | ✓ A queued message always shows Send now, Edit and Remove; nothing moves on hover -->

**Queued messages** always show Send now, Edit and Remove as icons, also in the folded card: nothing
appears or moves on hover, and shortcuts are only in the hints. Expect `0`:

```bash
grep -cE 'group-hover/queued|<Kbd' apps/web/src/components/chat/QueuedRunsControl.tsx
```

<!-- list: Queue, drafts and waiting | The queue is sorted by dragging a message at its grip -->

**A queue row starts with its grip**, then the number, a person or a robot for who wrote it, and the text. An
answer to a question has the question bubble instead of the person ("q/a should have a different icon to
differentiate with my own message", 2027-01-01). Only the six dots drag, by mouse and touch, and the arrow keys on them move the row by one. There are no arrow buttons.
A message that cannot move has no grip. Expect a passing test, then `0` and `2`:

```bash
vp test run apps/web/src/components/chat/QueuedRunsControl.browser.test.tsx -t 'on its grip'
grep -cE 'ChevronUpIcon|queuedRunMoves' apps/web/src/components/chat/QueuedRunsControl.tsx
grep -c 'QueuedAuthorIcon' apps/web/src/components/chat/QueuedRunsControl.tsx
```

<!-- list: Queue, drafts and waiting | A queued message is not sent while you edit it -->

**A queued message that is being edited is not sent** ("mine wait, agents' go on"): the person's own messages
after it wait too, agents' go on, bundled as always. The hold is on the server and has no timer. It ends with
save, cancel, Send now or remove, by whoever does it, and an idle session goes on at once. Saving and letting
go are one write, so the old text never goes out. A row edited elsewhere says so and has **Stop editing**. An
agent sees the state in `t3_queue` and cannot change a message that is being edited. A server without
`queuedRunEditHold` sends it as before. Expect passing tests, then `5` and `2`:

```bash
vp test run packages/shared/src/queuedRunEditHold.test.ts
vp test run apps/server/stories/QueueAndHolds.story.ts -t 'message being edited'
grep -n 'runsHeldByEdit(' apps/server/src/orchestration-v2/Orchestrator.ts packages/client-runtime/src/state/threadWorkflows.ts | grep -c .
grep -rn 'queuedRunEditHold: true\|\.queuedRunEditHold === true' apps/server/src apps/web/src | grep -c .
```

<!-- list: Queue, drafts and waiting | One button sends the whole queue -->

**One button sends the queue, and one choice says how it goes out by itself.** "even if it's only just my
messages, can i also have a way to have all my messages to send all at once when it is my turn? i'm not
tlaking about steering, i'm tlaking about still wait until ehn agents would typically process the queue"
(2027-01-01). Of the card's options: "A: choose once in the menu".

"Send all" stands at the top right of the queue, not above the first row's ✕, and always has an arrow. Its
menu has "Send all", with "Send mine" and "Send agents'" only when both kinds wait, then a line and the heading
"When the agent is ready" with a tick at one of "One by one", "Mine as one" and "All as one". Nothing else
stands there, no item deletes anything, and nothing is called "clear". The explanations are in the hints.

- **Now:** the chosen messages go out as one, in one server write.
- **When the agent is ready:** "One by one" is the standard and changes nothing. With the others the messages
  join only as the turn starts, in the order of the queue; until then each row stays its own. The choice is
  the setting "When the agent is ready" under Sending messages, the same on all machines. "All as one" also
  takes agents' messages, subagents' results and T3 Code's notices, and none of them may get lost. When the
  turn ends before the agent has it (a limit, a failure, Stop, a restart), each message is its own row at its
  old place again, and the next start joins anew. A choice that an administrator locked is shown, not offered.
- **Both:** each part says who wrote it, for the agent and in the chat. What is being edited stays. Commands
  and whatever else needs its own turn go on their own. The joined turn counts as the person's.

Expect passing tests, then `3`, `3`, `0` and one line:

```bash
vp test run packages/shared/src/queuedSendTogether.test.ts
vp test run apps/server/stories/QueueAndHolds.story.ts -t 'waiting messages as one|too long to go out|Waiting messages that go out as one'
vp test run apps/web/src/components/ChatView.browser.test.tsx -t "queue's menu"
grep -cE '(all|mine|agents): gt`Send ' apps/web/src/components/chat/SendQueueTogether.tsx
grep -cE 'label: gt`(One by one|Mine as one|All as one)`' apps/web/src/components/chat/SendQueueTogether.tsx
grep -ciE 'clear|remove|MenuItemDetail' apps/web/src/components/chat/SendQueueTogether.tsx
grep -A2 '  joinQueuedMessages: JoinQueuedMessages.pipe' packages/contracts/src/settings.ts | grep -o 'succeed("one-by-one" as const)'
```

<!-- list: Queue, drafts and waiting | Drafts and timed messages belong to a session -->

**Drafts and timed messages belong to a session** and stand in a bar above the message box, below the
queue, in the VS Code-like layout. The arrow right of Send, Ctrl+S and the command palette save the
message, now or with a time; "Send at" has one box for date and time that also works by typing. Ctrl+S in
an empty box opens the bar. The pencil takes a draft off the list, with its time, until Ctrl+S puts it
back, so a half-corrected text never goes out. A time that is off never comes back by itself: when the
opening is cut off, the draft stays on the list in red with the time it had, and a message says so. It
goes out as an ordinary message behind a running turn, with the model the session has then. A failed save
leaves the message box as it was; one that could not go out stays, in red, without its time. **No agent
sees a draft or can make one,** on purpose. A new session without a first message, a server without
`sessionDrafts` and the other layouts keep the list of this computer on Ctrl+S. Expect passing tests and
one line:

```bash
vp test run apps/web/src/components/chat/DraftsControl.browser.test.tsx apps/web/src/components/chat/draftTime.test.ts
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'could not be saved|connection breaks while it is opened|no room for all its files'
vp test run apps/server/src/sessionDrafts/SessionDraftService.test.ts
vp test run apps/server/src/mcp/toolkits/core.test.ts -t 'before it is sent'
grep -n '<SendOptions' apps/web/src/components/chat/ChatComposer.tsx
```

<!-- list: Message box | You choose which attachments go along when you cut or delete text -->

**"perhaps this is also soemthing that gets a configurable in settings for each of the type of attachement that could be
leftover after cut and dleete"** (2026-12-27). One switch for all and one each for named pictures, other pictures, files,
videos and links (`composerCutTakes…`), all on. What stays keeps its chip in the text; pictures stay above the box.
Deleting one attachment alone always works. Expect passing tests:

```bash
vp test run apps/web/src/components/chat/ComposerLinks.browser.test.tsx
```

<!-- list: Session list | Different projects with the same name have different colors -->

**"unique project colors"** (design of 2026-12-24). A project's color hangs on its name. Of different projects with one name
the oldest keeps it, and each other one gets the free color least like the others, by its repository or folder. One
project on several computers has one color, and a color set by hand wins. Expect passing tests:

```bash
vp test run apps/web/src/projectIdentity.test.ts
```

<!-- list: Tabs and windows | The two layouts are called Native and VS Code-like -->

**"layout has native and vscode-like instead of classic and agents."** (2026-12-14). Expect both names:

```bash
grep -nE 'label: gt`(Native|VS Code-like)`' apps/web/src/settingsWindow/pages/AdvancedExperiments.tsx
```

<!-- list: Queue, drafts and waiting | What you typed and did not send is on your other computers too -->

**What is typed and not sent follows the person to their other computers,** kept by the session's server
(`session_unsent`). It never overwrites or brings back other text: only an empty box, or one unchanged
since the last exchange, is filled. Otherwise one line above the box offers the other text, opens to show it,
and has **Use both** (nothing of either is lost; a second reply target becomes a quote), **Use the other** and **Keep mine**. A key in the text, or one that waits beside it, stays on its computer. Not for a
new session before its first message. Expect passing tests:

```bash
vp test run apps/web/src/components/chat/unsentSync.test.ts apps/web/src/components/chat/unsentText.test.ts packages/shared/src/unsentTexts.test.ts
```

<!-- list: Message box | Alt+Enter sends and closes the tab -->

**Send and close the tab** (`Alt+Enter`, VS Code-like layout) stands behind the arrow right of Send. It
closes only the tab it was pressed in, once the message is sent or queued. Expect one line each:

```bash
grep -n 'composer.sendAndCloseTab' packages/shared/src/keybindings.ts
grep -n 'windowAtSend,' apps/web/src/components/chat/useComposerSend.ts
```

<!-- list: Session list | ✓ A hidden list slides out over the chat when the mouse rests on the left edge -->

**A hidden session list slides out** when the mouse rests on the window's left edge, over the chat and without moving
it, and goes away when the mouse leaves. Its pin, and the list button in the title bar, switch between the two at
once. The edge holds no button ("bottom left tiny little hover > button", 2027-01-01: not needed "anymore, as hover
to the left automatically opens the side panel"). A mark on the list button says that the bell or the gear of a
hidden list has something, in red after a failed update. **In a narrow window** the open tab always stays in view and
waiting tabs shrink to their icons at the front. Expect passing tests and one line:

```bash
vp test run apps/web/src/lib/keepTabInView.browser.test.ts apps/web/src/tabFront.logic.test.ts
grep -rln '<ListPeek\|<layout.ListPeek' apps/web/src
git grep -l 'data-list-news=""' -- apps/web/src
```

<!-- list: Machines and updates | The update command asks one question -->

**`t3 update` asks one question** for the service and the desktop app together. Expect one line:

```bash
grep -n 'Restart the service and update the desktop app' apps/server/src/cli/update.ts
```

<!-- list: Machines and updates | The update window updates the apps of other machines too, without force -->

**The update window updates the desktop apps of other machines too**, not only their servers, and
never by force: no dialog, no password, no killed or started app there, and typed text survives.
Expect passing tests, one line that asks each updated server for its app, and one that saves first:

```bash
vp test run apps/server/src/desktopUpdate apps/desktop/src/updates/DesktopServiceAppUpdate.test.ts apps/web/src/saveWork
vp test run apps/web/src/components/sidebar/updateEverything.logic.test.ts -t 'desktop apps of other machines'
grep -n 'await updateApp(app, true)' apps/web/src/components/sidebar/useUpdateEverything.ts
grep -n 'yield\* saveWork.saveAll' apps/desktop/src/updates/unattendedInstall.ts
```

<!-- list: Machines and updates | ✓ The update window: you tick machines and programs -->

**The update window is a table of ticks:** machine by T3 Code and each agent program, one tick per cell, per
machine, per column and for all. T3 Code starts unticked where threads run, never disabled, and so does a
Codex from a package manager where a Codex chat runs. Threads that come later change no tick. New rows
and columns go to the end, so nothing moves under the pointer. A machine that is not connected is not shown
or counted at all; one with another reason stays, gray. The T3 Code cell says only "Server", "Server, app" or
"App". Upstream has a yes/no window. Expect passing tests:

```bash
vp test run apps/web/src/components/sidebar/updateEverything.logic.test.ts -t planUpdateEverything
vp test run apps/web/src/components/sidebar/SidebarUpdatePill.browser.test.tsx -t 'leaves ticked'
```

<!-- list: Session list | Every project has its own color -->

**Project colors:** no two projects share a color until all 17 are used, and only the icon shows it
unless the user picks the rows too. Without that, a project's heading and strip have the lighter gray of the
session list's levels, because colored neighbors clash. Expect one line for the gray, `"icon" as const` as the
default, and passing tests:

```bash
grep -n 'bg-sidebar-project"' apps/web/src/components/sidebar/SidebarSectionLine.tsx
grep -A2 'projectColorMode:' packages/contracts/src/settings.ts
vp test run apps/web/src/projectIdentity.test.ts
```

<!-- list: Chat | ✓ Columns: each tab has its own number, and they never get too narrow -->

**Message columns** stay when a chat gets narrow, and the columns button changes only its own tab.
A column has at least 40 characters (`LOWEST_CHAT_MIN_LINE_WIDTH`): below that a chat shows one column
fewer at a time, and they come back by themselves. The number the owner asked for is never overwritten.
"Shortest line" and "When narrow" can differ per tab too, in the small window of the columns button: "customization like
that shoul dbe able to get overriden in a window like this" (2026-12-23).
Expect `"keep"` and `"tab"` as the defaults, and passing tests:

```bash
grep -A2 -E 'chatColumns(WhenNarrow|ButtonScope): ' packages/contracts/src/settings.ts
vp test run apps/web/src/components/chat/canvasStore.test.ts
```

<!-- list: Chat | A short chat uses only the columns it fills -->

**A short chat shows only the columns it fills** (`chatColumnsFill`, on). One column alone is as wide as a
chat with one; from two on they have the width of all, so nothing wraps anew as a column joins. A column
joins once a quarter of it would be filled, and goes below a tenth. The height of the message box does not
count: typing must not move the chat. Expect passing tests in the file above.

<!-- list: Message box | Each tab has its own height of the box -->

**The height of a message box belongs to its tab,** also when the terminals below take from it. An open
question has a height of its own there, and the question window one for every question. On the page of a new
chat the upper edge follows the drag. While a question is folded, a long message grows into its room:

```bash
grep -n 'composerBoxKey(chatKey' apps/web/src/components/chat/ChatComposer.tsx
grep -n 'useFoldedCardRoom(' apps/web/src/components/chat/ChatComposer.tsx
grep -n 'composer-lift' apps/web/src/components/ChatView.tsx
```

<!-- list: Settings, usage and sound | Ctrl+Shift+N starts a session without a project -->

**Ctrl+Shift+N starts a session without a project,** on this computer. Ctrl+N starts one in a project, and
Ctrl+Alt+N one in the current project. Upstream has the last two keys the other way round. Saved shortcuts
follow only while the person changed neither of the two. Expect passing tests:

```bash
vp test run apps/server/src/keybindings.test.ts -t 'Ctrl[+]Shift[+]N'
```

<!-- list: Tabs and windows | Closing a pulled-out window asks what becomes of its tabs -->

**Closing a window that was pulled out asks what becomes of its tabs:** close them, or move them back to the
window they belong to (`pulledOutWindowClose`), in a dialog of the system with "Don't ask again". A workspace's
own window keeps its tabs and never asks. Quitting never asks. Expect a passing test:

```bash
vp test run apps/desktop/src/window/DesktopWindow.test.ts -t 'held pop-out'
```

<!-- list: Chat | Texts meant only for the agent never show -->

**Text for the agent never stands in the chat:** no `[T3 Code: …]` header, task or item id where a person
reads. Messages sent together show each sender with its words. An answered question card, by an option or
own words, is one button where it was answered and opens the card frozen, with all options, notes and
words; where it was asked before stands the way to the answer, and "Not answered" for a closed one. Expect
the shared reader in the chat and in find, the button in both places, and passing tests:

```bash
git grep -l '@t3tools/shared/agentText' -- apps/web/src/session-logic.ts apps/server/src/orchestration-v2/ThreadFind.ts
git grep -l '<AnsweredCardButton' -- apps/web/src/components/chat
vp test run packages/shared/src/agentText.test.ts
```

<!-- list: Chat | Pictures and pages are never cut between two columns -->

**Nothing that can't be read in two parts is split between two columns:** pictures, pages, diagrams,
videos and apps stand whole in the column with their larger part, at most about half a column high. The
other column shows a line that brings them back, never an empty box or a gap above a quarter column. At
the thread's end the free space is below the last message, not on top of the last column, and new text
fills it before anything scrolls (scrolling up past the last picture may leave its whole place empty); the message box and question cards never move a picture's column. A
page goes on running as it changes the column. No line of text is lost or repeated. Scrolling up stops
with the first message at the top of the first column, and older messages load before a column is empty.
Expect passing tests:

```bash
vp test run apps/web/src/components/chat/timelineColumnLayout.test.ts
vp test run apps/web/src/components/chat/MessagesTimeline.browser.test.tsx -t 'keeps a page whole'
```

<!-- list: Chat | A picture shows larger when the mouse rests on it -->

**A picture or diagram shows larger while the pointer rests on it** (0.7 s): in the chat, question cards,
queued messages and the message box, small ones too: those grow above their real size, up to 3 times and
480 px on the longer side. Only when that shows nothing larger does nothing open. It never fades or moves
the chat, and nothing opens on touch. **"similarly for other elements such as an interactive embedded webview"**
(2026-12-25): a page in the chat grows the same way, up to 1144 px wide, and is the same live page, so it never
reloads or loses what was typed. Not while somebody works in it: after a click, a key or scrolling it stays small until
the mouse has left it. Its button to open it large is always visible.
Expect two lines, then every file that shows such a picture:

```bash
git grep -nE '^const MAX_GROW(TH|N_PX) =' -- apps/web/src/components/media/hoverPreview.ts
git grep -lE 'hoverPreviewProps|setHoverPreviewSource' -- apps/web/src/components/chat
```

<!-- list: Chat | Cite from a Markdown preview, and copy a citation for another session -->

**"i couldn't just select in preview and cite it ... there hsould also be a way to cite messages and copy the cited section
so i can easily paste what i want to cite to another thread ... why can't they have consistent visual, i.e., all in
exissting cite source code type of view"** (2026-12-31). The rendered view of a Markdown file has **Cite** like the source
view, and **Cite** and **Copy as citation** on right-click as in the chat (`openMenu` in `FileSelectionToolbar.tsx`), and gives the file's lines (`markdownSourceLines.ts`), up to 1 MB. Each citation has **Copy as citation**; a file's
copy holds its full path, as another session has another folder. An update is cited as a file quote is, with page, section
and version (`updateCitationSectionId`), and `t3_update_read` takes the id of the session that has the page. Expect passing
tests:

```bash
vp test run apps/web/src/components/files/FilePreviewPanel.browser.test.tsx packages/shared/src/composerContextReferences.test.ts
```

<!-- list: Message box | Cite opens the same comment box everywhere, and cited words look the same -->

**"why the hell when i click cite in the update page, i cannot add comment?" (2027-01-01), "B: everything violet
(Recommended)"** (2026-12-31, to "Should words cited from a chat message also look like cited source code in the message
box?"). **Cite** opens the chat's box for an optional comment at the marked words: in a message, a question card, an update
page (also as a tab of its own and in another window), a rendered Markdown file, source code and a PDF. Saving it empty
cites without a comment, Cancel leaves the message as it was. In files the button is called "Cite" too, and Alt+K does the
same: **"Open the box too"** (2027-01-01, to "Should Alt+K in an open file also open the comment box?"). "Copy as citation"
has no box.

In the message box of the VS Code-like layout all cited words have one violet label: the quote mark and the first words, or
the name of the file or page with its place, no frame, no ground, no pencil. A click opens the comment's box, Ctrl+click
goes to the source. With a comment a speech bubble stands in place of the quote mark, and words and comment show on mouse
rest. In a waiting message of the queue the label of a chat quote leads to the source. The sent message keeps its gray box
with the comment below it, and the agent gets the comment with the words. The Native layout keeps its own label for words
of a message. There is one box, `CitationCommentPopover.tsx`; never build a second. Expect passing tests, and one file:

```bash
vp test run apps/web/src/components/chat/ComposerPictureChip.browser.test.tsx -t 'plain label'
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'cites words of an update page'
vp test run apps/web/src/components/files/FilePreviewPanel.browser.test.tsx apps/web/src/components/files/PdfViewer.browser.test.tsx -t 'quot|comment'
vp test run packages/shared/src/composerContextReferences.test.ts -t 'gives the agent the comment'
git grep -l '<AssistantCitationCommentEditor$' -- apps/web/src
```

<!-- list: Chat | You can cite your own messages too -->

**The user can cite their own messages,** as they can the agent's. A click on the quote goes back to the
message, and the agent is told that a quote can be either's words. Expect two lines:

```bash
git grep -n '<AssistantCitationSource$' -- apps/web/src/components/chat/TimelineUserMessageRow.tsx
git grep -n 'readonly found: boolean' -- apps/web/src/components/chat/citationProcedure.ts
```

<!-- list: Chat | The pictures of a sent message are small and in one row -->

**The pictures of a sent message stand small and whole in one row, all of one size** (VS Code-like layout):
frames of 106×80 px on white with the quiet border of the message box, never black, right-aligned, starting at picture 1; the row scrolls sideways when
they don't fit, fades where it is cut, and a plain wheel still scrolls the chat. The order is that of the
text, the same number stands on the picture's name in the text and in the message box, and a line below
says "5 pictures". One picture alone has the same frame, without a number. Upstream's cropped collage stays only in
its own layout. Numbers and names are light blue with dark blue text, solid at every contrast setting, from
one component (`PictureLabel.tsx`) for the text and the message box. Expect passing tests and two lines:

```bash
vp test run apps/web/src/components/chat/sentPictures.logic.test.ts
git grep -n '<PictureLabel$' -- apps/web/src/components/contextChipParts.tsx
git grep -n '<SentPictures$' -- apps/web/src/components/chat/TimelineUserMessageRow.tsx
```

<!-- list: Message box | The buttons of the message box never overlap; in a narrow window the icons stay longest -->

**"The composer gets that super messed up overlapping button AGAIN" (2026-12-29).** However narrow the message box
is, its icons never overlap. It goes by its own width, not the window's: first the figure of the context goes, then
the names, while the icons stay, and then the row wraps. Attach (in the row of formatting buttons, at worst in its
"…"), the microphone and Send, Submit or Stop are always there. Expect a passing test, then one line each:

```bash
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'icons of the message box never overlap'
grep -n 'EDITOR_COMPOSER_TOOLS_CLASS : COMPOSER_TOOLS_CLASS' apps/web/src/components/chat/ChatComposer.tsx
grep -n 'data-context-figure' apps/web/src/components/chat/ThreadDetailsUsage.tsx
grep -n 'layout === "wrap-narrow"' apps/web/src/components/chat/ComposerBanner.tsx
```

<!-- list: Terminal | Terminals are dark, like GNOME Terminal -->

**Terminals start with GNOME Terminal's dark look and the Tango colors, whatever the theme is.**
The owner changes them in Settings → Look → Terminal. Expect a match in both:

```bash
git grep -n 'foreground: "#d0cfcc", background: "#171421"' -- packages/contracts/src/settings.ts
git grep -n 'look-terminal' -- apps/web/src/settingsWindow/pages/index.ts
```

<!-- list: Session list | A "Working" row at the bottom, which can be turned off -->

**The "Working" row stays off for the owner** (2026-12-27), through its setting `sidebarWorkingShelfEnabled`; never
turn it on again for them. The app itself starts with it on. It is then a fixed row at the bottom of the list in the
VS Code-like layout, never a heading inside the projects, where it scrolled away. It stays with a count of 0. The rows'
right-click menu turns it off, which puts its sessions back into their projects. Expect one line each:

```bash
grep -n 'shelf="working"' apps/web/src/components/sidebar/SidebarSessionShelves.tsx
grep -n 'id="working-shelf"' apps/web/src/settingsWindow/pages/LookSessionList.tsx
```

<!-- list: Session list | The bar below the list has settings, usage, tasks, notifications and terminal -->

**The bar below the session list in the VS Code-like layout** has a gear, the usage icon, a clock, a bell
and, at its right end, the terminal. The clock opens the tab with all scheduled tasks and is pressed while
that tab is in front; then no session is marked as open in the list. Search, pull requests, issues, Wrapped
and the update button are not there. The gear opens a menu like VS Code's, whose last line checks for
updates or opens the update window. The bell lists what else stood there as a pill or a button: a ready,
running or failed update, agent updates, host trouble, a broken tool server, Wrapped; and a machine that
was connected and is offline for two minutes, or all of them at once in one notice. Each has a Dismiss at
its right, apart from its other button, and "Dismiss all" is at the top. Dismissed ones stay under
"Dismissed" below, at most 50, and return only when the matter happens again. New things upstream
puts in the footer go into the bell, never into the row. The banner of an offline machine over the message
box can be closed in this layout. The bell stays a bell while an update runs (owner, 2026-12-29: "there is already update in the
settings menu, so i would drop the update button there"); its list and the gear's menu say how far it is.
Only a failed one, or a restart that can be put off, stands in words in the row (owner 2026-12-23: no text for a running one). The terminal button opens a
menu with the machines, and shows and hides the window's terminal bar; its shells run on. Expect passing tests and one line each:

```bash
vp test run apps/web/src/components/sidebar/SidebarUpdatePill.browser.test.tsx -t 'bar below the session list'
grep -n '<layout.FrameBarRow />' apps/web/src/components/sidebar/SidebarChrome.tsx
grep -n '<StatusText />' apps/web/src/components/frameBar/FrameBarRow.tsx
grep -n 'tasks: TasksButton,' apps/web/src/components/frameBar/FrameBarButtons.tsx
grep -n 'isListInFront(MAIN_PANE_WINDOW' apps/web/src/chatPaneActions.ts
vp test run apps/web/src/components/frameBar/offlineMachines.logic.test.ts
grep -n 'data-dismiss-notice=""' apps/web/src/components/frameBar/NoticeRow.tsx
grep -n 'quietBanner(' apps/web/src/components/chat/useSystemComposerBanners.tsx
```

<!-- list: Machines and updates | Agent updates show in the bell, never as a bar -->

**Agent updates** show on the update button, or in the bell of the VS Code-like layout, never as a bar over
the footer. Expect no file from the first line, and passing tests:

```bash
git ls-files 'apps/web/src/components/sidebar/SidebarProviderUpdatePill*'
vp test run apps/web/src/components/ProviderUpdateLaunchNotification.logic.test.ts
```

<!-- list: Settings, usage and sound | "Needs you" and "finished" have their own sounds -->

**Notifications:** "needs you" and "finishes" each have their own alert, sound and volume. The bus bell
rings for "needs you" unless the user chose otherwise. Each keeps a sound file of the user's own; the one file
of versions up to rev.15 stays for both until each has another. Expect both sounds and passing tests:

```bash
git ls-files 'apps/web/src/assets/notification-*.mp3' | grep -cE 'bus-bell|meow'
vp test run apps/web/src/notificationSettings.test.ts apps/web/src/lib/soundLevels.test.ts
vp test run apps/web/src/ownNotificationSound.browser.test.ts
```

<!-- list: Settings, usage and sound | Shortcuts are those of VS Code, and your own come first -->

**Shortcuts start from VS Code's keys**, and the user's own changes stay over any preset. New upstream
defaults arrive by themselves; check that none takes a key of `VSCODE_KEYBINDINGS`. Expect `"vscode"`,
one use of `layerWithPresets` in `server.ts`, and passing tests:

```bash
grep -A2 'keybindingPreset: KeybindingPreset' packages/contracts/src/settings.ts
grep -n 'Keybindings.layerWithPresets' apps/server/src/server.ts
vp test run packages/shared/src/keybindingPresets.test.ts apps/server/src/keybindings.test.ts
```

<!-- list: Workspaces | A session can be open in the main window and in workspaces at once -->

**Workspace windows:** a session can be open in the main window and in each workspace at once. In the
VS Code-like layout the taskbar says `mt3` in the main window, also without any workspace, and
`<name> – mt3` in a workspace. New code
that asks for "the window of this thread" must say from which window. Expect passing tests, and only
`chatPaneActions.ts` and `toolTabBridge.ts` for the second line:

```bash
vp test run apps/web/src/chatPaneLayout.logic.test.ts apps/web/src/toolTabBridge.test.ts
git grep -l 'findPaneTabWindow(' -- apps/web/src ':!*.test.*' ':!*.logic.ts'
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'in the main window and in a workspace'
```

<!-- list: Workspaces | A workspace is a view of chosen projects and sessions; it owns none of them -->

**Workspaces are only a view:** they own no threads and never copy one, and new threads of their
projects show up by themselves. The main window keeps listing everything. Hiding a thread in a
workspace does not settle or archive it. A project or session whose machine is away stays, in gray,
and saving the dialog never removes it.

<!-- list: Workspaces | Pins belong to the window they were made in -->

**Pins belong to the window:** a pin in a workspace is stored with the workspace and shows only there; a
pin in the main window is the session's own, which phones and agents see. A pin of either kind keeps a
session from being settled by itself. Expect passing tests and one line:

```bash
vp test run packages/shared/src/workspaces.test.ts apps/web/src/workspaces/pins.test.ts
grep -n '!pinnedInWorkspaces.has(thread.id)' apps/server/src/orchestration-v2/ThreadSettlementService.ts
```

<!-- list: Workspaces | ✓ What you click in a window happens in that window -->

**What a window asks for happens in that window:** a click on a tab, a row, a link, a helper, a task's last
session, a new chat, a dropped file or a dialog there never brings the main window forward or changes its
tab, also when both show the same chat. Only what belongs to the main window (Settings, Usage, browser
tabs) goes there. Expect a passing test and nothing from the second line:

```bash
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'one thread in the main window and in a workspace'
grep -n 'windowId = MAIN_PANE_WINDOW' apps/web/src/chatPaneActions.ts | grep -v 'function currentChatPaneLayout\|function chatPaneGridSize'
```

<!-- list: Workspaces | ✓ A project is picked once for all machines -->

**A project is picked once for all machines; any session can be added to a workspace.** The dialog has
one row per project and no machine names, except for a project on a machine that is not connected.
Ticking it covers all its copies, also one whose folder is gone and ones added later. Two different
repositories of one name stay apart, told by their owner; where a name could mean two projects,
nothing is guessed. The session list, its shelves and its filter group by the same rule, so a project
has one row there too; "Keep separate" and a copy shown as its own project still stand alone. A copy
that joined without a repository never gives the row its name or icon, and no new thread starts in it
while another copy works; its pin counts, as unpinning reaches every copy. Single sessions, with or without a
project, are added in the dialog or with **Add to workspace** in the menu of one or several sessions.
Unticking a project takes its single sessions out too, so nothing of it stays listed. Expect passing
tests and one line:

```bash
vp test run packages/client-runtime/src/state/projectGrouping.test.ts -t 'copy without a repository'
vp test run apps/web/src/workspaces/members.test.ts apps/web/src/workspaces/projectRows.test.ts apps/web/src/workspaces/threadMenu.logic.test.ts
grep -n 'threadKeysOfProjects(sessions' apps/web/src/workspaces/WorkspaceDialog.tsx
```

<!-- list: Settings, usage and sound | A project is one row for all machines wherever you pick one -->

**Where a person picks a project, it is one row for all machines,** and the machine is asked for next:
"New thread in…", the palette's search, the project button of a new chat, and the project filters of
issues and pull requests. No path and no machine name in the first list; two repositories of one name
show their owner. In the second step the machine at hand is first and highlighted, one that is off is
gray, and the picked machine is kept, whatever load balancing says. Places that are about one machine,
such as a scheduled task's project or "Move to project", list that machine's projects. Expect passing
tests and four lines:

```bash
vp test run apps/web/src/workspaces/projectRows.test.ts
git grep -nE '(onePerProject|filterChoices)\(' -- apps/web/src/components
```

<!-- list: Settings, usage and sound | Issues and pull requests can be filtered by repository -->

**Issues and pull requests can be filtered by repository:** Filters → Repositories has All (the default),
My own, and single ones to tick, where the original of a fork carries the word "original". "My own" is a
rule, not a list: it leaves out what is read only because a project is a fork of it, so an original that
is also a project of its own stays. The server skips the left-out ones, so the first page is never empty
because of them; for an older server the page leaves them out itself. A chip above the list shows the
filter and takes it off, and saved views keep it. "No project" is one row in the Projects filter. Expect
passing tests and two lines:

```bash
vp test run apps/web/src/components/repositoryFilter/repositoryFilter.logic.test.ts apps/web/src/workspaces/projectRows.test.ts
vp test run apps/server/src/issue/IssueService.test.ts apps/server/src/pullRequest/PullRequestService.test.ts -t 'original of a fork'
git grep -n '<RepositoryFilterSubmenu' -- apps/web/src/components/issue apps/web/src/components/pullRequest
```

<!-- list: Workspaces | Sessions without a project belong to a workspace only if you tick it -->

**"No project" belongs to a workspace only when ticked.** The last row of the dialog's project list, off
by default: ticked, every session without a project belongs to it, on every machine and also later ones.
Not ticked, its band shows only while it holds a session or a draft, never as an empty 0; a session
started there without a project still joins. It is saved as a project entry, which older versions of the app keep. Expect
passing tests and one line:

```bash
vp test run apps/web/src/workspaces/members.test.ts -t 'without a project'
grep -n 'key: "no-project//all"' apps/web/src/workspaces/members.ts
```

<!-- list: Workspaces | Workspaces are the same on all your computers -->

**Workspaces are the same on all the owner's computers**, and the newest change of each name, color,
project or thread wins, so two edits at once both stay. Open tabs and window positions stay per computer.
Agents are not restricted by a workspace. Expect passing tests, nothing from the second line, and only
`ThreadSettlementService.ts` from the third, which reads the pins:

```bash
vp test run packages/shared/src/workspaces.test.ts
git grep -nE 'closedWorkspaces|workspaceWindow' -- packages/contracts/src packages/shared/src
git grep -lE 'orkspaceEntry|@t3tools/shared/workspaces' -- apps/server/src
```

<!-- list: Workspaces | "@" offers to add a project that is only on another machine -->

**`@` in a workspace offers to add a project that is only on another machine:** adding it copies no file and
lets no agent read the other machine, and the main window's `@` menu has no such rows.
The path goes only where the `@` text still stands, never into another draft, and no chat opens.
Expect passing tests:

```bash
vp test run apps/web/src/workspaces/mentionPlace.test.ts apps/web/src/workspaces/projectsElsewhere.logic.test.ts
```

<!-- list: Message box | "@" finds files, sessions, projects and models, on any machine -->

**The `@` menu has a row on top: All, Files, Sessions, Projects, Models, and at the right the machine** whose
files it searches, those not connected in gray. Left and Right go through that row, Up and Down through the list.
Projects of all connected machines are listed, the session's own machine first, others with the machine's name.
Clicking there and typing `@:file{machine}` are one thing. A file of
another machine is a chip with the machine's name. The agent gets a copy made when the message is sent, or only
the path of a folder or a file that is too large, which the chip says before. If that machine is off, the message
is not sent and stays. Expect passing tests and one line:

```bash
vp test run packages/shared/src/composerTrigger.test.ts -t 'parseMentionFilter'
vp test run packages/client-runtime/src/composerThreadItems.test.ts
grep -n 'readMachineFileCopies({' apps/web/src/components/chat/useComposerSend.ts
```

"does it makes sense to have the composer box also share the same background color as the background? ...
white is just way too bright" (owner, 2026-12-27). **The message box has the color of the page**, the theme's
`editor.background`, in the VS Code-like layout, and so has every box one writes in (the words of a quote, the
description of a picture). It is never the theme's `input.background`, and its row of buttons has the color of the
sidebar's title. A theme imported earlier gets both without a new import. Built-in themes keep their
look. Expect passing tests:

```bash
vp test run packages/shared/src/vscodeThemeImport.test.ts -t 'message box|imported earlier'
```

<!-- list: Message box | ✓ The message box has the page's color, with a gray row of formatting buttons on top -->

**The message box has a row of formatting buttons** on top in the VS Code-like layout, with the attach
button in it. In its bottom row, what describes the message (model, effort, mode, context usage) stands at
the left, in line with the text; what acts on it (microphone, stop, send, previous, next) at the right.
What does not fit in the row on top goes into one "…". Each click keeps the focus and selection in the text and is one undo step. Expect passing
tests:

```bash
vp test run apps/web/src/components/chat/composerFormatFit.test.ts apps/web/src/components/chat/composerBlockFormat.test.ts apps/web/src/components/chat/ComposerFormatBar.browser.test.tsx
```

<!-- list: Message box | Lists number themselves -->

**Numbered lists number themselves, in an undo step of their own:** taking an item out, or its number off, closes
the gap, a list that lost its first item starts where it did, and one undo gives only the old numbers back. A
number someone typed stays. A right-click on a list offers **Continue the list above**, **Start again at 1**
and **Start at another number…**, under the desktop app's own rows for text; in a browser only on the number, so
the browser keeps its menu for words. Lists in the message box have no margins: a gap is only where a line was
left empty, and the blank line Markdown needs after a list is written but not shown. Expect passing tests and
no line:

```bash
vp test run apps/web/src/components/ComposerPromptEditorTiptap.input.browser.test.tsx -t "renumbers a list|joins a typed item"
grep -nE '^\.composer-tiptap (ul|ol),$' apps/web/src/index.css
```

<!-- list: Message box | Small pictures stand in the order of their numbers -->

**The small pictures above the text stand in the order of their numbers,** the ones the text does not name last,
also those of a queued message being edited. They fill their rows and scroll inside two and a half
(`ComposerThumbnailRows`). A code block in the message box has the chat's button for line wrap, for that block
only and not remembered. Expect two uses and one line:

```bash
grep -n '<ComposerThumbnailRows>' apps/web/src/components/chat/ChatComposer.tsx
grep -n 'Disable line wrap' apps/web/src/components/chat/ComposerCodeBlockNodeView.tsx
```

<!-- list: Message box | Typing stays fast with many pictures -->

**A key press never draws the whole message box anew.** The React Compiler skips a component in which a function
reads one declared after it, and then every label and small picture is drawn on each key. Expect a passing test:

```bash
vp test run apps/web/src/reactCompilerCoverage.test.ts
```

<!-- list: Message box | A picture keeps the words it was put on, and can be replaced -->

**A picture keeps the words it was put on:** marked words become the label of a pasted, dropped or
attached picture (of the first, when there are several), before and after sending. A click on its number or
pencil opens a small window with the picture, Description, "Replace with" **Clipboard** and **File…**, Remove and Save, without explaining text. A
picture put over a marked label takes over the words, and one undo brings the old picture back. The words
may be 4,000 characters long (`PICTURE_WORDS_MAX_CHARS`, also in the pattern that reads a label), with a count
below the field from 80 percent on; a longer paste keeps what fits. They wrap in a field that grows and can
be dragged larger, and stand in full in the message box and the sent message; only a long file name is cut.
Apps from before read 512 characters and take a longer label for ordinary text. After Save, Enter
or Escape the caret stands behind the label, in sight, within the same key event, so the next keys are never
lost to the closing window. Opening the picture large, or a click
elsewhere, never loses what was typed; Escape leaves the old words. A file
name that is only an id reads "Picture 1". The agent reads the words and the picture's number, and gets the
pictures in that order. In the answer to a question too, where the agent reads the words and which attached
image they mean (`namePicturesInAnswer`). Expect passing tests:

```bash
vp test run apps/web/src/components/chat/ComposerPictureChip.browser.test.tsx apps/web/src/components/chat/composerContextUndo.test.ts
vp test run packages/shared/src/composerContextReferences.test.ts -t 'words and number'
```

<!-- list: Message box | The words of a label are edited in the text -->

**The words of a label are edited in the text.** That is a picture's label, and a quote's in the Native layout (in the
VS Code-like one it is plain violet, see "everything violet"). The label has the person's words in
full, wrapping with the text, a quote's first words before them in small gray, whole on mouse rest, and a pencil
at the end on mouse rest or while the caret is inside. A click or an arrow key goes into the words, a plain text
field (`LabelWords`); Enter or Escape leaves it, Backspace at its start does nothing. The pencil and a double click
open the box as before, the only place for a comment with formatting or pictures. One edit is one undo step.
Without words a label shows its name and the pencil. A label pasted into another one gives only its words.
Expect passing tests:

```bash
vp test run apps/web/src/components/chat/ComposerPictureChip.browser.test.tsx -t 'where they stand|pasted lines|copied label'
```

<!-- list: Message box | Tables can be written and pasted -->

**The message box has tables:** a button after the lists, and pasted tables of web pages, spreadsheets and Markdown.
Text with tabs alone is a table only when nothing in it looks like code (`LOOKS_LIKE_CODE`): in doubt it stays text,
also inside a cell. Tab goes through the cells and adds a row at the end, Enter breaks the line in a cell and does not
send, with several cells marked it goes into the first, and strips with + and a right-click change the size, "Remove"
rows apart from "Add" rows. Each is one undo step. The message holds a Markdown table with `<br>` and `\|`, and a sent
one breaks its lines there too. The shared reader of labels takes the `\|` back before it cleans and counts the words.
Expect passing tests:

```bash
vp test run apps/web/src/components/chat/ComposerTables.browser.test.tsx apps/web/src/components/ChatView.browser.test.tsx -t 'table'
vp test run apps/web/src/markdown/wordsHast.test.ts -t 'table cells of user messages'
vp test run apps/web/src/composer-rich-text-doc.test.ts -t 'table'
vp test run packages/shared/src/composerContextReferences.test.ts -t 'pipe in a table cell'
```

<!-- list: Message box | Send and stop are plain squares -->

**Send and stop are plain squares** of 28 px in the VS Code-like layout: send has the text color with the
box's color as its arrow, stop is quiet gray with a dark block and a thin border. While the agent works
both are there, stop at the left; with nothing to send, send is faded gray. Queue, steer, resume, loading
and answers look the same, and no button in the message box, on its cards or in its small windows is
filled with the accent color. Other layouts
keep upstream's round ones, in the same places. Expect a passing test:

```bash
vp test run apps/web/src/components/chat/ComposerPrimaryActions.browser.test.tsx -t 'VS Code-like layout'
```

<!-- list: Message box | The agent is not stopped by accident -->

**Nothing stops the agent by accident:** the button that sends has the right place in every layout, and Stop stands
left of it, never where a pointer just sent. A second click of a double click and a held Enter or Space do nothing.
Escape closes what is open first, a question card too, and then stops only on a second press within two seconds, with
a hint at Stop. Stop in the chat ends the agent's own turn (`keepHelpers` on `thread.stop`); its helpers go on, with
"Stop them too" in the line above the message box, and each helper has a **Stop** of its own. Without that field Stop
ends the helpers too, as the phone apps expect. Expect passing tests, then one line in each file:

```bash
vp test run apps/web/src/components/chat/ComposerPrimaryActions.browser.test.tsx apps/web/src/components/chat/useChatShortcuts.browser.test.tsx
vp test run apps/server/stories/DelegatedTasks.story.ts -t 'alone'
grep -n '<T>Stop subagent</T>' apps/web/src/components/chat/ThreadRelationshipsControl.tsx apps/web/src/components/chat/SideThreadPane.tsx
```

<!-- list: Message box | ✓ Stop and remove need a second click -->

**"Buttons that stop or delete need a second click and say so after the first"** (owner, 2026-12-29, from the list of
what must never break). In the VS Code-like layout (setting `stopNeedsSecondClick`, on at first) these are: Stop in
the message box and in the waiting bar, ✕ of a queued message, of a draft and of a stashed prompt, "Clear" of a goal,
"Remove" of a pasted key, "Remove project" of a failed clone, the trash of pending review comments, stopping one or
all devices, and "Power off device" and "Clear cookies" (their menus stay open). At rest they are red; the first click
turns them solid red and says at once that nothing happened yet, for four seconds, until Escape or a click elsewhere.
A double click does it, but never one that began on another button. "Force stop" and "Take the answer back" are one
click: nothing is lost there unasked. In a list the question belongs to one row. A later harmful button uses
`HarmButton`, `HarmMenuItem` or `useSecondClick` too. Expect passing tests and eleven files besides `SecondClick.tsx`:

```bash
vp test run apps/web/src/components/chat/ComposerPrimaryActions.browser.test.tsx apps/web/src/components/chat/SecondClick.browser.test.tsx -t 'click'
grep -rlE 'useSecondClick\(|<Harm(InlineButton|Button|MenuItem)' apps/web/src/components
```

<!-- list: Questions from agents | The phone shows what a question is about -->

**The phone shows what a question card is about:** upstream's phone apps know no card `context`, so the
server puts it above the question for them alone (`questionContextText.ts`, called in `ws.ts` for the
"mobile" surface and in `http.ts` by user agent). If upstream's apps learn to show a context, remove it.
Expect a passing test:

```bash
vp test run apps/server/src/orchestration-v2/questionContextText.test.ts
```

<!-- list: Questions from agents | An answer can wait in the queue -->

**An answer that can wait goes the way messages go:** with "queue" set, an answer to a card the agent
does not wait for stands in the queue as "Question: answer" until the turn ends (`afterTurn` on
`runtime-request.respond`). There it can be sent now, opened or taken back, not edited; taken back, its
question is open again with picks, words, pictures and files, or the user is asked first. Without that field it steers, as the phone apps expect. A question the agent
waits for is answered at once. Expect passing tests:

```bash
vp test run apps/server/stories/QueueAndHolds.story.ts -t 'answer'
vp test run apps/web/src/components/chat/QueuedRunsControl.browser.test.tsx -t 'waiting answer'
```

<!-- list: Chat | Links and files open in the browser you choose -->

**Links and files open in any installed browser:** the menu of a web link and of an HTML, PDF, picture or
video file has "Open in browser" with the integrated browser, the default one and every browser installed
on the computer the owner sits at, also for a file on another machine; plain rows where only the default one
is known. Upstream has "Open in system browser" for links only. The desktop app takes a browser's id, never a
command, and agents have no tool for it. Expect the menu in every place, no line from the second command,
and passing tests:

```bash
git grep -lE 'browserMenuItems\(|useFileBrowserMenu\(' -- apps/web/src
git grep -nE '(list|openIn)InstalledBrowser' -- apps/server/src
vp test run apps/desktop/src/shell/InstalledBrowsers.test.ts apps/web/src/components/chat/externalLinkContextMenu.test.ts
```

<!-- list: Questions from agents | Agents keep update pages for you, one per topic -->

**Agents keep update pages for the owner,** one per topic, under the session. Agents write only the sections
that change, and never see the owner's order or what they opened. Only the owner settles, orders, marks and
deletes; a change to a settled page opens it again as "changed". Side chats write to their parent's pages,
delegated children write none. Off (`figuresAndUpdatesEnabled`), the tools are gone and the pages stay. Phone
apps have no pages. Expect passing tests:

```bash
vp test run apps/server/src/sessionUpdates/SessionUpdateService.test.ts
vp test run apps/server/src/mcp/toolkits/core.test.ts -t 'update page'
vp test run apps/server/src/auth/RpcAuthorization.test.ts -t 'update pages'
```

<!-- list: Session list | A session lists its update pages -->

**Update pages are read as tabs.** In the VS Code-like layout "Updates" is the first group under a session,
with a square neutral "new" or "changed" on a page until it is opened, and nothing opens by itself. A page
opens beside its chat or as a tab of its own kind, never as an HTML render: contents, marked sections,
earlier versions, and Settle. Its links open it from answers, messages and pages; upstream's layout has no
group, but a link opens the page in the side panel. Expect passing tests:

```bash
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t 'update page')
```

<!-- list: Session list | The project's dot stands left of its "+" and never moves -->

**2026-12-29: a project's dot stands left of its "+" and never moves,** level with the dots of its sessions, and no
more on the icon. Pointed at, the row makes room for **Collapse sessions** left of the dot.
Expect one line:

```bash
grep -n 'SidebarDot dot={rowDot}' apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx
```

<!-- list: Tabs and windows | A session's title bar has the same gray as the row above the message box -->

**2026-12-29: a session's title bar has the gray of the row of buttons above the message box**
(`tool-row-ground`), so it is apart from the chat; its text and buttons take the ink made for that
ground. Expect one line:

```bash
grep -n 'vscodeLayout ? "tool-row-ground' apps/web/src/components/ChatView.tsx
```

<!-- list: Queue, drafts and waiting | What only you can do is a yellow bar, "Your turn" -->

**2026-12-29: what only the owner can do is a yellow bar on the message box,** "Your turn" with one sentence, on
top of the other bars. A click opens the full text and since when it waits; **Show** opens the command that waits
with its output, and Stop stands at the other end. The agent writes the sentence (`userAction` of
`t3_background_wait`, optional everywhere); without it the bar has the name of the work, as with an older server.
Upstream's layout keeps its line, and the phone apps their own. Expect two passing tests:

```bash
vp test run apps/web/src/components/chat/BackgroundWorkDetails.browser.test.tsx -t 'only the user can do'
vp test run apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts -t 'the agent marks awaited'
```

<!-- list: Chat | Turns in a row that only ran into a usage limit fold into one line with their number and the time to go on -->

**"when things like this happen, they all should be collapsed into one foldable block or something...."** (2027-01-01, with a
picture of eight refused turns). Two or more turns in a row that a usage limit refused before they did any work are one
closed line, whatever woke them. A message a person typed and a turn that did work end it. It is the box of "Agents at
work" (`agentTurnFolds.ts`). Expect passing tests:

```bash
vp test run apps/web/src/components/chat/agentTurnFolds.test.ts
```

<!-- list: Queue, drafts and waiting | An agent woken by its own background work while a usage limit holds goes on once the limit ends -->

**"make sure all the fixes are not fucking duct tape solution"** (2027-01-01, on helpers that stood still after a usage
limit). A notice is owed to the agent until a turn with it really ran. `creationSource` of its message says by whom:
"provider" while the agent's CLI runs the turn itself, "server" from the moment a limit refused that turn (`owedAsPrompt`).
No timer and no second path: never let an empty turn after a refusal count as completed. Expect passing tests:

```bash
vp test run apps/server/stories/QueueAndHolds.story.ts -t 'woken into a limit|behind a limit wakes'
vp test run apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts -t 'limit refused before its run started'
```

<!-- list: Chat | What only agents wrote to each other is one gray box -->

**2026-12-29: turns only agents started are one gray box in the chat,** "Agents at work" with the number of
messages, the last sentence and the time. It opens and closes in place. The owner's messages and their answers,
questions, errors, what waits for the owner, a running turn and the last answer of every such stretch stay in
view. "why messages liek this sent by agent still showed up … and not getting tucked in" (2026-12-30): what the
app joins from helpers' results and agents' messages, and sends as "Sent by mt3", counts as agents' talk too, and
folds to one line where it stands alone. A turn started by a finished command or a watched pull request is not in
it. The grouping works on the finished rows (`agentTurnFolds.ts`), so upstream's own folds stay as they are. Only
in the VS Code-like layout.
Expect both to pass:

```bash
vp test run apps/web/src/components/chat/agentTurnFolds.test.ts
vp test run apps/web/src/components/chat/MessagesTimeline.browser.test.tsx -t 'boxes turns only agents'
```

<!-- list: Chat | Every message of the agent has its time -->

**2026-12-29: every message of the assistant has its time,** also the ones in the middle of a turn. In the open
work of a turn it stands in the column at the right (2026-12-30, the next entry). Elsewhere, such as a text an
agent sent on purpose, it stands under the message, in the space the row has anyway, without the row of buttons.
Only in the VS Code-like layout. Expect three lines:

```bash
grep -n 'MidTurnMessageTime' apps/web/src/components/chat/TimelineAssistantRows.tsx
```

<!-- list: Chat | While an agent works, its work is folded to the newest message and step, or to one line; times stand in one column at the right -->

**"the part eventually that will get folded into worked should also be folded by default when it is still working;
howeve,r i should still be abl eto expand it when needed... and time stamp inside working/worked area should look
better" (2026-12-30).** "Working for" folds as "Worked for" does, by the same rules (`turnFoldKeepsEntry`), so
questions, approvals, errors and what was made for the owner stay in view. What stays of the rest: "let this be
configurable in settings; default to B", the newest message and below it what still runs: the newest running step, with
the number of others. A step that is done shows only when nothing runs. **While an agent works** in
Settings > Look > Chat also has one line, and everything as upstream shows it. A part the owner opened stays open
when the turn ends, because both folds have the same key. Times: "A: column at the right", on the first line of
each text; the date stands in the heading only. The last answer keeps its row of buttons. A turn the owner stopped
shows all of its work until the next one starts, as upstream does. Only in the VS Code-like layout. Expect all to pass:

```bash
vp test run apps/web/src/components/chat/MessagesTimeline.logic.test.ts -t 'fold of a running turn'
(cd apps/web && vp test run --project browser src/components/chat/MessagesTimeline.browser.test.tsx -t 'folds a running turn|puts all times')
```

<!-- list: Questions from agents | "_" at the right folds the card -->

**2026-12-29: the open question card folds with a "\_"** as its large window does, left of the button that opens it
large, with the question icon at the left and a gap before **Dismiss**. The folded card keeps its arrow. Expect one line:

```bash
grep -n '<FoldQuestionButton minus' apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx
```

<!-- list: Chat | Beside a snapshot of an app, a message's other pictures are small too -->

**2026-12-29: a sent message with an app or page snapshot shows its other pictures small,** as any message does. Only
the snapshot keeps upstream's look, below them. Expect a passing test:

```bash
vp test run apps/web/src/components/chat/sentPictures.logic.test.ts -t 'snapshot'
```

<!-- list: Message box | The picture window replaces a picture from the clipboard with one click -->

**2026-12-29: the picture window replaces a picture from the clipboard at once** and keeps the words. Without a
picture in the clipboard it says so below the buttons. **Remove** stands apart from both. Expect one line:

```bash
grep -n 'void replaceFromClipboard' apps/web/src/components/chat/ComposerPictureChip.tsx
```

<!-- list: Tabs and windows | A session that waits stays in the row of tabs as a small icon, when its tab is closed or the session list is hidden -->

**"if the tab isn't opened and the side panel isn't visible, the yellow mini tab thing right to the side pannel toggle
button shoudl be shown"** (2026-12-30). A session that waits for the owner is always in sight, in the list or as a
small tab at the front of the row, longest wait first:

- Closing its tab only shrinks it to its icon (2026-12-29): with ×, a middle click, the shortcut and the ways to
  close several. This tab is saved with the others.
- While the session list is closed, each session of its "Needs attention" that has no tab in any window shows the
  same icon, in the group beside the list's button. It is worked out from what waits and never saved. It goes when the
  list is opened; a list that only lies over the page changes nothing.

A click opens it as a normal tab. It goes by itself once nothing waits there, and **Close** in its menu puts it away
until the session waits anew. Expect passing tests:

```bash
vp test run apps/web/src/chatPaneLayout.logic.test.ts apps/web/src/tabFront.logic.test.ts -t 'small tab|without a tab|no window has open'
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'waits without a tab'
```

<!-- list: Session list | Workspaces and Projects stand at the bottom and grow upwards -->

**"glued to the bottom and get expanded from bottom up in contrary to the threads stuff that get glued from the
top to down"** (2026-12-29). Waiting sessions, drafts and pins grow down from the top; Workspaces and Projects
always stand at the bottom, with the free room between the two. The line that can be dragged is above
Workspaces. Expect a passing test:

```bash
vp test run apps/web/src/components/ChatView.browser.test.tsx -t 'one thread in the main window and in a workspace'
```

<!-- list: Session list | Projects can be folded, so that the sessions have the room -->

**2026-12-29: Projects can be folded** by the arrow of its heading, which shows how many there are. The
order stays Workspaces, then Projects. Folded, the sessions have the room of the projects, and the heading
shows the dot of the most urgent session inside. It stays folded until the owner unfolds it. Kept per
device. Expect a passing test:

```bash
(cd apps/web && vp test run --project browser src/components/Sidebar.browser.test.tsx -t 'VS Code project folder')
```

<!-- list: Session list | Snoozed, Settled and Archive stand inside each project; a setting puts them back at the bottom -->

**2026-12-29: Snoozed, Settled and Archive stand inside each project** (chosen from a picture, "a line each"):
at the end of an open project, each with an arrow, an icon, its name and its count, and only when not empty.
Opened, a line lists that project's sessions with the menus and "Show more". The three lines at the bottom
are gone; what no listed project holds, such as the sessions of a hidden project, stays reachable there. A
project whose sessions are all put away keeps its place in the list. **Settings > Look > Session list**
switches back to "At the bottom". Speed: a closed line mounts no rows, and the archive is only counted until
one is opened (`countsOnly`). Expect the start value and passing tests:

```bash
grep -A2 'sessionShelvesPlace:' packages/contracts/src/settings.ts
vp test run apps/web/src/components/sidebar/projectShelves.logic.test.ts
(cd apps/web && vp test run --project browser src/components/Sidebar.browser.test.tsx -t 'VS Code project folder')
```

<!-- list: Settings, usage and sound | A saved key can be copied to your other machines, after a red warning -->

**2026-12-29: "Add server-to-server copy", "i would allow all and have a very obvious dangerous warning"**
(asked in December, picked again on this day): a saved key of an account goes to the other machines with **Copy to
machines**, under the key in the account's screen and under each secret in its Variables. The red warning asks
first, and a key the other machine already has is replaced only after a second question. The button shows only
while a connected machine that is linked with full access has the same agent account; one that runs there without
saved settings gets them first. A text model's key has the button too, for machines with the same text model at
the same address. The key goes from server to server, never through the app. Expect a passing test:

```bash
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t "saved key to another machine")
```

<!-- list: Session list | Servers and the to-do list stand under every session, on every connected machine -->

**2026-12-29: "Servers" and "To-do" stand under every session**, on every connected machine, whichever chat is
open, as "Scheduled tasks" already did (asked in December, picked again on this day). Speed: one server list per
connected machine that has a session in the list, never one per session, and a machine answers only when its list
changes. The row of a session says how many steps are done (`todoProgress`, left out without a list); the texts of
the steps are read only when "To-do" is opened. An older server still shows its list after the session was open
once. Expect passing tests:

```bash
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t 'on another machine that was never opened')
(cd apps/server && vp test run src/orchestration-v2/ProjectionStore.test.ts -t 'latest to-do list')
```

<!-- list: Settings, usage and sound | A changed account setting never stops running work; only chats that are still working wait with it -->

**2026-12-29: "i guess a lot of settings don't need to stop the whole session; and perhaps quite a few can get away
with reload skills or plugins..."** A changed account setting never cuts a running turn or its background work. Name,
color, usage access and "Compact idle threads" apply at once; every other setting waits until the running work has
ended, then the chat goes on in a new process. Chats without running work use the new process from their next
message on, also when another chat still works in the old one. Removing or switching off an account, signing out, and a secret that
changed in its vault still stop at once, and the chat then says "A setting of this account was changed". Upstream lets
only the model list wait. Expect passing tests:

```bash
(cd apps/server && vp test run src/provider/ProviderInstanceRegistry.test.ts -t 'running work')
(cd apps/server && vp test run src/orchestration-v2/ProviderSessionManager.test.ts -t 'changed|closes the running session')
(cd apps/server && vp test run stories/ProviderSessions.story.ts -t 'changed account setting')
```

<!-- list: Chat | Update pages and rendered Markdown files can stand in several columns, like the chat -->

**"we already have two-column view for chats, why not extend that to the result page or update page?"**
(2026-12-29; approved as a picture). Update pages and rendered Markdown tabs, attached files too, have the
chat's columns button at the top right, before Copy. It changes only that page. Without a choice of its own an update page follows its
session's chat and a file the setting for all chats; "Reset" in the button's box goes back. Figures, tables,
code and formulas stand whole in one column, and a heading never stands alone at a column's foot. A narrow tab
has one column, and so has a page that fits on the screen without scrolling (`PAGE_SHARES`); a chat waits until
more of the next column is filled. Not for the source view, other files or web pages an
agent made. Expect three files and passing tests:

```bash
grep -rlE '= usePageColumns\(' apps/web/src/components/updatePage apps/web/src/components/files
vp test run apps/web/src/components/pageColumns/pageColumns.logic.test.ts
(cd apps/web && vp test run --project browser src/components/pageColumns/pageColumnsController.browser.test.ts)
```

<!-- list: Chat | Selecting text goes on from one column of a chat into the next -->

**"one thing i just realized, when i am in two-column mode, i highlight text from left column and continue selcting
those on the right."** (2026-12-30). A drag from one column of a chat into another selects what stands between, in
reading order and in both directions, and copy, quote and the right-click menu take all of it. Before, it selected
the opposite: all that the pointer did not pass. Expect a passing test:

```bash
(cd apps/web && vp test run --project browser src/components/chat/MessagesTimeline.browser.test.tsx -t 'goes on with a selection')
```

<!-- list: Tabs and windows | An update page stands in the last column of its chat, or in a tab or window of its own -->

**2026-12-29: "have some way of sharing one of its column to switch between update pages associated with that
session"** (approved as pictures). In the VS Code-like layout a page opens at the right of its session's chat,
in a column with a tab bar "just like session tab bar". The column takes the chat's last one; a chat with one
column gets a second, and a narrow chat shows one of the two (the entry "Chat tab" below). The message box stays
under the chat, so a question goes to the right session. "Updates" in the chat's title bar opens a small list
that starts with the open pages, without a title. "Settled" and "Archive" are bars at its bottom like "Needs
attention", but in the lighter gray of a project, and closed at first. **Archive** is new, for settled pages: only in
that list, and "Open again" or an agent's change takes a page back; agents have no tool for it, as for settling.
A page is in one place per window space. It leaves the column by the arrow, its menu or dragging, and comes back
with "Open with session" or by dragging its tab onto the right half of its chat. Expect passing tests:

```bash
vp test run apps/web/src/pageColumn.logic.test.ts
vp test run apps/web/src/chatPaneLayout.logic.test.ts -t "a chat's pages"
vp test run apps/server/src/sessionUpdates/SessionUpdateService.test.ts -t 'archive'
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t 'last column of its chat')
```

<!-- list: Tabs and windows | A side chat opens beside its chat, next to the open update pages, and can be a tab of its own -->

**"can a thread's side chat also receive the same kind of treatment that opens to the tab within the session by
default and can get popped out as on ordinary tab when needed? that is, if i launch a side chat and if there is
already an update page opened, the side chat opens next to the update page." (2026-12-30)** In the VS Code-like
layout a side chat is a tab in the last column of its chat, whichever way it is started or opened. It is a whole
chat there, with its own message box; keys and menus act on the chat that has the keyboard. The ways out and back
are those of a page: the arrow, "Open in new tab" and "Back to its chat" in its menu, and dragging. One that has a
tab of its own is shown there and not moved. Closing the tab does not end the side chat. One that waits for the user
shrinks to its icon in the row of its chat, as every waiting tab does, also when its chat closes; a click opens it
beside its chat again. Work beside a previewed chat, sent or only written, keeps that chat's tab. Settling closes
the side chat's tab if the setting closes tabs, and one that becomes a session gets a tab of its own. Subagents open as
before. **"these in
the side chat opened within a session doens't need to show twice... instead you could have a tag in front of the
section title noting it is a side chat", "but should still show it if later it get popped out as its own tab" (2026-12-30):** beside
its chat, its title row has the tag "Side chat" and its title, without the project; changes and machine stand in its "…"
menu, the changes in the row if it works in another folder. As a tab of its own it has them all. Expect passing tests and one line:

```bash
vp test run apps/web/src/pageColumn.logic.test.ts -t 'side chat'
vp test run apps/web/src/chatPaneLayout.logic.test.ts -t 'side chat beside its chat'
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t 'side chat as a tab next to|takes a side chat out|previewed chat for the work|side chat that waits|key to the chat with the focus')
grep -n 'isBesideChat={besideChat !== null}$' apps/web/src/components/ChatView.tsx | head -1
```

<!-- list: Tabs and windows | What belongs to a session opens at its right, and a narrow chat has a Chat tab to get back to it -->

**"if previously i am in a view [chat with its update page beside it] and i drag another tab to the side, there isn't a
way fo rme to see the original thread's chat ... is now only having one tab with the update shown but not the original
thread ... it woudl be nice if the orignal thread becomes one of the tab parallel to the update page ... in addition, i
want things of the same project open to the session's right pside by default and allow it to get popped out into the
primary tab (the upper oen) when th euser needed." (2027-01-01).** Two cards, the same day. "When a page covers its chat,
how do you want to get back to the chat?": "A: a Chat tab (Recommended)". "What should open at the right of the session by
default?": "Everything but other sessions (Recommended)": files, changes, pictures, PDFs, browser pages, side chats and
update pages; other sessions stay main tabs and terminals stay at the bottom; the arrow at the top right of the column,
or dragging, moves a tab up into the main row.

- The tab "Chat" stands first, only while the column covers the chat, and has no close button. The strip stays above the
  chat. With room again both stand side by side. "Updates" in the title bar always opens its list.
- A tool opens beside its chat when that chat is in front where it was asked for. Otherwise, and from a tool that has a tab
  in a group, it opens in the group. What is open in either place is shown there, never opened twice.
- What an agent opens stands beside the chat without covering what the user is in.
- **Settings > Look > Chat > Files, changes, pages and side chats open** says "Beside the chat" or "As tabs of their own",
  for all of it. Tabs that were open before this stay where they are.

Expect passing tests:

```bash
vp test run apps/web/src/pageColumn.logic.test.ts apps/web/src/chatPaneLayout.logic.test.ts -t 'tools so that each older|one place at all|beside a draft'
vp test run apps/web/src/toolTabBridge.test.ts -t 'tools beside their chat'
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t 'opens what belongs to a session|gives a chat its column back|has a Chat tab only')
```

<!-- list: Tabs and windows | Of a chat and the side chat beside it, the half you are not using is darker; a setting says how much -->

**"i think if it is a side chat opened on the side, when i am looking at the side, the left should have a little bit of
grey-ish mask to kind of suggest that the right is not just a continuous of the left hand side", "if it is showing an
update tab on the righ tpanel, then it doen't grey thing sout", "this hsould be a configuratio in settings", "almost
like a balck or gray overlay on top of it that kind of grey out th eentire left or right side, not an adjustment ot the
backgournd color" and no blur, "as one might still want to reference thing on the other half" (2026-12-30).** A
see-through black layer lies over the whole half that is not in use, text and buttons too, and lets every click
through. The half in use is the chat the keys act on. Nothing is dark beside an update page, in a narrow chat, or once
the side chat has a tab of its own. Strengths: 20, 32 and 45 %; a dark theme stops at 38 %, so that normal text keeps a contrast of
4.5. Starts with Medium. `unusedHalf` says which half, `UnusedHalfLayer.tsx` how dark. Expect passing tests and three lines:

```bash
vp test run apps/web/src/pageColumn.logic.test.ts -t 'side chat next to a page'
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t 'darkens')
grep -n '<UnusedHalfLayer' apps/web/src/components/ChatView.tsx apps/web/src/components/updatePage/ChatPages.tsx
```

<!-- list: Tabs and windows | The Updates list of a chat shows the sections of each page, and opens a page at the one you click -->

**"you can have each entry showing the list of sections in each update" (2026-12-30).** In the "Updates" list at the
top of an open chat, an arrow at the left of a page shows its sections, numbered. A click on one opens the page there.
"have the "new" "updated" tag in btween the expand button and the title" (2026-12-30): the tag stands before the
title, on sections too, except on a page that is new as a whole. The rows carry the headings, never the text.
"the line should extend to the left" (2026-12-30): the line below the last section begins at the edge of the list.
Expect a passing test:

```bash
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t 'lists the sections of a page')
```

<!-- list: Session list | A session group has a session's two lines with a stack icon on a project's gray, stands in a section "Groups" below "Pinned", and is pinned as one -->

**"i think they should more or less look like a session in terms of their look in a list; but i guess in addition
to pinned, there should be a session group section below pinned; when a session group is pinned, a group becomes a
joint entry when it come to something being pinned or unpinned together until they were ungrouped"** (2026-12-29;
approved as pictures, icon "A: stack"). Only in the VS Code-like layout; the classic one and the phone stay as they
are. The row has a session's two lines: arrow, stack (or the group's own icon), bold name; below, its
project's icon, or with several one folder icon and their number ("figure some wasy of shoing one icon instead of
having all project's icon sitting there", "hover to list out projects", 2027-01-01; the hint of the row lists them),
"3 sessions", and at the right the most urgent dot and the last activity. No "…" button: right-click or hold.
A grouped session is listed "only in the group because it may be grouping conversations from more than one
project": not in its project, not single in Pinned, not in a project's count. A waiting one still goes up to Needs
attention, and its group keeps place and count. Every pin and unpin of one of them, by menu, key, title bar or
command palette, acts on all, with one question before an unpin. **"why does the order of session group starts to
jump all over the places?" (2027-01-01):** a pinned group stays in Pinned and at its place until a person unpins,
moves or dissolves it, whatever happens to its sessions: deleted, archived, settled, snoozed, moved to another
machine, taken out, or new ones. Pinning a group puts it at the top; Groups goes by activity. The pin is one
entry of each window, the main one or a workspace's, kept with the synced settings and outside the sessions, so that
no machine that is off, lost write or restored session moves a group. A new group takes the place of the pinned
session it is made of; a session that joins later follows the group, and one taken out keeps its own pin. Every
unpin of a group offers one way back. Groups pinned before got their entry once for each machine, at the place they
had ("i'm not used to a session magically disappear in my session list"). Phones and the Native layout go by the
sessions' pins: pinning or unpinning a group there does not change it here. **"a session group perhaps should
also have a slightly darker rotated L type of background color" (2026-12-30):** its row and the strip beside its
sessions are one ground, the gray of a project (`SidebarGroupGround`). Upstream lists groups inside each section and
pins each session alone. Expect passing tests and two lines:

```bash
vp test run apps/web/src/groupPins.test.ts apps/web/src/components/sidebar/sessionEntries.logic.test.ts
(cd apps/web && vp test run --project browser src/components/Sidebar.browser.test.tsx -t 'session groups in the VS Code-like layout')
vp test run packages/shared/src/groupPins.test.ts
grep -n '<LayersIcon aria-hidden className="mt-px' apps/web/src/components/sidebar/SidebarGroupRow.tsx
grep -n '<SidebarGroupGround color' apps/web/src/components/sidebar/SidebarThreadGroup.tsx
```

<!-- list: Session list | A folded section shows its status dot between the arrow and its name -->

**"move the green dot to between ">" and the section name" (2026-12-30).**
Holds for Projects, Workspaces and each section at the top, only while folded. The dot in the row of
one project stays where it is. Built into `SectionBar`, `SidebarProjectsHeading` and
`WorkspaceSection`: arrow, dot, name, number.

<!-- list: Session list | Pinned, Groups and Projects each have one button that closes everything, or opens everything when all is closed -->

**"one button, tht when one is expanded, it switches to collapse all, and shows expand all if all are collapsed"
(2026-12-30), "same for projects".** It stands at the end of the bars of Pinned and Groups (`SectionFoldButton`) and of
the Projects heading, there right of its other buttons ("collpase/expand button should be the right most button.",
2027-01-01), and is always there, also while the section is folded: a folded one counts as closed. Each goes by what is open in its own section; in Projects that is a project. In Pinned and Groups it acts on that section, in
Projects on the whole list. "Expand all" opens the folded section, its projects and groups, and every session with
something below it. Helpers' own rows and the lines of what was put away stay closed. "Collapse all" in Projects closes
all listed projects, every session's items, waiting and pinned ones too, the session groups and the put-away lines
inside the projects, in one write; Workspaces and the rows at the bottom stay. The button stays under the mouse. The
command palette has both for the whole list, without a shortcut. Expect a passing test and two lines:

```bash
(cd apps/web && vp test run --project browser src/components/Sidebar.browser.test.tsx -t 'has one button per section')
grep -rn 'requestCollapseSessionList()' apps/web/src/components
```

<!-- list: Session list | Drag a session into a group, or out of it -->

**"i fi jsu twant to drag a session in and out of a group, that shoul dalso be doeable" (2026-12-30).** Dropped on a
group's row or on one of its sessions, it joins that group. Dropped in the list outside its own group, it leaves it,
and the label at the pointer says so before. No order inside a group in Groups: "ordering in groups don't make sense
because they are not pinned". A pinned group keeps its order by drag, and another project's row still moves the
session to that project. Expect a passing test:

```bash
(cd apps/web && vp test run --project browser src/components/ChatView.browser.test.tsx -t 'drags a session into a group')
```

<!-- list: Chat | Messages show the date and the time, never "yesterday", and a setting chooses how a date is written -->

**"i wouldn't use yesterday; i woudl just use show the date and time directly and how date should be formatted is left
to couple common format that could be selected in the settings, jus tlike 12-hour 24-hour hting." (2026-12-30).** A
message of today shows only its time, any other one its date with the year and its time. "Date format" stands after
"Time format" and rules the hint on mouse rest and the other dates in `timestampFormat.ts` too. Both choices travel
together as one `DateTimeFormat`, so a new caller cannot forget the date. The narrow "Updates" list keeps the weekday
for six days and leaves this year out. Expect a passing test:

```bash
vp test run apps/web/src/timestampFormat.test.ts -t 'the chosen date format'
```

When the owner decides something new like this, add it here in the same commit.

<!-- list: Machines and updates | A helper on another machine can shorten its own history and still brings its last answer -->

**"if mt3 needs a change so that helpers can shorten themselves, tell mt3"** (2026-12-30). A task on another machine
ends as one on this machine does: after what the helper queued to itself, with the last answer. Its first run also
waits for any other message sent before the work ended. The machine the helper runs on decides
(`isLinkedTask` and `isOwnSend` in `ThreadManagementService.ts`). Upstream ends the task with the first turn.
Expect passing tests:

```bash
vp test run apps/server/src/orchestration-v2/ThreadManagementService.test.ts -t 'settles a named run'
vp test run apps/server/src/peer/RemoteDelegation.test.ts -t 'queued'
```

<!-- list: Notes of agents | Settings has a group "Beads": notes that the agents of a project, a session group or a workspace share, kept on one machine, in a private Git repository or on a server -->

**"there should have a consistent way of setting that up in mt3 and handle how each project name or database along with
thei rkeys; it hsould also handle thing slik ebeads update that kind of things." (2027-01-01).** One form for all three
places, with the name of the database, the beginning of a note's name and the key. Nothing in it is made for the owner's
own setup. "can beads on its own already be its own thing after machines before voice and captures?": a group of its own
with five pages. What mt3 may do and the traps of `bd` stand in `docs/internals/19_beads.md`. Expect `BEADS_GROUP` right
after the group of machines, and passing tests:

```bash
grep -n -B1 'BEADS_GROUP,' apps/web/src/settingsWindow/registry.ts
vp test run apps/server/src/beads/Beads.test.ts -t 'without a trace in Git'
```

<!-- list: Notes of agents | A session uses the notes of its group, else of its workspace, else of its project; when a group or workspace goes away, mt3 asks what becomes of its notes -->

**"Group, then workspace, then project" and "Ask each time" (2027-01-01).** One function decides it for the server and
the apps (`bookOfSession`). When a group or workspace with notes goes away, a dialog asks each time, with "Give to the
projects" chosen; a setting can answer for good. Expect a passing test:

```bash
vp test run packages/shared/src/beadsBooks.test.ts
```

<!-- list: Notes of agents | Notes never go to a public Git repository -->

**"No, notes stay private" (2027-01-01).** mt3 asks the host whether the repository is private, before it connects one
and again before it sends. What it cannot ask counts as not private. Expect a passing test:

```bash
vp test run apps/server/src/beads/BeadsGit.test.ts -t 'not private'
```

<!-- list: Notes of agents | mt3 can install and run the server for notes, or use one that runs already; each project has a key of its own -->

**"Both" (2027-01-01).** The server is Dolt in one fixed version, checked by its sum, on a machine the user picks. It is
never reachable from the internet. Agents get the key of their own notes, never the main key. Expect passing tests (they
need `bd` and `dolt` on the PATH, else they are skipped):

```bash
vp test run apps/server/src/beads/BeadsServers.test.ts
```

<!-- list: Notes of agents | Notes move between one machine, a Git repository and a server with their whole history, while agents go on writing -->

**"there are different modes of storing notes with beads; a shard database over the internet, a database being pushed
and pulled with github, or just a complete local set up" (2027-01-01).** Changing the place must lose no note. A move
compares both sides before it switches, and a broken-off one goes back or goes on at the next start. The old notes stay
in `.beads-old` until the user deletes them. Expect passing tests (without `bd` and `dolt` on the PATH they are
skipped):

```bash
vp test run apps/server/src/beads/BeadsMove.test.ts apps/server/src/beads/BeadsPlaces.test.ts
```

<!-- list: Notes of agents | Each session is told which notes are its own, how to read and write them, and when that changes -->

**"so that the system prompt provides the necessary information tfor connecting to beads" (2027-01-01).** The text is the
same for all providers and holds no key. A project with "No notes" has its agents told to keep none. Expect passing tests:

```bash
vp test run apps/server/src/beads/BeadsTold.test.ts
```

<!-- list: Notes of agents | A session of a group or workspace reads its project's notes too, and writes there only what you decided for the whole project -->

**"Yes, only those" (2027-01-02),** to "May a session in a group or workspace write your decisions about the whole project
into the project's notes?". Everything else stays in the notes of the group or workspace. Expect passing tests:

```bash
vp test run apps/server/src/beads/BeadsTold.test.ts apps/server/src/beads/BeadsOccasions.test.ts
```

<!-- list: Notes of agents | A page "Status" fills itself: a tree of who started whom, what each works on, and who needs you, as a list or as a drawing -->

**"how would we better enforce that our update board actually get updated from real agent works", "more like tree of
threads where there is a top level node in charge of somoe high level thing", and "Both, with a switch" (2027-01-01).**
No agent writes it: mt3 reads the sessions and their notes. The list opens first. It is offered for a session that
started others and for a session group. Whether work goes on comes from the session, never from the note alone. The
pages agents write by hand stay. Expect passing tests:

```bash
(cd apps/web && vp test run --project unit src/components/statusPage)
vp test run apps/server/src/beads/BeadsWork.test.ts
```
