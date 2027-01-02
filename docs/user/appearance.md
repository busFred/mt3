# Appearance and themes

Customize T3 Code's theme, light/dark appearance, math rendering, motion, and custom CSS. On web and desktop, changes apply on all your machines. On mobile, they are saved on the device.

## Switch themes and appearance

- **Web and desktop**: Open **Settings → Look → Theme** to choose light, dark, or system mode, and **Browse themes** there to choose a theme. Select the light or dark preview on a theme card to pair different themes with each mode.
  - Open theme picker from anywhere: `Cmd+Option+A` (macOS) or `Ctrl+Alt+A` (Windows/Linux), or **Change theme** in the command palette.
  - Cycle System / Light / Dark: `Cmd+Option+Shift+A` (macOS) or `Ctrl+Alt+Shift+A` (Windows/Linux), or **Change appearance** in the command palette.
- **Mobile**: Open **Settings → Appearance**. Mobile uses its own themes and text/code/terminal preferences and does not follow environment themes.
  - On Android 12+, **Material You** pulls colors from your wallpaper (configurable separately for light and dark), and **Material You Layout** controls Material You shapes and spacing independently of the theme.

The VS Code-like layout uses Segoe UI at size 15, as VS Code does; where Segoe UI is not installed, T3 Code brings a free font that looks like it. A font or size you pick in **Settings → Look → Text** stays in both layouts, and the reset button beside it goes back to the layout's own.

**Settings → Look → Text** has a size and a font for the interface, for the chat (messages, questions and the message box) and for code. Turn on **Separate fonts for each part** to set the message box, code in messages, files and diffs, and the terminal one by one. A part you never set follows the one it belongs to: the message box follows the chat, files and diffs follow code.

**Time format** and **Date format** in **Settings → Look → Text** choose how T3 Code writes times and dates. A message of today shows only its time, any other message its date and time. System follows your computer. For the date you can also pick one of these: 2026-12-30, 12/30/2026, 30/12/2026, 30.12.2026, Dec 30, 2026 or 30 Dec 2026.

To replace the desktop interface with your own build or try live edits, see [Custom frontends on desktop](./custom-frontends.md).

## Layout

