# Web UI

## Primitives

Controls come from [`components/ui`](../../apps/web/src/components/ui), and those exports own
their look. Pick a `variant` or `size`; do not restyle one with `className`. If none fits and the
look is a generic concept, add a variant to the component; a look that belongs to one feature stays
in that feature's own component, not in `components/ui`. Layout classes (width, flex, margin,
position) belong on the parent. `shadcn/no-restyle` fails lint on violations.

Don't style a raw `<button>`, `<input>`, `<select>`, or `<textarea>` to look like a control a
primitive provides. Raw elements are right when the element isn't that control: semantic rows, tabs,
resize handles, swatches, editor surfaces, anything whose behavior or geometry differs by design.

## Styles

Style with Tailwind classes in the component that renders the element.

- Global CSS, in [`index.css`](../../apps/web/src/index.css) or any other stylesheet, is only for
  what classes on the owning component can't express: generated Markdown or imperative DOM, custom
  elements and shadow roots, animations, runtime theme variables, and browser or Electron
  integration.
- No `style={{ ... }}` or inline `<style>` for static values a class covers. Values computed at
  runtime are fine.
- Theme-only rules use `@variant dark` and `@variant light`, not `.dark` selectors.

## Text direction

Names, titles and comments can be right to left in any interface language. `truncate`,
`line-clamp-*`, tooltips, `Input` and `Textarea` already follow the first letter of their text, so a
call site is readable without a `dir`. Code and monospace text stay left to right.

- Set `dir="ltr"` on a path, file name, command or branch that is not monospace, in a field (a
  search over them too) or cut off on screen. Otherwise a right-to-left folder name moves the file
  name in front of it.
- Set `dir="auto"` on cut-off text that people or agents write. The default is only a fallback
  there: on right-to-left text Safari draws its ellipsis over the first letters. A file name alone in
  a narrow spot, such as a tab, also uses `auto`, or its first word is what gets cut. A wrapped
  tooltip has no ellipsis and needs nothing, nor do `Input` and `Textarea`.

Set `dir={textDirection(text)}` where the first letter is a poor guide or the default does not reach:

- Thread, issue and pull request titles, which often open with an English term. `textDirection` goes
  by most of the words.
- A name inside a longer line, as in "project · machine". Wrap it in `<bdi>` so it cannot reorder
  the text around it.
- Prose that wraps without a clamp.

A `dir` on the element or an ancestor below `<body>` turns the default off; `Input`, `Textarea` and
`TooltipPopup` only look at their own. A field's own side padding flips with its text, so space
reserved for an icon beside it uses `pl`/`pr`, not `ps`/`pe`.

## Composition

The composer banners are the reference.

- [`ComposerBanner.tsx`](../../apps/web/src/components/chat/ComposerBanner.tsx) exports one object
  of small slots. Slots own their classes, take `className`, and spread the rest of their props,
  merging classes with `cn`. Variants and density are props on `Root`. A slot that needs a control
  renders `Button`.
- [`ComposerBannerStack.tsx`](../../apps/web/src/components/chat/ComposerBannerStack.tsx) composes
  the slots and owns only stack behavior: priority, expand and collapse, dismiss transitions.

Build new UI the same way. Compose or extend a component instead of copying its markup and classes.
When a call site repeats a treatment another one already uses, make it a variant or a slot on the
shared component. A new composer banner or notice uses the `ComposerBanner` slots.

## Handlers in large components

V8 gives every closure created in one render a single shared scope. A memoized handler keeps
the scope of the render that created it, and that scope holds the other memoized values of that
render. When handlers in one component change at different times, each keeps an older scope that
holds older handlers, and old renders, with their server config and thread data, stay in memory
for as long as the component is mounted. React Compiler's memoized closures do the same.

In large, long-lived components such as `ChatView` and `ChatComposer`, write handlers as plain
functions and wrap them with [`useStableCallback`](../../apps/web/src/hooks/useStableCallback.ts)
only where they leave the component: props, hook dependency arrays, and effect or memo bodies.
Calls inside the component keep the plain function, so work that resumes after an `await` still
acts on the render it started in. A function that a child calls during render, or after an
`await`, comes from a module-level factory memoized on its inputs, so its closure keeps only
those inputs.

## The session list in two parts

In the VS Code-like layout the list is one for the keyboard and two for the wheel
([`SidebarListParts.tsx`](../../apps/web/src/components/sidebar/SidebarListParts.tsx)): sessions and
workspaces stay, projects scroll. `Sidebar.tsx` draws both from one list and puts the upper part
and the Projects heading in their place with portals, so drag, focus and contexts see one tree.

- Each part has its own scroll area, list motion and guard against misplaced clicks. Code that needs "the
  list" uses `threadListRef`, the frame around both; code that scrolls asks the row for its scroll area.
- The Workspaces heading sticks to the upper or lower edge with CSS. Its place follows the scroll
  position, so what measures rows skips it (`data-sidebar-list-sticky`), and rows keep a scroll margin.
- What is folded draws no rows, also not the open session's. `foldedOpenRow` in `Sidebar.tsx` names the
  outermost folded row around it, which takes its light blue and is scrolled to in its place. The open session
  alone stays in the order of the rows, or settling it and stepping on would lose their place.
- The strong blue follows clicks, not the focus, which goes to the message box as a session opens
  ([`clickedRow.ts`](../../apps/web/src/components/sidebar/clickedRow.ts)). Each list has a store of its own that
  only the open row reads, so a click does not render the list. A click in an iframe or a webview reaches no
  listener here: it shows as a blur of the window while the pointer is over that element.
