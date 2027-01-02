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

## Books on a server

- **Dolt runs as a child of the mt3 server**, like the tunnel program, and stops and starts with it. While it is down
  `bd` fails at once on every machine, and nothing is noted elsewhere: `dolt.auto-start` is off, or `bd` starts
  an empty server of its own where Dolt is installed. One that a killed mt3 left is stopped only if it takes our key.
- It listens on the private network's address or on this machine only. Not finding the address is an error, never a
  reason to listen on more. At least Dolt 2.8.3, older ones can hang at the start on Windows (dolthub/dolt#12890).
- **One login for each book, for its own database.** Names have no `_`, which stands for any letter in a grant.
- **The main key stays on the keeper**, the machine the server's entry names. Nothing that needs it works elsewhere.
- **A book's key goes only to the user's own machines that take part in it**, over a proven link with full access.
  Agents there run as the user and can read the same file here, so those machines learn nothing new. An app or an
  agent has no use for it. Any other link could be somebody else's machine, and a key that was given cannot be
  taken back, only replaced. Addresses of T3 Connect are refused, as that service could read the key.
- A machine asks and the holder sends over its own link, so an answer never has a key. The holder first sends
  the request without it, and the key only after "ready".
- A new key counts at once. A machine that is off is noted on the keeper, which tries every 10 minutes.
- A machine that is taken out forgets the key by itself. Without any entry it does nothing: then its settings may have
  been lost. `stoppedBefore` keeps it from taking the old "stopped" for a new one while the app writes the entry.
- **A server somebody connected by hand has no main key here.** mt3 changes nothing in its folder. `state` answers
  `not_found`, which the page reads as "by hand"; entering the main key makes it an ordinary one.
- Only `.beads` that holds nothing but a connection is ever removed (`OF_A_CONNECTION`). Half of it is worse than all:
  without its settings `bd` starts an empty list in what is left.
- `bd config set` opens the notes at the old address before it saves the new one, so the new one goes in by
  `BEADS_DOLT_SERVER_HOST` and `_PORT`. The port belongs in `config.yaml`; `.beads/dolt-server.port` would win.
- Dolt repeats a refused statement in its error, and that can hold a key. Only the text after `Error N` is shown.
- Without `DOLT_ROOT_PASSWORD` the very first start makes a main login without a key.

## Connecting the other machines

The app does it (`startConnectingMissing`), as no machine makes another run something. It looks when a machine comes on or
its books or projects change, and lets go of the overview again: each look makes `bd` count. It tries once for each
machine and book, and once more when the server's keeper came on. The reason of a failure is in the app's
storage, because the settings window is a page of its own.

## Finding lists

Only folders mt3 knows are looked into: each project's, two levels below it, and `notes` in the T3 home. Looking
further would read whole disks each time the page opens. Names of hidden and built folders are skipped.
