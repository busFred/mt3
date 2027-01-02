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

## Updating `bd`

Tried with the official releases 1.3.4, 1.4.2 and 1.5.1, on one machine, in a repository and on a server.

- **bd itself says whether a list needs a change.** `bd version --json` has `latest_schema_migration` (from 1.4),
  and a newer bd refuses an older list with "database is at v74, binary expects v75". On a server it only refuses
  to write, so there `schema_migrations` is read. No list of versions is kept. Before a release is here, the
  names of the migrations in its source tell its number.
- **An older bd refuses a changed list**, so a machine that was off cannot write until it is updated.
- **In a repository one machine is finished before the next begins** (`runUpdate`). Once the notes there are changed,
  only the older bd can add what a machine never sent; the newer one refuses, and coming from 1.3.4 it
  refused even without anything unsent. So `install` sends and fetches with the old bd right before it replaces it.
- `bd migrate schema` is never run with `--force`. Without it bd refuses what would make two histories. It can be
  stopped in the middle and goes on the next time. Its "applied" is 0 also when it just changed a list.
- `bd dolt pull` ends with an error when there is nothing to fetch and the list needs the change. Only its last
  lines tell that from a repository that could not be reached.
- **No copy without the user's switch.** It lies in `.beads/before-v<number>`, where Git does not see it and
  which goes away with the notes. The older bd opens it with `BEADS_DIR`. It holds no key.
- A bd of Homebrew, npm, bun, pnpm or Go, and one that is a link, is never overwritten. Its server names the
  installed version as the newest one, so the page knows before anything is changed anywhere.
- The app waits for running turns, not the server, so the user can give up. The server refuses while one runs.
- bd 1.4.2 does not know `--no-adopt` of `INIT_FLAGS`, so notes cannot be set up with it.

## Finding lists

Only folders mt3 knows are looked into: each project's, two levels below it, and `notes` in the T3 home. Looking
further would read whole disks each time the page opens. Names of hidden and built folders are skipped.