- What a project put away is counted from the server's own counts, not from loaded rows: older settled
  threads and the archive are not in the list's data. The bottom shelves then hold the projects without
  a folder, so a count never goes missing ([`projectShelves.ts`](../../apps/web/src/components/sidebar/projectShelves.ts)).
- A session of a group stands only below the group's row. Ask `readPinned` or `readGroupPin`
  ([`groupPins.ts`](../../apps/web/src/groupPins.ts)) whether it is pinned: `pinnedAt` answers for one
  session.
- Where a group is pinned is one synced entry for each window, outside the sessions
  ([`groupPins.ts`](../../packages/shared/src/groupPins.ts)): `workspace.main.pin.<token>` for the main window,
  `workspace.<id>.pin.<token>` for a workspace. No entry is not pinned. The sessions' own pins never answer for
  their group: a machine that was off, a lost write or a restored session would then move it.
- An unpin is an entry too, and stays: a removed entry is forgotten after 90 days, and an old copy would bring the
  pin back. Dissolving removes the entry in every window.
- Equal keys go by the row (a group above a thread, two groups by id), never by what is in the group.
- A new group takes the place of its pinned session before any session is in it: `pinNewGroup` in the app, and
  `startGroupFor` on the server for a fork or a launch. No other change of its members writes the entry.
- The sessions' own `pinnedAt` and `pinOrderKey` order them inside the group, and are what phones, the Native
  layout and the automatic settling go by. A person's pin, move or unpin of a group writes them after its entry,
  and they report their failure alone. A pin or unpin there does not change the entry.
- `takeOverGroupPins` gives the groups from before this their entries, once for each machine, when the app first
  has all its sessions and, from a machine of the user, its synced entries: a workspace may be new here. It goes by
  the rows each list drew in Pinned until then: a snoozed or settled session places none. A note beside the pins
  says so for every computer. Its entries are dated 1970, so that whatever a person did wins. The list waits for
  the entries (`everywhereReadingAtom`), not for this.
- Nothing is drawn before both places exist: the lower rows would count as moved, and drop a click.

## Text for the agent

Some messages are worded by T3 Code for the agent: an answer to a question card, queued messages sent
together, a late message. [`agentText.ts`](../../packages/shared/src/agentText.ts) turns them back into
what a person reads, by the message's id or record and never by its text alone. A change of the wording
on the server needs the same change there; find on the server counts what the timeline draws, as the
client asks with `agentText`.

An answered question card is a button where it was answered
([`AnsweredCard.tsx`](../../apps/web/src/components/chat/AnsweredCard.tsx)). An answer in the turn that
asked shows on the card's own item; one that started a later turn is a message, and the card then points to
it. The chat gets a closed card without its texts and pictures, so opening it loads the item. It opens in
`QuestionCardDialog` with `frozen`, the same window as an open card.

## Drafts and the message box

[`useSessionDrafts.ts`](../../apps/web/src/components/chat/useSessionDrafts.ts) moves a message between the
box and the session's drafts. In both directions the old place is emptied only after the new one holds
everything, so a failure can leave a message in two places, never in none:

- Saving clears the box only if nothing in it changed since. If the answer got lost, the same text goes
  out again under the same id, which the server answers with the draft it has.
- The pencil takes the draft's time off first, so it is not sent while its files move. It then fills the
  box, waits until this computer stores all of it with its time, and removes the draft with the revision it
  opened. Whatever is missing by then, such as a file that no longer fitted, keeps the draft on the list.
- A time that is off never goes back by itself, not even after a clear refusal: after a cut nobody knows
  whether the text is in a box somewhere, also on another computer. So everything that can be known, such
  as room for the files, is checked before. The reason, with the time, goes into the draft's `error` in the
  same write, so every computer shows it, also one with an older app. An older server ignores the
  `reason`; there only the message of the app tells it.
- The computer that opens a draft hides that `error` until the opening ends (`openingDraftsAtom`).
- The time waits in browser storage until the box is empty.
- `/fork`, `/side`, `/btw` and `/usage-limits` act in the app, so they are refused here: the server would
  send them to the agent as text.
- Ctrl+S has one owner, `useComposerStash`. It asks `saveOrShowDrafts` first and stashes on this computer
  only when that has nothing to do, so other layouts, new sessions and older servers keep the stash.
- "Send at" reads its box with the snooze code, which knows the hour a clock change skips.

## The box for the comment on a citation

[`CitationCommentPopover.tsx`](../../apps/web/src/components/chat/CitationCommentPopover.tsx) is the only
box. What differs is where the comment is kept:

- On words of a message it is part of the citation's link, so it is part of the text.
- On words of a file or an update page it is the `text` of the `review-comment` record beside the text.
  Undo does not see records, so a save goes through the editor as a `CitationCommentStep`. A sent or
  copied message names pictures in these comments too: ask `draftContextIds`, not only the prompt.
  What renames or removes such a name changes both: go through `mapDraftTexts`, `removeDraftNames`
  and their like in [`composerContextRecords.ts`](../../apps/web/src/lib/composerContextRecords.ts).

Two questions have one place each, as every answer put together by hand left a text out:

- What the message names now, and so what it still carries: `readNamedContextIds` in the message box. It
  knows the text, the saved comments, the notes on the options of a question and the open comment.
- A draft from something saved or sent: `fillDraft` takes all parts in one step. Record by record, a
  session that only a comment names gets a second name at the end of the text.

`unsentKey` tells whether a box changed since it was saved, and computers update at different times. Its first
part stays as 0.1.18-rev.17 made it. What is new to compare goes behind the dot.

