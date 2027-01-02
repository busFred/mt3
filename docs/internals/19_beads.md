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

## Moving

- **Agents call `bd` themselves, so only `bd` can stop them.** The file `MIGRATION-FREEZE` in `.beads` is its own
  way: it refuses each write, says why, and goes on reading. Calls that were already at work are waited for with
  `bd backup restore` on a folder that is not there: it wants the list alone, and is then refused because of the
  file. So one call shows that nobody writes and that this version knows the file.
- **`.beads` and its `metadata.json` are there at every moment of the switch.** Without them `bd` takes the next
  list above, and a note would land there. So the contents are exchanged and never the folder.
- **Agents write again only once the entry names the new place.** The app writes the entry after the machine is
  done, and may be gone by then. Without the entry the old notes come back after two minutes.
  `beads-moves.json` holds how far a move is, and a restart goes on from there.
- **The same commit on both sides is the whole history**, as Dolt names a commit by everything before it. Entries
  that Dolt keeps out of commits are in `bd export --all`, which is compared too.
- `bd backup init` replaces the backup a list has, so it runs on a copy of the held list.
- **Another machine still has the old list.** It goes aside there, and what that machine had not sent is brought
  over once the new place is connected.

## Notes of a gone group or workspace

- A group ends without a word when its last session leaves. The page finds that out itself: once every machine
  is on and none has a session of the group, its notes wait there for an answer.
- **`bd` names the writer of an entry, not of a saved fact.** An entry has the session's id (`BEADS_ACTOR`). One
  from before mt3 set that has a name, which counts, also an earlier one of the session, where one single session
  fits. For a fact the sessions' own commands are searched for the `bd remember` with its text. A note with no
  clear writer stays in the old notes.
- A given entry gets a new name made of its old one, so giving again finds it. Its old name would not do: links
  between entries with other first letters do not block (beads issue 8299).
