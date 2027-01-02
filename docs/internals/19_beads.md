# Notes of agents (Beads)

`bd` (beads) keeps what agents note. mt3 decides only which list, a "book", belongs to which project,
workspace or session group, and runs `bd` for the rest. Code: [`apps/server/src/beads`](../../apps/server/src/beads),
[`beadsBooks.ts`](../../packages/shared/src/beadsBooks.ts), the `Beads` pages of the settings window.

## Who decides what

- **mt3 has no second truth about notes.** Counts, conflicts and versions are read from `bd` each time. What
  mt3 keeps is the book's entry in `everywhere` and, on each machine, `beads-folders.json` with the folder.
- **A session writes to one book**: its group's, else its workspace's, else its project's (`bookOfSession`).
  Servers and apps must take the same one, so both call that function and never look a book up themselves.
  Of several workspaces, one the session was added to itself comes first, then the lower id.
- **A book's id is made of its owner.** Two computers that set up notes for one project while apart mean the
  same book, and the newer entry wins. The other list stays on its disk and shows under "Found".
- **The app writes the entries, each machine only does its own part.** So no machine makes another run
  something, and an action that broke off leaves a list without an entry, which is found and can be taken over.
- **The entries give power** (`isPowerEntry`): agents write where they point. An app passes one on only if it was
  chosen there, and a server takes one only over a link with full access.
- **A key is in no entry, answer, error, log or command line.** `bd` reads it from `.beads/.env`.
- Writes take only the sessions of apps (`PERSON_ONLY_METHODS`). Agents get a tool that reads, never one that
  sets up, moves or deletes.
- The app closing does not stop a long action: it runs in the server's scope (`Beads.progress`). Anything done to
  a book goes through `BeadsBooks.alone`, or a move and a send could run at the same time.

## Traps of `bd` (tried with 1.5.1)

- **`bd init` needs `--role maintainer`.** With a remote named `upstream` it otherwise writes `routing.*` into the
  database: `bd list`, `ready` and `create` then go to `~/.beads-planning`, while `bd count` still answers for
  this list. So a count proves nothing; `writesHere` looks at the routing. All flags are in `INIT_FLAGS`.
- **Always name the list with `BEADS_DIR`.** Otherwise `bd` takes the next one in the folders above, and outside
  a repository `init` makes a repository.
- **The shell's `BEADS_*` and `BD_*` win over the folder**, and `BD_ALLOW_MIGRATE` lets any command change a list's
  storage for good. `BdCli` drops them all. Without them a newer `bd` refuses an older list instead.
- A database on disk may have no `-`, one on a server no `_`, which is a wildcard in grants. The entry has the name
  with `-`; `diskName` makes the other.
- An embedded list in a repository with a remote copies itself every 15 minutes. Books mt3 makes have
  `backup.enabled` off. A list that was taken over keeps what it has.
- In a worktree `bd` uses the main checkout's list, and in a folder of a repository the one above it. `listOf`
  follows both without starting `bd`.
- `bd memories --json` has the number `schema_version` among the facts.

## Finding lists

Only folders mt3 knows are looked into: each project's, two levels below it, and `notes` in the T3 home. Looking
further would read whole disks each time the page opens. Names of hidden and built folders are skipped.

## What agents are told

- One text, `agentNotesInstructions`, for every provider: part of `buildRuntimeInstructions`, and an entry of its
  own for Codex. Claude and Pi have it at the end, behind what all projects share and keep cached.
- **Who keeps no notes pays nothing**: no text and no tool, unless there is `bd` on the machine or a book anywhere.
  A project with a list mt3 does not use is told nothing either. One the user declined always is: an agent with
  rules of its own would otherwise keep notes elsewhere.
- **`bd -C <folder>` is the one call that always lands in the book**: it wins over `BEADS_DIR` of the shell and over
  a project's own `.beads`, also in a worktree. But in a folder without a list it takes the next one above, so the
  text names a folder only after `readList` found the list there.
- **Notes are signed with the thread id** (`BEADS_ACTOR`, `threadEnvironment`), which `bd` keeps as author and
  assignee. A session's name changes and two can have the same. It is set for every session, also without a book:
  a variable that comes later would restart agents. Commands of Cursor and OpenCode get no variable of a thread, so
  their text has `--actor`.
- **A change is told with the next message** (`BeadsTold.change`), once, as `beads-told.json` keeps what each
  provider session knows. Claude's process also starts again, as after a compaction only its first text is left.
- **No `bd reclaim`, no `--force`**: a claim ends after 5 minutes and nobody sends heartbeats, so `reclaim` takes
  notes from sessions that still work on them.
- `bd remember` keeps no author, so a saved fact does not lead back to a session. With a `--key` that is in use it
  overwrites without a word, so the text names none.