What is typed in an open box joins the draft only when the box closes. `saveOpenTextOnLeave` closes it
before a reload or a restart of the app, in front of the write of the drafts.

[`useCiteWithComment`](../../apps/web/src/components/chat/useCiteWithComment.tsx) cites a file or a page. The
mounted message box opens the box, also in the window of the cited words, as only it takes pictures and
sends. Without one, and in a window over the message, the source draws the box itself and adds the citation when it closes.

## Files of other machines in a message

The `@` menu's filter lives only in the text. The row on top rewrites `@:file{Work server} rep`, and
[`parseMentionFilter`](../../packages/shared/src/composerTrigger.ts) reads it. Keep no second state for it.

A file of another machine is an `environment` context record with a `file`, not a record kind of its own:
apps that do not know the field still show the machine's chip. The traps:

- The copy is made in the client while sending ([`machineFileCopies.ts`](../../apps/web/src/lib/machineFileCopies.ts)),
  with the client's own access to that machine (`filesystem:read`). The chat's server never reaches the other one.
- The copy is an ordinary attachment. `file.copy` names it, so the timeline hides its tile and an edit does
  not bring it back as a second attachment. A draft's record never has `copy`: the next send reads the file anew.
- A saved draft gets its copy when it is saved, because the server may send it while no client is there.
- Agents cannot attach a file of another machine with a tool: not supported for any provider. An agent works on a
  linked machine under that link's access; a copy made with the person's access would pass that by.

## Timeline columns

With several message columns, the timeline is still one list with one scroll position, in the last
column. The columns before it draw the rows above that list's viewport and derive their place from
it, so follow, find, position restore and the minimap know only the list.
[`timelineColumnLayout.ts`](../../apps/web/src/components/chat/timelineColumnLayout.ts) decides where
each column starts and ends, without the DOM:

- A block that can't be read in two parts (`data-timeline-whole`, pictures, videos, frames) goes whole
  to the column with its larger part. That works because `--timeline-block-max-height` keeps it to half
  a column: the gap it leaves is then a quarter at most. A new kind of block needs both.
- A block that the list would cut at the thread's end stands in the column before it, and the list
  scrolls on until its text begins at its top: what is free is below the last row. The content gets a
  `minHeight` for that, not a taller footer, so new text takes the free space without a scroll. Past
  this block the list scrolls without a stop, and the gap on top grows to the block's height.
- Only new text settles that end. A taller message box, a question card or a resized window leaves the
  block's place alone, or what is read would move by a picture's height.
- The list's content is then drawn off its scroll position by a `translate`. Code that measures rows
  sees what is drawn; code that computes a scroll position from that has to add the shift.
- At the thread's start the scroll position stops where the first message is at the top of the first
  column. A jump may ask for less; the content is drawn there, and the position follows at rest.

A row that crosses a seam is mounted twice, which puts these rules on row components:

- State that changes what a row shows, such as an open section, uses
  [`useTimelineRowState`](../../apps/web/src/components/chat/timelineRowState.ts) instead of
  `useState`, or the two copies differ and the text no longer lines up at the seam.
- A row that acts when it mounts checks `leadingColumn` in its row context, or it acts twice.
- Both copies must have one height, also while a picture is still loading.
- A page or an app runs once, in an element that moves between the copies
  ([`timelineMovables.tsx`](../../apps/web/src/components/chat/timelineMovables.tsx)) with `moveBefore`,
  the only way to move a frame without starting it again. Firefox and Safari may lack it.

In the page, the list stands before the columns that show what comes earlier, so the browser's own selection from
one column to another would hold all that was not passed.
[`timelineColumnSelection.ts`](../../apps/web/src/components/chat/timelineColumnSelection.ts) puts such a selection
into the list's own rows and paints the columns' copies with a CSS highlight:

- The rows it needs are mounted first, and until then the selection stays as it was.
- Chromium extends its own selection before each frame while the button is down, even if the pointer rests, so
  ours is set again in each frame of such a drag. A drag that stays in its column is the browser's alone.
- A selection can then lie in rows above the list's viewport. Code that asks where it is on the screen also looks
  at `rangesInColumns`.
- To Chromium a painted copy is not selected, so a right-click there would drop the selection, and the desktop app
  would offer no Copy. `isOnSelectedCopy` says when a click is on one. React also hears clicks in these columns
  before the viewport's own listeners do, because they are drawn into the scroller through a portal.

A picture that people can enlarge takes `hoverPreviewProps`
([`hoverPreview.ts`](../../apps/web/src/components/media/hoverPreview.ts)); a click on the larger one is
passed on to that element, so it must be the one that opens the viewer.

A page grows itself (`enlargePage`), so what was typed is in both sizes and nothing loads again. It goes
to the top layer where it stands, because an iframe that moves in the document reloads, and is scaled, so
its layout and its place in the chat stay as they are. The app sees no pointer over a frame: a script that
the server adds for `HTML_RENDER_POINTER_PARAM` reports the rest, and goes quiet once the reader clicks,
types or scrolls, until the pointer has left. A machine with an older server sends no such script, so its
pages open only by their button.
While it is large its row is held like that of a full-screen viewer: a chat that goes on would scroll it
away, and with it what was typed.

### Page columns

Update pages and rendered Markdown tabs take the same splits
([`pageColumns/`](../../apps/web/src/components/pageColumns)), but not the clones: their text stays one
document in a narrow lane, and a `translate` moves each block to its column. Selection, focus, find and
screen readers so meet one text. CSS columns would jump by a line instead of scrolling, and would need
the whole of a virtualized file.

- Only a block that a split cuts has a copy, which is inert and has no ids. The original stands in the
  column of the pointer or the focus, so a link works in both parts. The copy shows the selection and
  find's marks through CSS highlights.