On web and desktop, choose **Settings → Advanced → Experiments → Layout → VS Code-like** to switch to a sessions list with nested chats. Each group can hold tabs from any session. There is no right panel: what belongs to a chat [opens at its right](#beside-a-chat), and terminals open in a bar below or as tabs. Choose **VS Code Modern** in the theme picker to match VS Code's colors in light or dark mode.

The chat header shows changes, **Files**, machine load, and linked pull requests and issues. **Files** opens the files of the session's folder at the right of the chat. The arrow beside it opens that folder in your file manager or an editor. The load button turns orange or red when the machine is overloaded; rest the pointer on it, or tap it, for the numbers. The machine, folder, and branch are below the composer. In a started thread, click the folder to [move the thread](./thread-sidebar.md#move-a-thread-between-the-project-folder-and-a-worktree) or copy the path. Double-click the title to rename the thread. The **⋯** button finds text in the thread, and has every action of the thread. Whatever does not fit in a narrow header moves into the same menu. Check context use in the composer or hover over **Usage** in the sidebar to see subscription limits.

In the sessions list the dot before the time of a row, in a project's row the dot left of the **+**, and on chat tabs the dot on the icon, shows a chat's status: blue is working, yellow needs something from you, also when it goes on meanwhile, green is a new answer, red failed, and an empty ring waits for something else. Hover over the row to read the status, the agent and the machine. A project's dot shows its most urgent chat. Click the strip with the arrow at the left of a session to open its side chats, subagents and other items. Settled side chats and finished subagents fold into a **Settled** line under their session. **To-do** is the agent's own checklist. **Scheduled tasks** are the [tasks](./project-settings.md#scheduled-tasks-and-webhooks) that send into this session or that its agent made; click one to edit it, right-click it for **Run now**, **Pause**, **Open last session** and **Delete…**.

The list starts with the sessions that wait for you (**Needs attention**), then your unsent **Drafts**, your **Pinned** sessions and your [session groups](./thread-sidebar.md#thread-groups-beta) (**Groups**), each under a darker heading with its count, whose gray runs down beside everything that belongs to it. A project's own gray does the same beside its sessions. Click a heading to fold its part away; a dot on the heading shows that something in it waits. The **Projects** stand at the bottom of the list and grow upwards, with the free room between them and your sessions. In the desktop app the **Workspaces** stand above them; select the heading to close or open them. While they are closed, a dot beside the heading shows the most urgent one. Select the heading **Projects** to fold them all away: a dot then shows the most urgent session inside. Everything above them stays in place while you scroll the projects; it scrolls only in a window too low to show it with three rows of projects, or when you make it lower: drag the line above the workspaces and projects up, or select it with <kbd>Tab</kbd> and press the arrow keys. Double-click the line to give that part the height it needs again. The filter button filters the whole list.

At the end of each open project, **Snoozed**, **Settled** and **Archive** hold the sessions you put away, each only when there are any. Click one to list them with their usual menus. Sessions of a hidden project are at the bottom of the list instead. To have the three lines for all projects together at the bottom, choose **At the bottom** under **Settings → Look → Session list → Snoozed, settled and archived**.

**Collapse all**, the button left of the filter, closes all projects, all groups, the items of every session, and the **Snoozed**, **Settled** and **Archive** lines inside the projects. Point at a project to get the same button for only its sessions, or right-click it and choose **Collapse sessions** (hold it on a touch screen). While all projects are closed, the button is **Expand all** and opens everything again. **Pinned** and **Groups** have a button of the same kind at the end of their heading, for what is below it. The open chat stays open, and a session you open again shows the same groups as before.

A session that waits for you moves to the top of the list, and goes back to its place once you answer. It is yellow, also when the agent goes on without the answer, and after 15 minutes the row and its tab turn red: solid until you open the session, pale after that. Change the time, or turn it off, in **Settings → Look → Session list → Red when a session waits too long**; for one session, right-click it and choose **Turn red when waiting**. The icon at the start says what it needs: an approval, an answer, something only you can do, or a look at a guest's message.

When an agent waits for something only you can do outside the chat, such as a sign-in in the browser, a yellow bar **Your turn** on the message box says what it is. Click it to read all of it and since when the agent waits. **Show** opens the command that waits and what it wrote.

Press a pinned session and drag it to change its place; on a touch screen, hold it first. A line shows where it lands, and the list scrolls near its upper and lower edge. Dragged out of the list, it opens where you drop it. With the keyboard, press `Alt+Up` or `Alt+Down` on the row, or choose **Move up** or **Move down** in its menu.

A session can have more sections beside **Side chats** and **Subagents**, such as "Area leads". Ask an agent to put a thread in a section under another session. The thread can be in another project or on another connected machine, and shows only in that section. Right-click it and choose **Show in project list** to take it out. When the session above it is settled, snoozed, archived, deleted, or hidden by a filter, its threads return to their own places in the list. Settling that session does not settle them. The native layout and mobile keep listing these threads in their projects.

Every session starts closed. Only its arrow opens or closes it, and T3 Code remembers that and the sections you opened on this computer, for the main window and for each workspace's window on its own. A light blue session that is closed holds the chat you have open.

The session you have open is strong blue right after you click it in the list, and light blue once you click anywhere else or when you opened it another way, such as by its tab. What you fold stays folded: a closed group, project, heading or line does not list the open session but turns light blue itself while the session is inside.

Click a chat to preview it. The next preview replaces the italic tab. Double-click the row or tab, or send a message, to keep it. Double-click a tab you already keep to give its group most of the window; double-click again to share the space evenly. Ctrl-click (Command-click on macOS) or middle-click to open a tab and keep it immediately.

The tabs are in the title bar, over the session list too. Groups side by side each have theirs over themselves, and a group below another one keeps its own row. Drag the window by the free room beside the tabs; a double-click there maximizes it. The arrow at the right end of a group's tabs lists all of them, with the choices to split, maximize, or close the group. Click **×**, middle-click, or press `Delete` to close a tab in that list. Search (the command palette) is the button after it, at the right of the title bar; **Settings → Keyboard** can hide it.

The bar below the session list has a gear with a menu for the command palette, Settings, shortcuts, themes and updates; a bell for what is new, such as a ready update or a machine in trouble; a clock for the **Scheduled tasks** tab; your usage limits; and, at its right end, the [terminal button](terminal.md). **Settings → Look → Session list → Small buttons under the list** changes their order. While the session list is hidden, a mark on the list button at the top left says that the gear or the bell has something, in red after a failed update.

Close a notice under the bell with its **×**, or all of them with **Dismiss all**. They move to **Dismissed** at the bottom, which keeps the last 50, also over a restart. **Show again** brings back one that is still true. The number on the bell counts the notices you have not seen yet. A notice goes away by itself once its matter is over, and a dismissed one returns only when it happens again.

When another machine loses its connection for more than 2 minutes, a notice says since when, and how many sessions were working there. Once it is back, that is under **Dismissed**. If all of your other machines are gone at once, one notice covers them. Machines that were not connected since the app started, and those you disconnected, are not reported. In a session of a machine that is offline, you can close the message above the message box too; it stays away until that machine was connected again.

Choose **+** in a group's tab bar to open a tool or a new chat in that group. A tool belongs to the group's current chat and opens [beside it](#beside-a-chat); in a group without that chat in front it opens as a tab, and its hint says which chat it is of. **Pull requests**, **Issues** and **Scheduled tasks** belong to no chat, and a window has one tab of each. An empty group lists the same choices.

The **Scheduled tasks** tab lists the [tasks](./project-settings.md#scheduled-tasks-and-webhooks) of all connected machines by project. A green dot says that the last run went well, a red one that it failed; point at the task to see why. Click a task to edit it, or its session to open that. Right-click it for **Run now**, **Pause**, **Open last session** and **Delete…**. **＋** beside a project adds a task there. A workspace's window lists the tasks of its own projects; **All projects** adds the others.

A thread has the same menu wherever you right-click it: in the sessions list, on its tab, or on its header. To cite selected text or ask about it in a side chat, right-click the selection.

Right-click a tab, or press `Shift+F10` on it, to close it, the others, those to its right, or all tabs in the group. You are asked once before terminals end. The menu also has actions for that kind of tab, such as **Copy path** and [opening it in a browser](./browser.md#open-in-another-browser) for a file or **Duplicate** for a browser.

The tab of a chat that waits for you comes to the front of its row, the longest wait first, and goes back to its place once you answer. The tab you have open stays where it is, and no tab moves while you point at the row, drag a tab or have a menu open. Drag a waiting tab to give it another place.

Closing the tab of a chat that waits for you only shrinks it to its icon at the front of the row, so you do not lose sight of it. This holds for **×**, a middle click, the shortcut, and closing several tabs. Click the icon to open the tab at full width again. The icon goes away by itself once nothing waits for you there; to close it at once, right-click it and choose **Close**. While the session list is closed, every session that waits for you and has no open tab shows as such an icon too, right of the button that brings the list back.

Drag a chat or tab into another group’s tab bar or center to open it there. Drop it on an edge to split the group in that direction. Alt-click (Option-click on macOS) or choose **Open to the side** to split to the right.

### Beside a chat

Files, changes, pictures, PDFs, browser pages, side chats and [updates](#updates) of a chat open at its right, with a tab for each. Terminals, lists and other sessions open in the groups.

- The arrow at the top right, or dragging, makes the shown tab one of a group. **Back to its chat** in the tab's menu, or dropping it on the right half of its chat, puts it back. Something that is open in either place is shown there and not opened twice. A side chat takes its files and changes along; its updates stay as tabs.
- A click in a list shows a preview, with its name in italics, and the next one takes its place. Double-click the tab to keep it.
- In a narrow group only one of the two has room. A first tab **Chat** then shows the chat, and with more room both stand side by side again.
- What an agent opens never covers the chat or the tab you are in.
- What stands beside a chat closes with the chat's tab, and comes back when you reopen that tab.
- To open all of it as tabs of a group instead, change **Settings → Look → Chat → Files, changes, pages and side chats open**.

### Use several windows

In the desktop app, drag a tab onto the blue field **New window**, which shows in the center of the window while you drag, or out of the window. **Move to new window** in the tab's menu does the same. A session dragged from the list opens where you drop it: among a group's tabs, at an edge to split the group, or in a new window. The new window has its own groups, tabs, and splits, and everything works there as it does in the main window.

- Drag tabs between windows, onto a tab bar or the edge of a group. **Move to main window** in the tab's menu brings one back.
- A chat or tool is open in one place. Opening it again brings its window forward. Tools you open from a chat go to that chat's window.
- Closing a window returns its tabs to the main window. Chats and terminals keep running, and unsaved edits are kept. A window also closes with its last tab.
- Windows come back when you restart the app, with their tabs, size, and position. The tab you used last is in front. With no tab open, the app starts empty instead of with a new thread. On Linux with Wayland, the system decides the position.
- Browser tabs stay in the main window. Settings open in a window of their own. The command palette opens in the window you use, and its actions apply to that window's chat.

### Workspace windows

A workspace has a window of its own with a session list. Its name stands above the list; **⋯** beside it has **Edit** and **Delete workspace**. While the list is closed, point at the button that opens it to read the name. The line along the top edge and the corner with the list's button have the workspace's color; change it with **Edit**. A session can be open there and in the main window at once: both show the same messages and unsent text.

- In the taskbar all windows share T3 Code's button. Point at it to see each window with its workspace's name; Windows also shows the workspace's color and the first two letters of its name there.
- Make one with **＋** beside **Workspaces** in the session list. Tick its projects: a project is one row, and ticking it covers its copies on all your machines, also ones you add later. Two different repositories with the same name show their owner. The suggested name follows the ticked projects until you type one.
- Tick **No project**, the last row, for every session without a project, on all your machines and also later ones. Without it, such a session joins only when you add it or start it in the workspace's window.
- **Add a session…** in the same window adds single sessions, of any project or none. Or right-click a session, or several selected ones, and choose **Add to workspace**. **Remove from** the workspace takes such a session out again. A session that is there through its project leaves only with that project; you can hide it instead. Taking a project out also takes out its sessions that were added one by one.
- Pins belong to the window. A session you pin in a workspace is pinned there, on all your computers, and one you pin in the main window is pinned there and on your phone. Pins from before this version were copied once to the workspaces that show the session.
- A project or session on a machine that isn't connected stays in the workspace, in gray.
- A file, diff, or terminal opens in the window where you ask for it. If it is open in the other one, it moves. Browser tabs stay in the main window.
- The terminal at the bottom is in one of the windows. **Show here** brings it over.
- A tab you drag out of the workspace belongs to it and returns to it.
- Closing the window keeps its tabs for the next time. They do not go to the main window.
- `@` also lists files of the workspace's projects that are only on another of your machines, marked **on** and the machine's name. Pick one to add the project to the machine the chat runs on. When the clone is done, the file's path there takes the place of your `@` text; you can go on typing meanwhile. If you sent, changed or removed that text, or the file was never pushed, your message stays as it is and a notice says so. Projects that can't be cloned there, for example without a Git remote, are not listed.

### The tray icon

On Windows and Linux T3 Code has a tray icon while **Closing the main window** is set to **Ask** or **Keep running**. It turns yellow while a session asks you a question or needs your approval, and green when sessions have only finished and you have not looked. Point at it to see how many. If you prefer a small dot at its corner, choose it under **Settings → Keyboard → Closing → Tray icon while sessions wait**. The icon is gray while no machine is connected.

Click it for a small window; click it again, click elsewhere or press `Esc` to close it.

- Your workspaces are squares, at most 8: first those where a session asks you something, then those with a finished one, then the pinned ones, then the ones used last. One click opens the workspace's window or brings it to the front. The number on a square is its waiting sessions, yellow or green like the one on the icon.
- Right-click a square to pin it here, up to 8, or to unpin it. Drag a pinned square to move it, or use **Move forward** and **Move back** in the same menu. These pins are only for this computer.
- With more than 8, **All** lists every workspace, with a field to type a name.
- **Waiting for you** lists the sessions. A click opens one in its workspace's window, or in the main window if it is in no workspace, ready to type. You answer there.
- **Open** shows the main window. The buttons at the bottom open Settings and your usage limits.

Right-click the icon for a menu with the same workspaces, Settings and **Quit T3 Code**. On Linux some desktops open this menu with either button, and on Wayland there is only the menu: a click there, if your desktop passes it on, opens T3 Code.

Workspaces are there only in the VS Code-like layout. **Settings → Look → Session list → Show workspaces** hides them from the list until you have one, or switches them off: the list, the menus and the tray leave them out and their windows close. They come back as they were when you switch them on.

### Keyboard

The **Chat Pane** keyboard commands use `mod+Alt+Shift`. Add `U` for **New Side Chat**, `O` for **Open to the Side** (starts a new session), `Right` or `Left` for **Focus Next** or **Focus Previous**, `W` for **Close**, and `M` for **Maximize or Restore**. See [Keybindings](./keybindings.md#chat-panes) for command IDs and platform keys.

## Message columns

On web and desktop, a wide chat can show its messages in columns, like a newspaper. Select the columns button below the composer (for example **2 × 65**: two columns, 65 characters per line) to set the number of columns, the line width, and what happens when it gets too narrow for them: keep them, go to one, or drop one at a time, with the shortest line that still counts as enough room. It changes only that tab; choose **Every chat** there to change them all, or **Reset** to go back to your settings.

- Read down a column, then continue at the top of the next. The newest message is at the bottom of the last column, and all columns scroll together. When a picture moves to the column before, the last column's text starts at its top and the free space is below the newest message. Scrolling up stops when the first message is at the top of the first column.
- Pictures, pages, diagrams and videos are not split between two columns. One stands whole in the column that would show more of it, and is at most about half a column high; a higher page or diagram scrolls inside, and its button opens it large. The other column says where it is; select that line to bring it there.
- A picture or diagram that is shown small or cut appears larger while the pointer rests on it. Move away, scroll or press `Escape` to close it; click to open it in the viewer. This also works with one column, in question cards and on attachments in the composer.
- If a chat is too narrow, it keeps its columns and shortens its lines, down to 40 characters. Below that it drops one column at a time, and the columns come back when there is room. Point at the button to see how many you chose and how many fit. In **Settings → Look → Chat** you can have it go straight to one column or take away one at a time instead, as soon as a line would be shorter than 70 characters. That number is a setting too. Each split pane decides for itself.
- To go back to the standard width, clear **Line width** in **Settings → Look → Chat**.
- The button is part of the [composer context](#composer-context). The Native layout may hide it in a started thread.

## Composer context

Git-backed projects show branch and worktree controls below the composer before the first message. The VS Code-like layout keeps them visible after the thread starts.

## While an agent works

In the VS Code-like layout the chat shows only the newest message of a working agent and the step that runs now, also when it started before that message. The other work is folded under **Working for**.

- Click **Working for** to see all of it, and again to fold it. What you opened stays open when the agent is done and the line says **Worked for**.
- When several steps run at once, the line shows the newest and how many more run. Click it to see them.
- Questions, approvals, errors, plans, and texts, pictures and pages an agent shows you on purpose always stay visible.
- **Settings → Look → Chat → While an agent works** also has **One line**, which shows only the newest step beside **Working for**, and **Everything**.
- In the opened part every line has its time at the right. The date stands in the heading; rest the mouse on a time for the full date.

## Pinned messages

In the VS Code-like layout you can pin a message and go back to it with one click.

- Pin it with the pin below the message, or with a right-click on it. The same place takes the pin away.
- The pin button at the top right of the chat lists the pinned messages. A click goes to the message.
- The list has two more tabs: **My messages**, and **Answers** with the last answer of each round. What agents wrote to each other is in neither.
- Left and Right change the tab, Up and Down go through the list, Enter goes to the message.
- Pins are kept with the session, so every window and computer shows the same ones. The phone apps don't show them.

## Justified text

T3 Code can give the paragraphs and lists of agents' answers even edges on both sides, as in a book. It is on from the start. Turn it off in **Settings → Look → Chat → Justified text**, for web and desktop.

- Long English words may be divided at the end of a line. A line that cannot be filled without wide gaps stays shorter.
- Copying, find and Read Aloud work as with plain text. A copied word has no hyphen in it.
- These stay as they are: headings, tables, code, your own messages, paragraphs with skill or model chips, and text in other scripts.
- It needs Chromium: the desktop app, Chrome or Edge. Other browsers show plain text.

## Math

Web and desktop render LaTeX by default in agent replies and Markdown previews. Turn it off in **Settings → Look → Chat → Show math**. To enable it on mobile, use **Settings → Appearance → Render math** there.

- Supports `$…$`, `$$…$$`, `\(…\)`, `\[…\]`, and fenced `math` blocks outside of code.
- Currency like `$5 and $10` stays plain text; use `\$` to escape other literal dollar signs.
- Copying a formula or exporting a table preserves the raw TeX. Right-click a formula to enlarge it, or to copy its LaTeX (with or without the `$` signs) or MathML. The composer and sent prompts do not typeset math.

## Pseudocode

T3 Code can draw LaTeX algorithms as a paper prints them: a title between rules, numbered lines and bold keywords. It is off by default. Turn it on in **Settings → Look → Chat → Pseudocode**, for web and desktop.

- Works in messages, question cards and the preview of Markdown files, for fenced `pseudocode` and `algorithm` blocks and for `\begin{algorithm}` … `\end{algorithm}` without a fence. The commands of the LaTeX packages `algorithmic`, `algpseudocode` and `algorithm2e` all work.
- While it is on, agents are told that they can write pseudocode. A session that is running may learn it only when its agent starts again.
- The code button in the block's corner shows the LaTeX. Copying always gives the LaTeX.
- The font is LaTeX's own, Latin Modern. Pick another font or a size in **Settings → Look → Text → Pseudocode**.

## Figures

Agents can hand over numbers, and T3 Code draws them as a plain figure like in a paper: lines, bars, points, a histogram, boxes, a map, or a list of the work with its state. One figure can hold several of them as (a), (b), (c). It is on by default. Turn it off in **Settings → Look → Chat → Figures and updates**, for web and desktop.

- Rest the mouse on a figure to read the values at that place. Click a name to hide or show it. With the keyboard, move to the figure and use the arrow keys.
- **Table** and **LaTeX** above the figure show its numbers and its code for a paper (`pgfplots`). **Copy** takes what is shown: a picture, the table or the LaTeX.
- **Cite** puts the figure into your message. The agent gets its numbers, and which names you had hidden. **Copy as citation** beside it copies the same for another session.
- A map starts in blue. Pick other colors at its top right: Viridis, Gray, or Blue to red. Copies keep your choice.
- A hollow mark or a dashed bar is an estimate. A gap in a line is a missing value.
- When something is missing, such as the name of the axis, you see the text with the reason. The agent hears of it with your next message; **Ask to fix** tells it now.
- Works in messages, question cards and the preview of Markdown files. The phone app shows the numbers as text.

To write one yourself in a Markdown file:

````markdown
```figure
Time to open. Lower is better. Average of 3 starts; ranges: fastest and slowest.

Files  Before         After
100    1.0 (0.9-1.1)  0.9
3,000  4.5 (4.2-4.7)  ~1.2

Kind: lines
Axis: Time (seconds)
Runs: 3
After: reads only what is on screen
```
````

- The first paragraph is the caption. Table columns are two or more spaces apart, or split by a tab or `|`. The first column stands along the bottom.
- `-` is a missing value and `~` marks an estimate. A range is written `4.5 (4.2-4.7)` or `4.5 ± 0.2`.
- `Kind` is `lines`, `bars`, `points`, `histogram`, `boxes`, `map` or `work`. A work list has the columns Work, State, Done and Since.
- For `histogram` and `boxes`, a column is a method and a row is a run, numbered in the first column. T3 Code counts the bars and finds the middle half for you.
- `Log: x and y` gives steps of ten, `Ranges: band` a pale band, and `Goal: 0.01` a dashed line.
- `File: numbers.csv` takes the table from a `.csv`, `.tsv` or `.txt` file of at most 1 MB, on the computer of the session.
- Several plots in one figure start with `(a) Title`, `(b) Title` and so on, each with its own table or file and settings.

A map, with lines of equal value and two marked places (column, then row):

````markdown
```figure
Level of each pixel.

Kind: map
Axis: Level (share of full)
File: level.csv
Rows: Pixel row, 32 to 0
Columns: Pixel column
Contours: 0.2, 0.5
Mark Test 1: 10 21, 23 11
```
````

- The file has one line for each row of the map, the top one first, at most 512 by 512. `32 to 0` numbers the rows from the bottom. An empty cell is hatched.
- `Colors: gray` sets the colors a map starts with.

## Updates

Agents can keep pages about the topics of a session, so that you don't have to search the chat for them. In the VS Code-like layout they stand under their session as **Updates**. A page is marked "new" or "changed" until you open it. The setting is the same as for figures.

- Click a page to open it [beside its chat](#beside-a-chat). What changed since you last read it has a line at its left. Where a section has an earlier text, click its time to read that one.
- **Updates** at the top of a chat lists its pages. The arrow at the left of a page shows its sections; click one to open the page there.
- Drag a page to change the order, or use `Alt+Up` and `Alt+Down`. Right-click it to open it to the side, settle it, mark it unread, copy its link or delete it.
- **Settle** puts a page away. It comes back when an agent changes it.
- Select text on a page and right-click it to cite it in your message, with an optional [comment](./composer.md#quote-a-message). The label names the page and its section, and `Ctrl`+click (macOS: `Cmd`+click) on it opens the page at those words. A pasted link opens the page too, also in the Native layout.

## Motion

Sidebars, the right panel, and the terminal drawer open immediately by default. Choose **Fast** or **Normal** in **Settings → Look → Theme → Panel animations** to enable transitions, unless OS reduced motion is enabled.

## Custom themes

On web and desktop, choose **Create theme** in **Settings → Look → Theme → Browse themes** to edit a palette, import a T3 Code or VS Code theme, or export your theme as JSON. An imported VS Code theme also colors code with its syntax colors, and in the [VS Code-like layout](#layout) the tabs, the title bar and the message box. A theme you imported before tabs had colors keeps its look until you import the same file again.

### Custom CSS

Open **Custom CSS** in the theme editor for styling beyond palette colors. Custom CSS is saved with the theme and included in exports. The theme's palette and syntax colors apply on all your machines. Custom CSS stays on this device.

- Use `.dark` or `:root:not(.dark)` to target one appearance.
- Target `data-slot` and other `data-` attributes (such as `[data-chat-header]` or `[data-slot="button"]`) rather than class names, which change between releases.
- External resource loading (`@import`, `image-set()`, and non-`data:`/`#id` `url()`) is blocked for security. Use a [background image](#background-image) for full-size images.
- **Recovery**: If custom CSS hides something you need, run `t3 theme set t3-chat` on the server or press `Cmd+Option+A` / `Ctrl+Alt+A` to switch themes.

### Ask an agent

An agent running on the same machine as the server in **Full access** mode can restyle T3 Code for you (for example, "give T3 Code a solarized theme"). It publishes an [environment theme](#environment-themes) and switches connected web and desktop clients to it. Ask the agent to switch back to a built-in theme to undo. It can also arrange thread rows in the sidebar and the mobile thread list (for example, "put the branch on the top line and hide the project name"). Each device applies the layout once; your own later edits win (mobile: **Settings → Thread rows**).

## Environment themes

Environment themes come from the server serving your web app or the desktop app's local environment (or local [background service](./background-service.md) when the built-in local environment is off). Hosted `app.t3.codes` and remote connections do not apply them.

Select a published theme in **Settings → Look → Theme → Browse themes** to track server updates, or **Duplicate** it for an independent editable copy.

Manage the server default from the CLI:

```bash
t3 theme set nightfall   # Set default and switch connected/reconnecting clients once
t3 theme clear           # Remove the default without changing current client themes
t3 theme show            # List the default and all published themes
```

### Publish a theme

Save an exported theme JSON into `~/.t3/userdata/themes/` on the server (or `themes/` under your custom state directory). The filename sets the theme ID (e.g. `nightfall.json` → `t3 theme set nightfall`). Avoid reserved IDs (`system`, `light`, `dark`, or built-in theme IDs).

You can also use a minimal palette format—T3 Code generates the remaining tokens:

```json
{
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": {
    "terminalSelection": "#292e42",
    "error": "#f7768e"
  }
}
```

Include an optional `css` string for [custom CSS](#custom-css). Write updates atomically (temp file + rename) so clients never read a partial file.

### Background image

Place a JPEG, PNG, or WebP file (up to 16 MB) next to a published theme file with the same base name (e.g. `nightfall.jpg` beside `nightfall.json`), or ask an agent to set one. Reference it in the theme's CSS:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```

Delete the image file to remove it.
