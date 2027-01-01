# Messages and context

Use the composer to send prompts, attach files, reference threads or pull requests, invoke skills, and steer or queue follow-ups.

## Limits and large pastes

- **Message length**: Up to 120,000 characters.
- **Large pastes**: Pasting 32 KiB+ of text (or any paste that would exceed the message limit) turns it into a text-file attachment so it doesn't bloat the prompt. Use `Cmd+Shift+V` (Apple) or `Ctrl+Shift+V` (Windows/Linux) to paste inline instead.

## Formatting

The composer renders Markdown live as you type and reveals raw markers when your cursor enters styled text. The agent receives the exact Markdown you typed. A web address is a link as soon as you type past it or paste it. Paste one over marked words to make those words the link. A link shows as its words: click it to open the page or file, or `Ctrl`+click (macOS: `Cmd`+click) to edit it.

- In the [VS Code-like layout](./appearance.md#layout), a row of buttons on top of the message box does the same, and holds the attach button. What does not fit is in **…**. **List assist**, the lines with an arrow beside the lists, decides whether a new line in a list starts the next item. Hide the row in **Settings → Sessions → Sending messages → Formatting buttons**.
- Disable live styling, list continuation and nesting, and wrapping of selected text in **Settings → Sessions → Sending messages → Format as you type**.
- Standard Markdown triggers (`- `, `1. `, `- [ ] `, `> `, `# `, `---`, and ` ``` ` + Enter) create lists, quotes, headings, rules, and code blocks.
- Numbered lists on web and desktop close their gaps when you take an item or its number out. One undo gives the old numbers back and keeps your edit. Right-click a list to continue the one above, start again at 1, or start at another number; in a browser, right-click the number itself. A line right after a list stands close to it; leave a line empty for a gap.
- In lists/quotes, `Shift+Enter` continues (or exits on an empty line), and `Tab` / `Shift+Tab` indents or outdents.
- On web and desktop, drag the top edge of the message box to make it taller. It keeps that height; double-click the edge to fit it to the text again. In the VS Code-like layout, pulling the terminal up makes a tall message box lower, down to one line.
- On web and desktop, the button at the top right of a code block turns its line wrap off and on.
- In code blocks, `Enter` keeps indentation, `Tab` / `Shift+Tab` indents selected lines, and closing ` ``` ` + Enter (or two blank lines) exits the block.

### Tables

On web and desktop, **Table** in the row of buttons puts in a table of three columns and two rows. Pasting a table from a web page, a spreadsheet or Markdown makes one too, and so does `Shift+Enter` (or `Enter`, where that starts a new line) behind the line of dashes of a typed one. Plain text with tabs becomes a table only when it does not look like code.

- `Tab` and `Shift+Tab` go from cell to cell. `Tab` in the last cell adds a row.
- `Enter` starts a new line inside the cell. With several cells marked it goes into the first one. `Ctrl+Enter` (macOS: `Cmd+Enter`) sends the message.
- The arrow keys leave the table at its edges. `Up` in the first row makes a line above a table that starts the message.
- While the cursor is in the table, the strips with **+** add a column or a row. Right-click a cell to add rows and columns in other places, or to remove a row, a column or the table.
- Cells hold one paragraph with bold, italic, code, links, `@` names, images and quotes, but no lists or code blocks.

## Attach files

Attach up to **100 files** per message:

- **Images**: Up to 10 MiB each, 80 MiB total per message. HEIC/HEIF photos are converted to JPEG, and oversized photos are resized automatically.
- **Other files (including videos)**: Up to 50 MiB each (subject to environment limits). On web and desktop, you can attach files up to 2 GiB each on this computer or over a direct LAN or Tailscale connection. Video attachments pass a file path. Only [Antigravity](./providers-antigravity.md#skills-and-attachments) sends supported videos natively to Gemini models.

Files upload to the environment's machine as soon as you attach them, and all uploads must finish before sending. Provider and model limits still apply.

- **Web and desktop**: Drag, paste, or pick files. Reloading before an upload finishes requires re-attaching.
- **Describe an image**: On web and desktop, mark words in your message, then paste, drop, or attach an image. The words become its label, and the agent reads them. Turn on **Settings → Sessions → Sending messages → Describe new pictures** to be asked for the words each time you add one. Click the words of the label to change them right there; `Enter` or `Escape` leaves them. Click its number or its pencil, or double-click the label, to see the image, change the words in a larger field, replace the image, or remove it; words you wrote stay in the text. To replace an image, you can also mark its label and paste another one. You can type the words while the image is still being prepared. In the words, `@` names a file, session, project, model or another image, and a pasted image joins the message and is named, such as `picture 3`. A label is one line of plain text of up to 4,000 characters, so these names are words there and not links. The phone apps read labels of up to 512 characters; a longer one shows there as an image that is not available, or as raw text.
- **Speak of the same image again**: On web and desktop, type `@` where its label should go and pick the image, such as `@1` for picture 1. You can also right-click its small picture and choose **Name it here in the text**, or click its number in the VS Code-like layout. If you marked words first, the last two turn them into the label. The same right-click menu changes the description, replaces the image everywhere the text or the comment on a quote names it, or copies it.
- **Mobile**: Pick files, share into T3 Code via the system share sheet, or drag images in Android split screen.

In the desktop app, when the thread's environment runs on this computer, drag a
folder onto the composer or choose **Folder…** from the attach button to add its
path. Nothing is uploaded, so there is no size limit; the agent reads the folder
in place.

See [images and videos](#images-and-videos-in-messages) for previewing and saving media.

## Send while the agent is working

Choose your default follow-up behavior in **Settings → Sessions → Sending messages → Your next message**:

- **Queue**: Holds the message on the server for the next turn.
- **Steer**: Injects the message into the running turn (when supported by the agent).

Shortcuts while a turn is running:

- **Opposite action**: `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) uses the non-default action. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`. On mobile, long-press the send button or use `Cmd/Ctrl+Return` on a hardware keyboard.
- **Send oldest queued message now**: `Ctrl+Enter` sends the first queued message immediately outside the terminal and other text inputs (including while typing in the composer on macOS, or when the composer is empty on Windows/Linux). `Cmd+Shift+Enter` (macOS) or `Ctrl+Shift+Enter` (Windows/Linux) works from anywhere outside the terminal, including while typing in the composer. Remap `thread.steerQueuedMessage` in **Settings → Keyboard → All shortcuts**.

- **Edit most recently queued message**: `Option+Up` (macOS) or `Alt+Up` (Windows/Linux) at the start of the composer (`thread.editQueuedMessage`).

Slash commands (such as `/compact` or `/context`) wait for the current turn to finish rather than steering into it. [Goal](#goals) commands are the exception.

## Queue messages offline on mobile

Mobile keeps local copies of draft attachments so you can preview them and queue messages offline. Uploads resume on reconnect, and drafts/queued messages survive app restarts and T3 Connect sign-out (restored when signing back into the same account).

## Custom models and defaults

- **Remembered defaults**: T3 Code remembers your last provider, model, and options for new threads. A project's configured model overrides this. Leaving reasoning level or service tier unset uses the provider's default.
- **Custom models**: Open the agent in **Settings → Agents / Providers → Accounts and models** and choose **Add a model by name** (web and desktop; not supported for Antigravity, which uses its account catalog).
- **Rename a built-in model across all clients**: Add an entry in the server's `userdata/settings.json`:

```json
{
  "providerInstances": {
    "codex": {
      "driver": "codex",
      "config": { "customModels": [{ "slug": "gpt-5.5", "name": "Team GPT" }] }
    }
  }
}
```

## Quote a message

- **Web and desktop**: Select text in an assistant message, one of your own messages, an HTML preview in the chat or an expanded proposed plan and click **Cite** in the toolbar next to the selection. In the [VS Code-like layout](./appearance.md#layout), right-click the selection instead. The label shows the first quoted words in gray, then your comment. Click the comment to change it right there, or click the pencil, double-click the label or `Ctrl`+click (macOS: `Cmd`+click) the gray words to open its box; click the gray words to jump back to the source. A comment with formatting or images is changed only in the box. In the VS Code-like layout the label looks like one of source code: a click opens the box of its comment, `Ctrl`+click (macOS: `Cmd`+click) goes to the source, a speech bubble in place of the quote mark says that it has a comment, and resting the mouse on it shows the quote and the comment. The comment takes the same formatting, lists, `@` names and pasted images or files as your message, and its images count among those of the message. Drag its corner to resize it; this computer remembers the size, and a double-click on the corner brings the standard size back.
- **Mobile**: Long-press an assistant response or proposed plan, select text, and tap **Cite**. In an HTML preview in the chat, select text and tap the **Cite** button that appears. Tap a quote chip to edit its comment, remove it, or jump to the source.

Words of a file or an [update page](./appearance.md) are cited the same way: **Cite** opens the same box at the words, also for a rendered Markdown file, source code and a PDF. Press `Enter` to cite them with or without a comment; **Cancel** leaves your message as it was. The label names the file and its lines, or the page and its section. A click on it opens the box again, `Ctrl`+click (macOS: `Cmd`+click) opens the source at the words. The sent message shows the comment below the cited words. Where the chat of a page or file is not open, the citation goes into its unsent message, and the box has no **Send** and takes no images.

To cite in another session, choose **Copy as citation** below **Cite** on the web and desktop and paste it there: it becomes the same label, and your message here stays as it is. It works wherever you can cite or quote, also for files, PDFs, figures and update pages. Other programs paste the words themselves.

Quoted text and comments count toward the message length limit and are preserved across copy/paste and [stashed prompts](#prompt-stash).

## Recall a sent prompt

On web and desktop, press `ArrowUp` in an empty composer to recall earlier prompts in the thread. Older prompts load as you reach them. Press `ArrowDown` to move forward. Recall restores prompt text along with thread and machine mentions. Editing a recalled prompt turns it into a normal draft.

## Suggested next prompt

After a turn completes, the empty composer shows a predicted next message (tab complete) for providers that support it. It is on by default. Turn it off in **Settings → Sessions → Sending messages → Suggest your next message** (web and desktop). Choose **⋯** there to make it different on some machines.

- Press `Tab` or `Right Arrow` to accept or `Escape` to dismiss. On mobile, type a space in the empty composer to accept.
- Each suggestion uses one cached request against your plan's usage. Predictions never run tools.
- Open threads may need a restart to pick up a change to the setting. Codex needs CLI version 0.165+ (update it in **Settings → Agents / Providers → Accounts and models**).

## Edit an earlier prompt

On web and desktop, select **Edit from here** under a sent message to rewind the conversation to before that message and return it to the composer:

- **Revert and keep changes**: Rewinds the conversation only.
- **Revert files too**: Restores workspace files to the checkpoint before that message (including your own edits). Only available for worktree threads when no other thread or active session shares that directory.

Rewinding removes later messages from the active thread and provider history (requires provider rewind support), but cannot undo external actions or separate provider memory.

## Drafts and sending at a time

In the VS Code-like layout, a message can wait on its session. The agent does not see it until it is sent.

- **Send and close the tab** (`Alt+Enter`) is behind the arrow right of **Send**. The session goes on working and stays in the list.
- Select the arrow right of **Send**, then **Save as draft** (`Cmd+S` or `Ctrl+S`) or **Send at a time…**. Both are also in the command palette.
- Drafts stand in a bar above the message box, on every computer connected to the session. Open it to send a draft now, edit it, set a time or remove it.
- **Edit** takes the draft, and its time, off the list and into the message box. Save it again to put it back.
- A timed message goes out like any other message: it waits behind a running turn. If T3 Code was not running at that time, it goes out when T3 Code is back.
- If a draft could not be sent, it stays in the bar with the reason and without its time.
- `/fork`, `/side`, `/btw` and `/usage-limits` cannot be saved.

## Unsent text on your other computers

What you type in a session's message box, with its pictures and files, also appears in the box on your other computers, about a second after you pause. It is kept on the session's machine, and sending or deleting it empties the other boxes too.

- A box where you typed something else is never replaced. A line above it says there is other unsent text; click it to read that text beside yours. **Use both** adds it below yours and writes what both start with only once, **Use the other** moves your own text to the drafts first, and **Keep mine** shows yours on the other computers.
- A new session before its first message, an edited queued message and the mobile apps keep their text to themselves.

## Prompt stash

In other layouts, and in a new session before its first message, press `Cmd+S` (macOS) or `Ctrl+S` (Windows/Linux) to stash the current draft and its attachments (wait for uploads to finish first). Press the same shortcut in an empty composer to restore the stash (or open the stash menu if you have multiple).

- Holds up to 100 prompts in browser storage; stashes are never auto-deleted.
- Stashes with uploaded files must be restored in their original environment. Uploads expire after 24 hours; use **Attach again** or remove expired files before sending.

## Read replies aloud

Choose a speech provider in **Settings → Voice and capture → Read aloud**, then use **Read aloud**
beside a completed assistant reply. Select it again to stop playback. Leaving the
thread stops it; on mobile, screens opened over the thread, such as a file preview, keep it
reading. Code blocks are skipped by default.

The paragraph and the word being read are highlighted, and the thread scrolls along until
you scroll away. ElevenLabs reports when each word is spoken. For Grok TTS, OpenRouter and local
models, the highlighted word is an estimate unless you download **Word timing** (about 200 MB) in
**Settings → Voice and capture → Read aloud**. With it, your environment lines the reply's words up with the
audio, and reading picked up at a word starts right on it rather than at its sentence. Words not
written in the Latin alphabet are still estimated.

While a reply is read, a small player above the composer pauses, stops, and changes the speed,
and brings you back to the word being read after you scroll away. Click or tap any word in the
reply to continue reading from it. You can also select text in a reply and choose **Read from
here**.

System voices run on your device. Grok TTS, OpenRouter, and ElevenLabs send the reply text
through your selected environment and use API billing. They share the API keys saved for dictation. Choose a model and
voice, then use the preview to try it. For OpenRouter, you can choose **Sign in with OpenRouter**
instead of pasting a key: OpenRouter creates a key for your environment after you approve it. If
your environment isn't reachable over HTTPS or on this computer, OpenRouter shows a code to paste
back into T3 Code instead.

**Local model** reads replies on your selected environment, so the text never leaves it.
Download a model once from the same settings page. After a T3 Code update, the first playback
may need an internet connection to update the speech engine. It reuses your downloaded models.
The list starts filtered to your language, so clear the filter to see every model.
Kokoro (about 220 MB) is the default, with natural English voices plus Spanish, French, Hindi,
Italian, and Portuguese. Qwen3-TTS 1.7B (about 2.8 GB) sounds the most natural and reads numbers
and units best in ten languages, but needs a GPU and about 7 GB of memory; Qwen3-TTS 0.6B (about
2 GB) is close behind and lighter. Tiny models such as Kale TTS, Piper, Kitten TTS Mini, and
Pocket TTS stay fast without a GPU, while the largest need a GPU and several gigabytes of memory.
Models with recorded voices imitate speakers from LibriTTS-R audiobook recordings. A few models
are licensed for non-commercial use only, and their descriptions say so. Like dictation models,
they reuse a copy already in the Hugging Face cache, and on web or desktop you can paste the path
of a copy elsewhere and choose **Use existing**. Local models use the GPU through Metal on Apple silicon Macs and Vulkan on Windows
and Linux, and run on macOS, Windows, and Linux with glibc 2.28 or newer.

On mobile, **Background playback** allows speech to continue while the app is in the background.

## Voice input

Dictate into the composer with the microphone button or `mod+shift+d` (web and desktop). Audio stays on-device or goes only to an environment/provider you explicitly choose in **Settings → Voice and capture → Dictation**. See [Voice input](./voice-input.md) for setup, mobile dictation, and microphone priority.

## Work in the background

In the VS Code-like layout, a bar on the message box shows the subagents and background commands the agent waits for. Click it to see the list, open a subagent, read a command's output, or choose **Stop**.

## Queued messages

Queued messages appear at the end of the thread (web/desktop) or above the composer (mobile). From a queued message you can:

- **Send now**: Injects it immediately into a running turn (or moves a slash command to the front of the queue).
- **Edit**: Opens the message and its attachments in the composer without losing your existing draft.
- **Remove**: Cancels the queued message.
- **Move**: On web and desktop, drag the six dots at the start of the row, or focus them and press the up or down arrow key. A message that is being edited has no dots and stays where it is.

On web and desktop, a small picture after the number shows who wrote the message: a person, or a robot for agents, automations and T3 Code.

With two or more messages waiting, **Send all** at the top of the queue sends them together as one message, in the order of the queue: into the running turn, or as a new turn when the agent is idle. When both you and agents have messages there, the menu of the arrow beside it also offers **Send mine** and **Send agents'**. The agent and the chat show who wrote which part. A message you are editing stays in the queue, and so do commands and skills, messages sent for later, guests' messages, answers to questions, and messages that start a fresh session or ask for a result. The command palette has the same choices, and you can give `thread.sendQueuedMessages` a shortcut in **Settings → Keyboard → All shortcuts**. If the messages are too long or have too many files for one message, nothing is sent.

The same menu says how the queue goes out by itself, **When the agent is ready**:

- **One by one**: Each of your messages gets its own turn. This is the standard.
- **Mine as one**: All your waiting messages go out as one. Agents' messages keep their own turn.
- **All as one**: Your messages, agents' messages, subagents' results and T3 Code's notices go out as one, and each part says who wrote it.

Until the agent is ready, every message stays on its own in the queue, to edit, move, remove or send. The order stays as in the queue. A command, a guest's message, an answer to a question, and a message for another model, for a fresh session or with a result to return still go on their own, and what stands behind them follows in the next turn. A message you are editing and messages sent for later wait as before. What does not fit one message follows in the next turn. If the turn ends before the agent gets it, such as at a usage limit or a server restart, the messages are back in the queue, each on its own. The choice holds for all sessions and is also in **Settings → Sessions → Sending messages → When the agent is ready**. **All as one** takes agents' messages along even when **Combine waiting messages** is off. A machine with a value of its own in Settings keeps it; choosing in a session there changes only that machine. On a server from before this setting, the menu has only the lines that send now.

While you edit a queued message it is not sent, even when the agent finishes, and your own messages after it wait too, so their order holds. Agents' messages go on. The queue continues when you save, cancel, send or remove the message, also from another window or device. If a window was closed in the middle of an edit, open the session there again to finish it, or choose **Stop editing** on the message to let it go out as it was. This needs a server of the same version; with an older one, a message can still go out while you edit it.

In the VS Code-like layout, **Stop**, the **×** of a queued message and other buttons that stop, remove, delete or clear at once (a draft, a stashed prompt, a goal, a pasted key, pending review comments, devices, powering off an open device, a failed clone, browser cookies) need a second click within four seconds; the first one only asks. To act with one click, turn off **Settings → Sessions → Sending messages → Stop and remove need a second click**.

Stop ends only the agent's own turn. Subagents and other work it still waits for go on, and the line above the composer says how many, with **Stop them too**; their results still reach the thread. Claude ends its own subagents with its turn.

If you stop the agent or the server restarts, queued messages pause in order. Click **Resume** in an empty composer (or send a new message) to continue. When the provider supports native continuation, **Resume** continues without sending a new prompt.

When an agent in another thread messages an idle thread, the message waits in the queue, which shows until when. Only a message its sender marks as urgent starts the thread at once, and so does a message to a subagent. A thread that is already working gets every message right away. To let ordinary messages start an idle thread again, turn off **Settings → Sessions → Sending messages → Hold agents' ordinary messages**; messages sent for later still wait. After 5 minutes the agent gets everything that came in as one turn. If another agent, an automation, or a subagent result starts the thread sooner, the waiting messages join that turn. After a message from you, they follow in a turn of their own. This works the same when batching queued messages is off, and these messages do not pause when the server restarts. Settling the thread removes messages sent for later; an ordinary one still arrives at its time and reopens the thread. Archiving removes both. Change the wait in **Settings → Sessions → Sending messages → Hold messages that can wait**.

In the VS Code-like layout, turns that only agents started, one after the other, become one gray box in the chat: **Agents at work**, with the number of messages, the last sentence and the time. Click it to open or close it. Your own messages and their answers, questions, errors, a turn that still runs and the last answer stay outside the box. Search and links open the box when what they lead to is in it.

## Commands and skills

Type `/` for commands or `$` for skills from the selected environment and provider.

Type `:skill-name` to use the same skill picker as a text expander on web, desktop, or mobile. Choosing a local skill inserts its instructions into your draft, without the YAML metadata. Edit or remove the text before sending; the skill file stays available for reuse. Unreadable or truncated files leave your draft unchanged. Remote-only skills still use `$` invocation.

- Skills also appear in the `/` menu unless you disable **Settings → Sessions → Sending messages → Skills in the / menu**.
- Provider commands must start the message. `/model` and `$` skills work on any line.
- `/fork` opens a new thread with the conversation through the last completed agent reply.
- `/compact` reduces context usage when supported by the provider.
- `/clear` starts a fresh provider session in the same thread (earlier messages and diffs stay visible above a **New session** divider).
- After adding or changing skills, plugins, or MCP servers, run **Restart agent session** from the command palette so your next message picks up the new config.
- To view reported context usage in the Native layout, right-click the thread details card and turn on **Context window**. For automatic idle compaction on Claude, see [compact long conversations](./providers-claude.md#compact-long-conversations).

## Goals

With Codex, Claude, and OpenCode 2.2.5+, send `/goal <criteria>` (for example, `/goal all tests in packages/api pass`) so the agent keeps working across turns until the goal is met.

- `/goal` shows the current goal; `/goal clear` removes it.
- Codex and OpenCode support `/goal pause` and `/goal resume` (stopping pauses the goal).
- On Claude, stopping ends the current turn but keeps the goal active for your next message.
- Sending a new goal or `/goal resume` while working interrupts the current turn unless queued; `/goal clear` and `/goal pause` interrupt only when the agent is actively working on the goal.

## Context in your message

Attached context—files, terminal excerpts, diff/file review comments, preview annotations, pull requests, and threads—appears as inline chips at your cursor. Click a chip to inspect or open its source; copy/paste and [Prompt stash](#prompt-stash) preserve chips across drafts.

- **Pull requests (`#`)**: On web and desktop, type `#` to browse recent PRs in the current repository (linked PRs appear first), type digits to match by number, or type a word to search by text.
- **Threads (`@`)**: Type `@` and part of a thread title to reference a thread on the same server (or on a linked machine when Linked environments is enabled). You can also drag threads from the sidebar onto the composer, or paste a copied thread link. The prompt carries only a reference—the agent reads the thread on demand. Dropping a thread from an unlinked environment attaches a snapshot transcript file instead.
- **Projects (`@`)**: Type `@` and part of a project name to insert its folder path. Projects on the thread's machine come first, even outside the current workspace. Those of your other connected machines follow with the machine's name, and the agent gets the machine and the path. This references the project folder without changing the thread's workspace; the agent's file access permissions still apply.
- **Models (`@`)**: Type `@` and part of a model or provider name (e.g. `@opus` or `@opus:opencode`) to reference a model in your prompt (such as for delegation) without changing the thread's model.
- **Narrow the `@` list**: The row on top of the list shows only **Files**, **Sessions**, **Projects** or **Models**. While the list is open, `Left` and `Right` go through that row and `Up` and `Down` through the list; `Esc` closes it and gives the arrows back to the text. Typing does the same: `@:file`, `@:session`, `@:project` or `@:model`, a space, then what you look for. `@:` lists the filters.
- **Files of another machine (`@`)**: On web and desktop, choose the machine at the right end of that row, or type `@:file{` and pick it. The list then searches the folder of the same project on that machine. See [below](#files-of-another-machine).
- **Images vs. files**: Images keep a thumbnail shelf above the composer plus optional inline chips; files live only as inline chips (deleting the last chip removes the file).
- **Cut and delete**: On web and desktop, an image goes when you cut or delete its chip. Images without a chip go when you select everything first, such as with `Ctrl+A`. Undo brings them back, also after a click on an image's **×**, and pasting a cut draft elsewhere brings its images and files along. Files, videos and links go with the text you mark. To keep some of these instead, change **Settings → Sessions → Sending messages → Cut and delete take attachments along**, for all of them or for each kind. An image then stays above the message box; a file, video or link stays in the text until you delete it on its own.

### Files of another machine

The chip names the file and its machine. When you send the message, T3 Code copies the file as it is then, and tells the agent the machine and the full path. The copy is an attachment, so changing it does not change the original.

- A folder, or a file over the attachment limit (50 MB, or less if this chat's server allows less), is not copied. The chip says **path only**, and the agent gets only the machine and the path.
- The machine must be connected when you send. Otherwise T3 Code says so and the message stays in the box. A message [saved as a draft](#drafts-and-sending-at-a-time) takes its copy when you save it.
- Your connection to that machine must be allowed to read its files, as for opening them in the file list.

## Attached files

Select any file chip in a draft or sent message to preview it (syntax-highlighted code/JSON, rendered/raw Markdown/HTML/CSV/TSV, audio playback, and ZIP folder browsing). Select **Load anyway** when a remote attachment exceeds the preview download limit.

When a preview asks for a file password, enter it and select **Unlock**. T3 Code uses the password on your device. Web and desktop can unlock supported PDF, ZIP, Office, and OpenDocument files. The mobile app can unlock ZIP attachments, and Android can unlock PDFs. Ebooks protected by DRM need a compatible reader.

## Images and videos in messages

Select an image or video attachment or link to preview it.

In the VS Code-like layout, several images in a sent message stand in one numbered row, and each image's name in the text has the same number. Scroll the row with a trackpad, with `Shift` and the mouse wheel, or by its scrollbar; the arrow keys move from one image to the next.

- **Web and desktop**: Right-click media to save it or copy its path/URL. In a conversation, choose **Cite** on an image to put it into your next message and describe it, or **Add to chat** on a video.
- **Desktop**: Right-click media or any file link and choose **Copy file** to paste the file itself into Finder, Explorer, or another app. A file on a remote environment is downloaded first. On Linux with Wayland, return to T3 Code if you switched away during the download; the copy finishes then.
- **Web and desktop**: Right-click media or an HTML or PDF link to [open it in another browser](./browser.md#open-in-another-browser).
- **Mobile**: Long-press a thumbnail and choose **Save or share**.

File links point to the file on the environment's machine, so moving or deleting the original breaks the preview—save a copy if you need to keep it.

## Files outside the workspace

A file outside the workspace, opened from an agent's link or from [the file list](./diffs.md#workspace-files), is read-only until you select **Edit**. External HTML files cannot load neighboring scripts, styles, or images.

## HTML and PDF files in the file viewer

On web and desktop, HTML and PDF files open rendered (HTML previews are sandboxed from your T3 Code session; line-specific HTML links open source view). On mobile, PDFs open in the native iOS viewer or an installed Android viewer.

To cite a rendered Markdown file, mark the words and select **Cite**, press `alt+k`, or right-click them and choose **Cite**. Each opens the box for a [comment](#quote-a-message). The right-click menu is also there in a PDF and in source code that is only for reading. The citation holds the lines of the file they come from, or only the words where the lines are not certain. A file over 1 MB can be cited only in its source view.

To cite a PDF, mark the words and select **Cite**, or press `alt+k`. When the LaTeX source lies near the PDF (its folder, or above it up to the project; for an attached PDF, the project of the session), the citation points to the lines in the `.tex` file and names the marked words. Otherwise it holds the words and their page.