- What only holds blocks carries `data-columns-flow`, or it moves as one block. A heading that is no
  `h1` to `h6` carries `data-columns-heading`, and a line beside other blocks `data-columns-rule`.
- The scroll position is not where the first column begins. Jumps go through `scrollToElement` and saved
  places through `firstShown` and `showFirst`; `scrollIntoView` misses by up to a figure's height.
- A link to a heading first sends `REVEAL_EVENT` from its target, so the columns can scroll to it.
- The Markdown list does not render its rows anew for another width, so that comes from variables.

## Justified text

[`justifiedText/`](../../apps/web/src/components/chat/justifiedText) decides the line breaks of a
paragraph itself and writes them into the page React has drawn. That is safe only under these rules:

- A text node is replaced only where React sets the whole text of an element. Beside other nodes, and
  anywhere in a link, React keeps the node and would later remove one that is gone. `justifiedTree` puts
  such text in a `data-justify-text` span first. A component that renders text of its own beside elements
  needs that span too.
- A paragraph that React draws through a component has no `data-justify` mark and stays plain.
- What is ours carries `data-justify-part` or `data-justify-text`. The hyphen comes from the style sheet, so
  no text of the page holds it. Copying takes the marks out. Code that reads one text node as whole words
  meets halves of a divided word: use `textAcrossHyphen`.
- Both copies of a row at a column's seam have the same plan because the plan is kept by width and text.
  A plan that depended on anything else would put the copies out of line.
- While a width changes the text is plain, and is fitted once at rest.

## Figures

