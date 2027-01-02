# What mt3 adds to T3 Code and changes in it

mt3 is an unofficial fork of T3 Code. Each line is one thing that is different here. Most of them belong to the VS Code-like layout.

✓ A program tries this in the real app before each release.

## Session list

- Pin, snooze and settle are in the right-click menu
- One list, always in this order: Needs attention, Drafts, Pinned, Groups, Workspaces, Projects
- ✓ Waiting and pinned sessions, Workspaces and the Projects heading stay on top; only projects scroll
- The line above Workspaces and Projects makes the projects shorter or longer
- All lines in the list are equally thin and meet
- The open session is strong blue after a click on it in the list, and light blue otherwise
- What is folded stays folded, and turns light blue while the open session is inside
- ✓ Headings are darker, and a strip at the left shows what belongs to what; every level is indented the same
- Each project can close all its open sessions at once
- ✓ Whatever asks you is yellow everywhere; after 15 minutes without an answer it turns red
- Waiting and pinned sessions show their whole title, up to two lines, with project and time below
- A session lists its scheduled tasks and the agent's own checklist
- No agent icons in the rows, so titles have the room
- ✓ A session opens only with its arrow or "Expand all", and stays as you left it after a restart
- A hint never covers the thing it explains
- Different projects with the same name have different colors
- ✓ A hidden list slides out over the chat when the mouse rests on the left edge
- Every project has its own color
- A "Working" row at the bottom, which can be turned off
- The bar below the list has settings, usage, tasks, notifications and terminal
- A session lists its update pages
- The project's dot stands left of its "+" and never moves
- Workspaces and Projects stand at the bottom and grow upwards
- Projects can be folded, so that the sessions have the room
- Snoozed, Settled and Archive stand inside each project; a setting puts them back at the bottom
- Servers and the to-do list stand under every session, on every connected machine
- A session group has a session's two lines with a stack icon on a project's gray, stands in a section "Groups" below "Pinned", and is pinned as one
- A folded section shows its status dot between the arrow and its name
- Pinned, Groups and Projects each have one button that closes everything, or opens everything when all is closed
- Drag a session into a group, or out of it

## Tabs and windows

- A session's title bar has a Files button, and its machine's load is one small button
- Tabs are in the title bar; the search belongs to the window
- Settling or archiving a session closes its tab, unless you switch that off
- Pull requests and issues are tabs
- Tabs have the colors of your VS Code theme
- Pages reach the window's right edge on Windows
- ✓ Status colors are strong and solid, also behind an open window
- ✓ No rounded corners in windows, menus and dialogs
- All windows share one taskbar button
- A tab that waits for you stands first in its row
- All scheduled tasks are one tab
- You choose what closing the main window does
- The tray icon opens a small window with workspaces, waiting sessions and usage
- After a restart all windows and the last tab are back
- A tab or session dragged to the large blue field in the center opens in a new window
- Only the top row of a window moves it
- ✓ No tab disappears, also not in a small window
- The two layouts are called Native and VS Code-like
- Closing a pulled-out window asks what becomes of its tabs
- A session's title bar has the same gray as the row above the message box
- A session that waits stays in the row of tabs as a small icon, when its tab is closed or the session list is hidden
- An update page stands in the last column of its chat, or in a tab or window of its own
- A side chat opens beside its chat, next to the open update pages, and can be a tab of its own
- What belongs to a session opens at its right, and a narrow chat has a Chat tab to get back to it
- Of a chat and the side chat beside it, the half you are not using is darker; a setting says how much
- The Updates list of a chat shows the sections of each page, and opens a page at the one you click

## Workspaces

- A workspace's name stands above its list, not in the title bar
- Every workspace has a color
- A workspace's name has the gray of the headings
- A session can be open in the main window and in workspaces at once
- A workspace is a view of chosen projects and sessions; it owns none of them
- Pins belong to the window they were made in
- ✓ What you click in a window happens in that window
- ✓ A project is picked once for all machines
- Sessions without a project belong to a workspace only if you tick it
- Workspaces are the same on all your computers
- "@" offers to add a project that is only on another machine

## Chat

- The chat has its own font and size
- Algorithms are drawn as in a paper
- The app draws plain figures from the numbers an agent gives
- Figures can have parts (a), (b), (c) and heatmaps with colors you pick
- Histograms, points, log axes, bands, goal lines, contour lines, boxes
- Answers have even edges on both sides
- The last line of a paragraph takes in a word that nearly fits
- A short formula in a sentence does not change the space between the lines
- A right-click on an equation enlarges or copies it
- Messages can be pinned and found again
- ✓ The chat is never empty or out of place; only the messages scroll
- The small browser window lies over the chat and can be moved
- A tap with pen or finger does not open a menu
- Side chats can be settled or become a session
- A right-click opens a menu only where there is something for it
- All right-click menus look like the rest of the app
- ✓ Columns: each tab has its own number, and they never get too narrow
- A short chat uses only the columns it fills
- Texts meant only for the agent never show
- Pictures and pages are never cut between two columns
- A picture shows larger when the mouse rests on it
- Cite from a Markdown preview, and copy a citation for another session
- You can cite your own messages too
- The pictures of a sent message are small and in one row
- Links and files open in the browser you choose
- Turns in a row that only ran into a usage limit fold into one line with their number and the time to go on
- What only agents wrote to each other is one gray box
- Every message of the agent has its time
- While an agent works, its work is folded to the newest message and step, or to one line; times stand in one column at the right
- Beside a snapshot of an app, a message's other pictures are small too
- Update pages and rendered Markdown files can stand in several columns, like the chat
- Selecting text goes on from one column of a chat into the next
- Messages show the date and the time, never "yesterday", and a setting chooses how a date is written

