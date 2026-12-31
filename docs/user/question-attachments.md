# Answering an agent's questions

An agent asks in a card above the message box. There are two kinds:

- **It waits for you**: The agent stops until you answer, for example before it deletes something.
- **It keeps working**: The card says what the agent assumes until you answer. Your answer can come at any time, also after a restart, and reaches the agent as a message. With several questions, each shows its own assumption. **Dismiss** the card to leave the assumption as it is; the agent isn't told, and goes on calling it an assumption.

On web and desktop, an answer to a card that keeps working goes the way your messages go, as set in **Settings → Sessions → Sending messages**. When they are queued, the answer waits in the queue above the message box until the agent's turn ends, and the card's place in the chat says so. `Ctrl+Enter` (`⌘+Enter` on a Mac), or a click with that key held, sends it the other way this once; the hint at **Submit** says which is which. Some agents take nothing while they work; they get the answer after the turn either way. In the queue you can send it now, open the card to read it, or take it back: the question is then open again with your picks, words, pictures and files. If a file cannot be loaded any more, you are asked before anything is taken back. An answer to a card that waits for you is always sent at once.

On web and desktop, a new question opens as a card. **Settings → Sessions → Sending messages → A new question opens as** changes that to one line above the message box, which leaves the box to your message, or to a window of its own. At the top right of that window are the buttons back to the card and down to one line; **Dismiss** is above its message box.

A question opens by itself only while the message box is empty. If you are writing, or the box holds a draft or files, it waits as a yellow band above the box, and nothing opens it but you: choose **Answer**. While a question waits, the row of buttons on the message box has two tabs in the VS Code-like layout, **Answer** and **My message**, and a line goes round what you are writing: yellow for the question and its answer, blue for your message. The **\_** at the right of the card (an arrow at its left in the other layouts) folds it to one row, which is the same as **My message**; a click on that row opens it again. Both sides are kept: your message with its cursor, and the answer so far. `Alt+Q` (`Ctrl+Q` on a Mac) switches between them. An open question stays open when another one comes; each of the others has a band.

A message you send while the agent waits for an answer is queued for after its turn. It never answers or closes the question. A thread with an open card can't be settled until you answer or dismiss it.

On web and desktop, **Dismiss** asks before it closes the question. A question that closed without an answer stays in the chat with **Answer after all**, which opens the card again with what you had typed. That holds after a restart, after **Stop** and when the agent failed. If another device answered first, your unsent reply moves to the message box, under its question. If the agent was waiting for it and has stopped since, your answer goes out as a message that quotes the question.

An agent can take back a card that keeps working, for example when you settled the question in the chat. The chat then says **Withdrawn**, with the question and the reason, and you can still choose **Answer after all**. If your answer was on its way, whichever came first counts: an answer that came first reaches the agent; one that came later isn't sent, and your words stay with the question, or go to the message box on the phone. Older versions of the desktop app, and the phone app, show such a card as dismissed.

On web and desktop, an answered card stays in the chat as a button with the question and your answer, at the place where you answered. Select it to read the whole card again: its pictures, all options, your notes and your words. Nothing can be changed there. When you answered later than the agent asked, **Go to the question** and **Go to the answer** take you from one place to the other.

An agent that ends its reply with a question but shows no card is sent back once, so you hear of it. The thread shows a short note, and counts as finished only after that. Turn it off with **Settings → Sessions → Sending messages → Send agents back when they ask without a card**.

A card can carry what you need to decide: tables, pictures, equations and pages, in a part of its own that scrolls while the question stays in view. The arrows in its header open it large, with your half-typed answer kept; `Esc` goes back. With several questions, each shows its own page, and the large view names them as tabs, with a check mark on the ones you answered. To ask something about the card first, fold it and write a message. The phone app shows its text and tables above the question; pictures and pages are only named there, to look at on the computer. Older versions of the desktop app show the card without this part, and it can still be answered.

## Options and your own words

On web and desktop, one answer can be an option and your own words. Pick an option and type: the agent gets the option first, then the words. Nothing you type is taken away when you pick, and a pick stays when you type. Click the picked option again to take it back and send only the words. A few questions take nothing but one of their options; their message box says so.

**+ note** beside an option adds your words on that option alone, whether you pick it or not. A note takes pictures and formatting like the message box: paste a picture, or use the row of buttons while you write in the note. `Enter` goes on to the message box, `Shift+Enter` starts a new line, and an empty note is gone. The agent reads each note with its option's name, before your words for the whole question. A question that takes only one of its options has no notes.

The large view is a window inside the app. Drag its edges and corners, its top row to move it, and the line between the text and the answers. A double-click on the top row or on that line brings back the standard size. This computer remembers all three.

In the large view you can type at once, also after **Next** or a click on an option. `Alt+1` to `Alt+9` (`⌥` on a Mac) pick an option from anywhere on the card. A digit alone picks one only while the message box is empty and you are not in it.

## Files in answers

When an agent asks a question that accepts a custom answer, you can attach files or paste images alongside (or instead of) a typed response.

- **Web and desktop**: Click **Attach files**, or paste or drop files on the answer field. The field is the message box, on the card and in its large view, so `@` files, `$` skills and dictation work there too. In the large view you can paste or drop anywhere. To quote text from the card, select it, right-click and choose **Cite**; a quote you make in the chat goes into the open question's answer too. A picture put on marked words keeps those words, as in a message.
- **Mobile**: Tap the attachment button to choose photos or files.

## Behavior and limits

- **Limits**: Up to 100 files across one set of answers, with the same per-file and image size limits as the [composer](./composer.md#attach-files).
- **Per-question drafts**: Each question keeps its own attachments while you move between questions, separate from your main composer draft. Wait for uploads to finish before submitting.
- **How the agent sees them**: Files upload to the thread's environment (including remote environments), and the agent receives their saved file paths with your answer.
- **Availability**: Only shown for questions that accept custom text (not fixed-choice-only questions). Requires an up-to-date server.
- **Cleanup**: Submitted attachments stay in thread history and are cleaned up when you revert past or delete the thread.