`packages/shared/src/figure.ts` reads a ` ```figure ` block and `figureDrawing.ts` with the other
`figure*.ts` files there draws it, all without app parts: other tools use them too.

- A figure is drawn anew for its width, never scaled. Everything the mouse can show has its place
  reserved, so the sheet keeps its height: a new line in the names needs its room in the still drawing.
- The sheet is white in dark themes. Its colors are fixed, not theme colors.
- `[data-citation-text]` stands for a figure in citations: its letters are a drawing. The block's text
  is what an agent gets, and what a citation finds again after a reload.
- Side by side is done with floats in `index.css`, because each block of a streamed answer is drawn on
  its own and nothing can be wrapped around two of them.
- The number counts every block, also a refused one, in the page (CSS counter) and in `figureProblems`.
  They must agree, or the agent mends the wrong figure.
- Agents get a short text for bars and lines, and `figure_guide` for the rest. A rule changed in `figure.ts`
  changes `FIGURE_GUIDE` too. Before you shorten either, run the `figures` cases of the `mcp-tool-use` eval:
  without the sentence on `html_preview`, agents draw their charts there again. For the same reason upstream's
  call for a chart in `orchestrationInstructions.ts` is left out while figures are on. Pi gets its text when its
  process starts, so there the setting counts from the next session.
- Phones and older apps show the block's text, so it must read as a table or a short list. A new setting
  must not take a line that a caption or a name of an older block can hold: old answers are read again.
- A block names a file, the client reads it with `projects.readFile` on the session's machine, under the
  access rules of the file viewer. Text that is not from a session of the user (a pull request, an issue)
  gets no machine, so it cannot name a file of theirs. The server does not read files, so it counts such a
  block as drawn; the agent hears of a bad file through "Ask to fix".
- Everything a block or a file can hold has a limit, and so has what is drawn from it: a noisy map would
  need megabytes of contour lines, so past a limit they are left out and the caption says so.
- Bins, boxes and contour lines are worked out from the given numbers. Nothing is smoothed or guessed.
- A map is one small image, not an element for each cell.

## Update pages

- Opening a page clears its mark on the server, so only a visible tab may do it. A page that changes in
  the background is opened when the reader comes back.
- What was read and how far is kept outside React: only the front tab of a pane is mounted.
- In the VS Code-like layout a page is in one place of a space: a tab of its own, or beside its chat. Open pages
  through `openUpdatePage` in `chatPaneActions.ts`, which also follows the setting for the click.
- A new link scheme of the app must pass three places, and is dropped without a word by the first two:
  the protocols in `packages/shared/src/markdownHast.ts`, `markdownUrlTransform.ts`, and the link in
  `ChatMarkdown.tsx`.

## Beside a chat

Update pages, side chats and a session's tools share the column at the right of their chat
([`pageColumn.logic.ts`](../../apps/web/src/pageColumn.logic.ts)). The columns are `pageColumns` in the pane
layout, by space and chat, and not tabs of a group.

- A page names itself, a side chat its thread (`sideChat`), and a tool a surface of `rightPanelStore`
  (`surfaceId`). `columnPaneTab` says what each would be as a tab of a group. A new kind of tab needs a field of
  its own in `savedPageColumn`: an older version drops a whole column with a tab it cannot read.
- `keepChatPages` runs after every change of the layout. It drops a tab here once it has one in a group, and the
  column once its chat has no tab. So a move out only adds the tab to a group, and a move in has to close that one.
  Page and side chat have one place in each space, a tool one at all, as its surface is shared. Only open
  places count: a workspace that comes back leaves a tool where it opened meanwhile.
- A side chat's tools are where it is: `keepChatPages` moves them between its own column and its parent's
  (`gatherSideChatTools`). Its update pages cannot stand there, so `leaveSidePages` makes them tabs first.
- Columns are by space, so a move inside one leaves them alone. Over its edge `carryColumn` takes along what
  stands beside a chat, before any window closes: one that is gone belongs to no space. What needs the window after
  the move asks `standingWindow`.
- Whether a tool is a preview is told by its surface alone. The `preview` field in the column only repeats it,
  and `settleTools` repeats it again for what was closed meanwhile. `previewId` is for pages and side chats. Keep
  a tab with `keepChatPaneTab`, wherever it stands.
- Which tool goes where is decided in `followPanelChangeInColumns` of the bridge below. It looks for the chat in
  front where the tool was asked for; without one, and from a tool that has a tab in a group, the groups take it.
- `isBehind` is the one answer to "chat or column?". Beside a side chat it says which of the two is in use, also
  when both have room, and the URL names that one: ask `paneTabInUse`, and `findTabPlace` for where a tab is. A tool of
  that side chat counts as the side chat there (`sideTabInUse`), or a key would act on the chat next to it. In a
  chat too narrow for both it says which one shows. Only the mounted chat knows that it is too narrow, so code
  outside React asks `isColumnCover` ([`columnCover.ts`](../../apps/web/src/columnCover.ts)).
- A key for "the tab in use" asks `isColumnInUse`, never `activeElement`: a desktop browser page is drawn in a layer
  outside its group, and `focusedPlace` finds its place.
- In such a chat the strip stays above the chat, whose room is less by the strip whichever tab shows, so a switch
  lays out nothing anew. The tab is not mounted behind the chat, and the chat stays mounted but inert below the
  tab, because its message box holds a draft.
- The column is drawn inside the chat's own element, so `contains` on a chat's root also finds what is in it
  (`data-chat-pages`, `data-column-chat`).
- A preview must not take work away: `keepChatPages` turns a previewed chat into a normal tab once something
  beside it is no preview. A key belongs to a side chat only while it is the shown tab (`isShown`).
- Before its first message a chat is a draft, whose tab does not name its thread. The column notes it in `draft`.
- A browser page stays in the main window. When its chat moves to another one, it becomes a tab of a group.
- The column takes the place of the chat's last column, and the chat's chosen number stays as it is. Code that
  writes that number while the column is beside the chat adds it back (`isBesidePage`).

## Tool tabs in the VS Code-like layout

The right panel's tools are tabs there, [beside their chat](#beside-a-chat) or in a group. A tool tab in the pane
layout only points at a surface by thread and id. `rightPanelStore` owns the surface: opening, deduplicating, reconciling and
closing it go through that store, in either layout.

[`toolTabBridge.ts`](../../apps/web/src/toolTabBridge.ts) is the only writer between the two. It
turns store changes into tabs, and writes the tabs on screen back as each thread's `isOpen` and
`activeSurfaceId`, so code that reads those still works. The traps:

- Opening a tool from new code means calling `rightPanelStore`. Adding a tab to the layout yourself
  gives a tab without a surface.
- `isOpen` is an answer here, not a request. Setting it by hand is undone by the next write-back.
- Close from code with `closePaneTabByUser`, and move focus with `showPaneTab` or `focusPane`.
  Changing the layout alone skips the close confirmations or leaves the URL on another thread.
- Several pages can be visible at once. Only the focused one may answer window-wide actions.
- A desktop page is drawn in a fixed layer outside its group, so hit tests, presses and moves do not
  reach the group by themselves.
- Each surface follows into the window that has its tab, so a panel change is applied once per
  window, and each window takes only the surfaces that are its own. Pages belong to the main window.

## Terminals without a chat

A server keeps terminals by thread id and never asks whether the thread exists. A terminal on a machine
that no chat owns uses that: its owner is the reserved id `MACHINE_TERMINALS_THREAD_ID` on that machine
([`machineTerminals.ts`](../../apps/web/src/machineTerminals.ts)). So it also works on older servers, and each
call is checked for `terminal:operate` on the machine it runs on. The traps:

- No thread is behind the id. Code that takes a tool tab's `threadRef` for a chat has to ask
  `isMachineTerminals` first: loading it, waiting for it, or closing tabs whose thread is missing.
  `paneTabThreadRef` answers null for such a tab.
- The URL names a chat, so such a tab keeps the last chat's URL and only sets `chatPaneFocus`.
- No project says where it started. The folder is saved in the surface (`cwd`), and its viewport opens a new
  shell there when the server has restarted.
- Several apps share the id on one machine, so terminal ids end in a random part.
- Agents cannot open terminals, on any machine: not supported for any provider. They run commands in their
  own session, under its permission mode; a terminal on another machine would pass that by.

## Terminal bars

A window of the VS Code-like layout has one terminal bar below its groups. The other layouts keep a drawer per
chat. Both are entries of [`terminalUiStateStore`](../../apps/web/src/terminalUiStateStore.ts): a drawer under
its chat, a bar under a reserved ref with its window's name ([`terminalBar.ts`](../../apps/web/src/terminalBar.ts)).

- Two chats both name their first terminal `term-1`. In a bar an entry's id is made of owner and id, and
  `owners` says whose it is. Turn it into a session with `drawerTerminalOf`; never compare terminal ids alone.
- Window ids change at each start, so a bar's name is `main`, `workspace:<id>`, or `window:<barId>` with the id
  saved in the layout. A bar whose window is gone gives its terminals to the one `barAfter` names.
- A drawer's terminals join a bar when their chat is open in a window (`moveDrawersToBars`). Until then they
  stay under the chat, which is also how the state of older versions and of the other layouts moves over.
- What opens a terminal for a chat asks `chatTerminalBar` or `placeInDrawer`, which take it out of the bar
  that has it: two viewports of one shell would each size it and both answer it.
- A viewport's key has its owner, id and folder. Anything else in it remounts the terminal on a tab change.
- The bar owns the terminal shortcuts in its window. A chat there registers none.

## Corners

Every box in the VS Code-like layout is a rectangle: `--roundness` in `index.css` is 0 there and 1
elsewhere, and all radius tokens multiply it in.

- Use the tokens (`rounded-md`, `rounded-icon`, `rounded-pill`). In plain CSS, multiply a length by `var(--roundness)`.
- `rounded-full` on an element is a pill or a bar and gets square, unless the element has a `size-*` class and is no
  button. Write `rounded-circle` for a circle that rule does not see, such as the send button.

## Font of the VS Code-like layout

The layout has its own default font and sizes (`appearanceFonts.ts`, mirrored in `index.css` and
`index.html`): Segoe UI, or the bundled Selawik where that is missing, at 15 and 13 px.

- The sizes are saved as 16 and 14 whether or not someone chose them, since older versions read them.
  `fontSizeInterfaceChosen` and `fontSizePromptChosen` say which it is. Read a size with
  `interfaceFontSize` or `promptFontSize`, never from the setting itself.
- Versions before 0.1.18-rev.1 noted no choice, only an entry in the settings for everywhere. That
  entry becomes the note once (`noteOlderSizeChoices`).
- The chat's own size works through the `chat-text` class: it scales the text sizes (`text-sm` and the
  rest) of everything inside by `--chat-text-scale`. Put it on whatever shows a message or a question.
  In plain CSS there, multiply a `rem` text size by `var(--text-scale, 1)`. Code keeps its pixel size.
- Neither font has a medium weight, and the browser would draw 500 as regular. `font-medium` is 600
  there through `--font-weight-medium`. A raw `font-weight: 500` misses that.
- Selawik has Latin letters only. `ascent-override` in `selawik.css` gives it Segoe UI's line box, so
  both lay out the same. The first page waits up to a second for it.

## Theme colors of tabs and the message box

A VS Code theme's tab, title bar and message box colors are in `workbench` of a theme, not in its color roles:
an older version refuses a whole theme over one role it does not know. `index.css` uses them only
under `[data-workbench-colors]`, so other themes keep their look. The tabs of the question box
(`data-composer-answer-tab`) use the same ones. A theme imported before the message
box had colors gets them when it is applied (`withComposerThemeColors`), so nobody imports again.

## Windows in the VS Code-like layout

[`chatPaneStore`](../../apps/web/src/chatPaneStore.ts) holds every window's groups, and a tab is in
one of them. [`paneWindows.ts`](../../apps/web/src/paneWindows.ts) opens and closes native windows to
match the store, so to open a window, change the store. The native window is a pop-out as described
below. The traps:

- The main window and the ones dragged out of it are one space, and so are a workspace's windows
  (`paneWindowSpace`). A chat has at most one tab in a space, so the same chat can be on screen in
  several windows. A tool has one tab at all. "The window of this thread" therefore has no answer
  without asking from where: `findPaneTabWindow` takes the window that asks, and
  `threadPopoutWindow` prefers the window in use, then the main one.
- What a chat owns once stays once. Its draft, sends and queue are shared by thread. A terminal is in
  one window's bar, as two would answer the shell, and a tool's app runs in one window
  (`onePlace.ts`), as two would call the tool twice. What is typed in one window must not open menus in the other: check `workingWindow()`.
- Every mounted chat of a thread runs its effects. One that writes to the server, speaks, opens
  something or shows a dialog must do so in one window: ask `isActingChat` (`threadToolHost.ts`).
- A workspace's own window has a session list and stays without tabs. Closing it keeps its tabs in
  `closedWorkspaces`; they never go to the main window. Workspace windows are saved apart from
  `windows`, so an older version reads past them.
- All windows share the app's one taskbar button. The owner tried a button for each workspace on Windows
  and on Linux and found them scattered. A workspace's window still has its own picture, set as it opens,
  which Windows shows beside its name in the button's list. The main page draws it, since the desktop
  process cannot draw.
- What a workspace holds goes by `workspaceMembership`, not by a project's key: `matchProjectsByName` also
  joins a copy without a repository, such as one whose folder is gone, by its name. The session list
  groups by the same rule, but leaves apart what the user separated. Entries keep their old form, which older versions read.
- A workspace's pins are entries of the workspace (`WorkspaceRecord.pins`), and a pin of the main window is
  the thread's own `pinnedAt`, which phones read. In a workspace's window `withWorkspacePin` puts the
  first in place of the second on the listed threads; code there that reads a shell from the store sees the
  main window's pin. Pin keys must stay plain: servers without pins refuse a whole settings update
  over an unknown `@item:` key.
- The tabs of the groups at the top edge are drawn into the title bar
  ([`ChatPaneTitleBar.tsx`](../../apps/web/src/components/ChatPaneTitleBar.tsx)), so they are not
  inside their `[data-chat-pane]`: find them by `[data-chat-pane-tab-bar="<group id>"]`. Their place
  counts from the window's right edge, so the session list moves none of them.
- While the session list is closed, the row beside its button also shows sessions that wait without a tab
  (`withoutTab` in [`tabFront.ts`](../../apps/web/src/tabFront.ts)). `readShownTabs` returns them, `pane.tabs`
  does not: ask `hasTab` before code takes a shown tab for an open one.
- The desktop app reserves 40 px for the system's window buttons in this layout and 52 px in the
  other one (`titleBarHeight` in `DesktopWindow.ts`), and hears of a change with the saved settings.
- A group's id names its window (`paneWindowId`). An action that takes a group needs no window, and
  one without a group has to say which window it means: the main one, or `paneWindowInUse()`.
- A dialog or toast is drawn once for all windows. What it opens goes through the router of the
  window it is in: `DialogWindow` provides it, and a toast asks `windowRouter(workingWindow())`.
- The URL is the main window's alone. So are `router.state`, `router.history` and `useLocation`: work
  that asks later whether the user has gone elsewhere uses `readRouterPlace`. A route to a chat that
  another window has shows it there and puts the URL back. The router inside another window opens
  chats in that window.
- Code that asks for "the current thread" uses `readRouterThread` or `useThreadRouteTarget`, never
  the route's parameters. In another window those name the main window's thread, and an action such
  as archive then hits the wrong chat.
- A dragged-out window that closes returns its tabs only if the user closed it. The desktop app says
  whether it is quitting, since windows then close one by one before this page unloads. It cannot
  answer once the main window is gone, so no answer counts as quitting (`isQuitting` in the preload).
- A drag's pointer events stay with the window it began in, so the target window comes from screen
  coordinates. Wayland does not give those. There a drop waits for the window the released pointer
  enters, and no window shows drop marks for a drag from another one.

## Notices under the bell

- Each window builds its notices from the state they are about, so one goes away with its cause. What is
  stored (`noticeStore.ts`) are the user's answers: matters seen, and dismissed notices with the matters
  they named. A notice names its matters in `FrameBarProvider`; it stays away while all of them are in
  dismissed notices.
- A matter whose name can come again (a machine, a check) must be ended with `endMatter` once it is over,
  or its next notice never shows. [`noticeWatch.ts`](../../apps/web/src/components/frameBar/noticeWatch.ts)
  does that, and watches for offline machines, once for the app and not per window.
- A notice with a dismissal of its own (host trouble, a manual update) stores no matter, as two memories
  of one answer would keep it away after its own has ended.

## Thread pop-out windows

The native layout can show a thread in a window of its own. A pop-out is an empty `about:blank` window that the main page draws into with a React portal
([`ThreadPopoutHost.tsx`](../../apps/web/src/components/ThreadPopoutHost.tsx)). It is not a second
client: the chat stays in the main page's React tree, so it shares that page's connections, atoms,
drafts and pending sends, and there is nothing to keep in sync between windows. The main window
shows a placeholder for a popped-out thread, so there a thread has one editor, one terminal view and
one panel. The windows of the VS Code-like layout can show one thread twice; see above.

A pop-out shows one thread's whole workspace: header, thread details, terminal and right panel.
`ChatView` has three cases. The main window's chat follows the route and takes app-wide actions. A
pop-out's chat is pinned to its thread and draws the same workspace. A side chat leaves its panels
to its parent. A pop-out's panel leaves out the tabs that hold another conversation; they stay
stored for the thread's return. Code that opens such a tab checks `isThreadPoppedOut()` first and
opens the conversation's own page instead, or the click shows nothing.

A link to a side chat that has its own window depends on where the click was, so
`resolveThreadOpenRoute` takes that origin and never guesses it from focus. From a pop-out the
side chat is the destination, and the pop-out's router raises its window. From the main window the
link still opens the parent with the side chat's tab. A clicked quote is not a route question:
only the thread's own window can show it, so `openAssistantCitation` gives the quote to that
window from either origin and leaves the clicking window where it is.

The app has one router, and its location is what the main window shows. A pop-out gets a router
whose `navigate` asks for a place to be shown: in the window of the thread it names, or else in
the main window, which comes to the front. Nothing a pop-out does on its own thread changes the
route, so its quote links are kept in `threadPopoutStore`, not in the URL.

It is desktop only. All of the app's code runs in the main page, and Chromium stops the frames,
timers and resize observers of a page that is covered, minimized or in a background tab, which
freezes every pop-out that page draws. The desktop main process turns background throttling off
for the main window while a pop-out is open. A browser has no such switch.

The code runs in one window and the nodes live in another, so:

- The pop-out's document makes its nodes with the main document's `createElement` and similar
  methods, so nodes that React or a library makes stay instances of the main window's `Element`, and
  `instanceof` checks keep working. Markup parsed from `innerHTML` and events do not: a key pressed
  in a pop-out is a `KeyboardEvent` of that window. Key routing uses `isElementOfAnyWindow()`.
  A shadow root can lose its class too: Chromium may collect its JavaScript object and recreate it
  as the pop-out's `ShadowRoot`. Check roots with `isShadowRootOfAnyWindow()`.
- The globals `window` and `document` are the main window's. Code a pop-out can show reads sizes,
  selection, focus and listeners from `useOwnerWindow()` or from an element's `ownerDocument`.
  A shortcut scope a pop-out registers passes its window as `view`.
- Two chats are mounted at once, each for a different checkout. A listener on the global `window`
  in code both can show makes a key in the main window act on the pop-out's thread. Listen on the
  owner window. A pop-out is not a background thread (`BackgroundThreadContext`): it is in the
  front of its own window.
- State that was one-per-app is one-per-window where a window acts on it: thread find, area focus
  (`workspaceFocus`) and the preview action bus.
- Every portal mounts in `usePortalContainer()`. The `components/ui` popups already do. A bare
  `createPortal(…, document.body)` opens in the main window.
- Toasts draw in the last active window if that window also holds any anchor. Root dialogs
  use `DialogWindow` to stay in the window that opened them and cancel when it closes.
  Each window hosts its own confirmation queue. A terminal close passes its window explicitly
  because focus can move while the app reads settings.
- `openThreadPopout` loads `ChatView` before it lists the window, and the host mounts it without
  `Suspense`. React can delay committing a suspended tree, and
  Tiptap destroys an editor that is not committed right after its first render. A lazy chat
  crashed the composer on the first pop-out of each launch.
- A desktop-hosted browser page is a webview in the main document, and Electron destroys a
  webview that moves. `BrowserSurfaceSlot` does not present it in a pop-out; it offers the way
  back instead.

## React Compiler

The compiler memoizes a component or hook only when it can prove the code follows React's rules.
Anything it can't prove, such as reading a ref during render or calling `setState` from an effect,
makes it skip the whole function without a build error. Lint reports each skip as a
`react(...)` warning with the note "React Compiler skipped optimizing this component or hook".

Every file under `apps/web/src` must compile. Lint makes those rules errors there, and
`t3code/no-manual-memo` rejects `useMemo` and `useCallback`, which the compiler makes redundant;
no upstream rule bans them outright. It also rejects `"use memo"`. The compiler withholds a cache
scope when a value reaches plain function calls on both sides of a hook call. A `"use memo"`
helper forces one, but hides the ordering problem. Fix the order instead: plain uses of a value go
before the hook, or the helper is inlined. A `use*` helper that calls no hook is compiled as a
plain function and caches nothing, so a derived-value helper reads its source hook itself instead
of taking the value as an argument. `t3code/no-hookless-use-function` rejects a `use*` function
that calls no hook. Lint misses some bailouts, notably `try` with `finally` and
`throw` inside `try`, so [`reactCompilerCoverage.test.ts`](../../apps/web/src/reactCompilerCoverage.test.ts)
compiles every file and fails on any skip. Async handlers rarely need `try`: an
atom command settles into a result, so cleanup can follow the `await`. `useStableCallback` still
marks handlers that leave a large component, as described above.

## The settings window

Settings run in a page of their own: a second Electron window with its own web contents, or a second
browser tab. It does not depend on the main window, which can reload, sleep or hide.

- [`openSettings.ts`](../../apps/web/src/settingsWindow/openSettings.ts) wraps `router.navigate`, so
  every link to `/settings/...` still works and opens the window. Do not open it another way.
- The app link `t3code://app/settings/<name>` takes the names of the former pages, listed in
  [`oldLinks.ts`](../../apps/web/src/settingsWindow/oldLinks.ts). The VS Code extension sends
  `connections`, so keep that name. Any page or program can send such a link: `readSettingsAppLink`
  takes over the name only, and an unknown one opens settings at their start.