## Message box

- Undo brings a picture and its label back together
- The comment on a quote can hold pictures and files too
- ✓ Typed text is never lost, also when a question comes in
- You choose which attachments go along when you cut or delete text
- Alt+Enter sends and closes the tab
- Each tab has its own height of the box
- Cite opens the same comment box everywhere, and cited words look the same
- The buttons of the message box never overlap; in a narrow window the icons stay longest
- "@" finds files, sessions, projects and models, on any machine
- ✓ The message box has the page's color, with a gray row of formatting buttons on top
- Lists number themselves
- Small pictures stand in the order of their numbers
- Typing stays fast with many pictures
- A picture keeps the words it was put on, and can be replaced
- The words of a label are edited in the text
- Tables can be written and pasted
- Send and stop are plain squares
- The agent is not stopped by accident
- ✓ Stop and remove need a second click
- The picture window replaces a picture from the clipboard with one click

## Queue, drafts and waiting

- Settling a session pauses its repeating checks
- Agents wake each other less often
- What the agent waits for is a bar on the message box
- ✓ A queued message always shows Send now, Edit and Remove; nothing moves on hover
- The queue is sorted by dragging a message at its grip
- A queued message is not sent while you edit it
- One button sends the whole queue
- Drafts and timed messages belong to a session
- What you typed and did not send is on your other computers too
- What only you can do is a yellow bar, "Your turn"
- An agent woken by its own background work while a usage limit holds goes on once the limit ends

## Questions from agents

- A side chat tells you at once when the main session has a fact wrong
- An agent never asks without a question card
- A card explains itself, also the next morning
- A card is never closed by accident, and can still be answered later
- An agent can take back its own card, and you see why
- What an agent assumes never counts as your decision
- A card has its own title bar
- In a narrow window the buttons of a card are icons
- An answer can hold pictures, quotes and files
- ✓ What you typed in an answer is never taken away
- Each option can have a note
- The large view is in the app or a window of its own, and can be resized
- Each question of a card shows its own pictures
- The tabs of a card's questions stay in one row, with Dismiss above them when both have no room
- The phone shows what a question is about
- An answer can wait in the queue
- Agents keep update pages for you, one per topic
- "_" at the right folds the card

## Notes of agents

- Settings has a group "Beads": notes that the agents of a project, a session group or a workspace share, kept on one machine, in a private Git repository or on a server
- A session uses the notes of its group, else of its workspace, else of its project; when a group or workspace goes away, mt3 asks what becomes of its notes
- Notes never go to a public Git repository
- mt3 can install and run the server for notes, or use one that runs already; each project has a key of its own
- Notes move between one machine, a Git repository and a server with their whole history, while agents go on writing
- Each session is told which notes are its own, how to read and write them, and when that changes
- A session of a group or workspace reads its project's notes too, and writes there only what you decided for the whole project
- A page "Status" fills itself: a tree of who started whom, what each works on, and who needs you, as a list or as a drawing

## Terminal

- A terminal opens on any of your machines
- Each window has one terminal bar, which stays when you change tabs
- Terminals are tabs, can be split, folded and pulled out
- Pulling the terminals up makes the message box smaller, not the window
- Terminals are dark, like GNOME Terminal

## Machines and updates

- One list of machines; only you decide which are yours
- Only you send skills to your machines
- One switch keeps your skills the same on every machine
- A folder of another machine opens in your file manager, also without SSH there
- "Set up this computer" does the setup by your click
- mt3 can start when you sign in
- Long lists use the height of the window
- The update command asks one question
- The update window updates the apps of other machines too, without force
- ✓ The update window: you tick machines and programs
- Agent updates show in the bell, never as a bar
- A helper on another machine can shorten its own history and still brings its last answer

## Settings, usage and sound

- One line per setting; the explanation shows when the mouse rests on it
- Settings apply on all machines
- A value that differs between machines is set in one table
- ✓ Settings are a window of their own, and no setting gets lost
- Settings open at once
- Tokens and cost are one page
- Usage limits are one table, with a mark for the even pace
- Every account can have a name
- Font and size are those of VS Code
- Lists and tabs never select text
- Ctrl+Shift+N starts a session without a project
- "Needs you" and "finished" have their own sounds
- Shortcuts are those of VS Code, and your own come first
- A project is one row for all machines wherever you pick one
- Issues and pull requests can be filtered by repository
- A saved key can be copied to your other machines, after a red warning
- A changed account setting never stops running work; only chats that are still working wait with it

## The program itself

- ✓ It is called mt3, has its own icon and says that it is unofficial; an update keeps its taskbar pin
- English only
- Agents may add a check to their scheduled tasks
- Messages name a setting, not its place
- Only stable versions
- Versions are numbered after the T3 Code version they are made from
- Windows and Linux; nothing is sent about your use until you allow it
- Links, downloads and updates come from this repository