- The page starts only what settings need. A service that must run once per app, such as alerts or
  drafts, goes into `startMainWindowServices` in `appInit.tsx`.
- Two pages now hold copies of the same data. What one of them saves must reach the other: see
  [`otherWindows.ts`](../../apps/web/src/lib/otherWindows.ts). To act in the main window, ask it
  through [`mainWindow.ts`](../../apps/web/src/settingsWindow/mainWindow.ts).
- `window.close()` destroys an Electron window without its `close` event, and with it the question
  about unsaved edits. Use `desktopBridge.closeSettingsWindow`, and report edits that closing would
  lose to [`unsavedEdits.ts`](../../apps/web/src/settingsWindow/unsavedEdits.ts).

- The desktop app prepares the next window: hidden, 20 seconds after the start and again after each
  close ([`AppPageWindow.ts`](../../apps/desktop/src/window/AppPageWindow.ts)). A closed window is
  always destroyed and never reused, so nothing of the last visit has to be undone. Computers with
  little memory get none (`canPrepareWindows`).
- A page nobody has seen yet (`hasBeenShown` in
  [`ownWindowPage.ts`](../../apps/web/src/ownWindowPage.ts)) talks to its own server only. What asks
  other machines, retries or may show a question waits for the first look.
- A prepared window is shown when its page calls `ownPageReady`, or after 250 ms. It is not an open
  window: check `waitingWindows` where windows are counted or asked. It goes with the main window,
  or the app would not end.
- While a page loads, `index.html` draws the window's frame instead of the splash.

## The limits table

Usage → Limits shows one line per account ([`limitsWindow`](../../apps/web/src/limitsWindow), named
for a window that is gone).

- Numbers, names, grouping and order come from `packages/shared/src/usageLimits.ts`. Never compute
  them in the table.
- Renaming an account always saves the name shared by all machines, and sends each machine only the
  name. A server without `providerInstanceRename` gets nothing: it would replace the whole account,
  and bring back a removed one. The card of the account says where the old name stays.

## The tray window

The small window at the tray icon ([`trayWindow`](../../apps/web/src/trayWindow) and
[`TrayWindow.ts`](../../apps/desktop/src/window/TrayWindow.ts)) is one hidden page that is shown and
hidden, unlike the settings window, so it is there at the click.

- Its page never connects to a server, so looking at it starts and wakes nothing. `bootstrap.ts` loads
  it instead of `main.tsx`: no router and none of the app's services. What it shows, the main window's
  page writes to local storage ([`startTrayData.ts`](../../apps/web/src/trayWindow/startTrayData.ts));
  that page lives on while its window is hidden.
- The page takes its data once per opening (`opened` in `TrayWindowState`), so nothing moves under the
  pointer. What came meanwhile shows the next time.
- A click on the icon first takes the focus from the window, which closes it, and only then arrives.
  `toggle` knows such a click by where the pointer was at the blur. Without that, a second click would
  open the window again.
- Only Windows says where the icon is. On Wayland no app can place a window, so there the menu is all,
  and it must be able to do everything.
- A window that nobody sees still keeps the app running. It goes with the main window (`discard`).
- The icon and its menu get their pictures from the main window's page (`setTrayMark`). When that page
  goes, the icon turns gray; an old number would be a lie.
- Agents cannot open it or change its pins: not supported for any provider.
