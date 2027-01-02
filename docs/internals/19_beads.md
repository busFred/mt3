# Notes of agents (Beads)

`bd` (beads) keeps what agents note. mt3 decides only which list, a "book", belongs to which project,
workspace or session group, and runs `bd` for the rest. Code: [`apps/server/src/beads`](../../apps/server/src/beads),
[`beadsBooks.ts`](../../packages/shared/src/beadsBooks.ts), the `Beads` pages of the settings window.

## Who decides what

- **mt3 has no second truth about notes.** Counts, conflicts and versions are read from `bd` each time. What
  mt3 keeps is the book's entry in `everywhere` and, on each machine, `beads-folders.json` with the folder.
- **A session writes to one book**: its group's, else its workspace's, else its project's (`bookOfSession`).
  The one exception are the user's decisions about the whole project, see "What agents are told".
  Servers and apps must take the same one, so both call that function and never look a book up themselves.
  Of several workspaces, one the session was added to itself comes first, then the lower id.
- **A book's id is made of its owner.** Two computers that set up notes for one project while apart mean the
  same book, and the newer entry wins. The other list stays on its disk and shows under "Found".
- **The app writes the entries, each machine only does its own part.** An action that broke off leaves a list
  without an entry, which is found and can be taken over. One machine asks another only for what needs the main key
  of a server, and only during a move (`BeadsKeeper`).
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
- An embedded list in a repository with a remote copies itself every 15 minutes, the first time already while the
  setting against it is written. Books mt3 makes have `backup.enabled` off, and `makeList` passes it from the first
  call on. A list that was taken over keeps what it has.
- In a worktree `bd` uses the main checkout's list, and in a folder of a repository the one above it. `listOf`
  follows both without starting `bd`.
- `bd memories --json` has the number `schema_version` among the facts.

## Books in a Git repository

- **`bd` never gets the real address.** It knows a mirror in `beads-git/` of the state folder, and mt3 takes that
  to the repository and back with plain Git. So nothing leaves before `PrivateRepositories.check` said yes, also
  when an agent runs `bd dolt push`. A list that was taken over keeps its own `origin` beside it: there an agent's
  push goes past the check, as it did before mt3.
- **Only a clear "private" counts.** A host that does not say, does not answer, or lets a whole company read it is a
  no. It is asked once for every send, after everything else.
- **`bd dolt pull` and `bd sync` are never run on a real list.** They let the newer side or the repository win with a
  notice on stderr, and `--strategy` resolves whole tables, so it also drops what nobody disputed. `bd vc merge`
  without `--strategy` refuses as soon as one row was changed on both sides. That makes it safe while agents write.
- When it refuses, `reconcile` works in a scratch list from three states: what both had last (`refs/mt3/both`), here
  and there. `notesMerge` says what has to come out, `bd` is held to it, and only then the real list takes it in,
  again with `bd vc merge`.
- An answer of the user holds for the two texts they saw: the `mark` of a conflict goes to the page and comes back
  with the answer. If a side changes again, an answer with the old mark is refused and it is asked again.
- **A mirror belongs to a book in one repository**, and both are in its name. While a book moves from one repository to
  another it has two, so a move that breaks off leaves `refs/mt3/both` of the first as it was. Without that,
  entries that another machine deleted would come back.
- The text that was not chosen becomes a comment, or a finished entry when there is nothing to comment on.
- `bd` sends no author of a change: the events of an entry stay on the machine that wrote it.
- `bd` wants a branch in a repository before its first push, so mt3 makes a commit.

## The Status page

[`statusPage/`](../../apps/web/src/components/statusPage) shows who works on what below a session or in a group.
mt3 fills it in. Agents have no tool for it: what they write is their notes.

- **The sessions make the tree, the notes only say what each one does.** So it works without `bd`, and a session
  that forgot its notes still has its row. `startedBy` is the one answer to who stands below whom; side chats and
  forks of the user are not helpers.
- **A claim never counts as work.** It stays "in progress" for ever when its session dies, and its lease ends after
  five minutes also for a session that works, as no agent sends heartbeats. Only the session tells whether work goes
  on (`readClaim`). `bd reclaim` is never run.
- **The state is the session list's** (`resolveThreadListStatus`). The page adds only what the list does not ask: a
  session at rest is stuck, waiting or done, by its claim and by what stands below it. What a helper asks counts at
  the helper, so a question is counted once.
- Each machine answers `beads.work` for the books of its own sessions, and is given the ids of the whole tree: two
  machines can share a book. The app merges the answers, and the later word about an entry wins.
- `bd` starts at most every 15 seconds for a book, however many pages are open, and never while none is in sight.
- It has the tab of an update page under an id of its own (`statusPageId.ts`), so moving, windows and reopening need
  nothing new. The id of a group's page names the group, and its tab belongs to no session, as those of lists: a tab
  closes with its session, and any session can leave the group. Only the layout without tabs has it at a session.
- "Has no note of its work" needs a file change of the turn that runs, which only the server sees. Changes made by a
  shell command do not count.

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

## Books on a server

- **Dolt runs as a child of the mt3 server**, like the tunnel program, and stops and starts with it. While it is down
  `bd` fails at once on every machine, and nothing is noted elsewhere: `dolt.auto-start` is off, or `bd` starts
  an empty server of its own where Dolt is installed. One that a killed mt3 left is stopped only if it takes our key.
- It listens on the private network's address or on this machine only. Not finding the address is an error, never a
  reason to listen on more. At least Dolt 2.8.3, older ones can hang at the start on Windows (dolthub/dolt#12890).
- **One login for each book, for its own database.** Names have no `_`, which stands for any letter in a grant.
- **The main key stays on the keeper**, the machine the server's entry names. What needs it is asked of that one.
- **A book's key goes only to the user's own machines that take part in it**, over a proven link with full access.
  Agents there run as the user and can read the same file here, so those machines learn nothing new. An app or an
  agent has no use for it. Any other link could be somebody else's machine, and a key that was given cannot be
  taken back, only replaced. Addresses of T3 Connect are refused, as that service could read the key.
- A machine asks and the holder sends over its own link, so an answer never has a key. The holder first sends
  the request without it, and the key only after "ready".
- A new key counts at once. A machine that is off is noted on the keeper, which tries every 10 minutes.
- A machine that is taken out forgets the key by itself. Without any entry it does nothing: then its settings may have
  been lost. `stoppedBefore` keeps it from taking the old "stopped" for a new one while the app writes the entry.
- **A server somebody connected by hand has no main key here.** mt3 changes nothing in its folder, and
  `state` says `noMainKey`. Entering the main key makes it an ordinary one.
- **Who makes the login has the name.** `CREATE USER` comes before the database, and Dolt lets only one of two have it,
  also from two machines. Somebody without mt3 makes no login first, so **a database is ours only once the server said
  that it made it.** After an unclear end, such as a time limit or a stop, it stays there and the message or the log says
  so. Dolt takes `Garden` and `garden` for one database.
- Dolt purges all deleted databases at once. mt3 does it only when nothing of somebody else is among them, and it
  deletes no rule in `dolt_branch_control` but the very rows that it wrote.
- **A database's name alone does not tell where a folder is connected.** Two servers can each have a `garden`.
  `BeadsBooks.isOfPlace` compares the server too, and each key that goes between machines names the server it is for.
- **A folder that loses its connection stays held** (`dropConnection`), like one whose notes moved away: an agent that
  still has it in its instructions would write into the list above. Setting up or connecting there goes through
  `inPlace`. The sentence in `MIGRATION-FREEZE` tells the user how to have the folder back.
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
A list anywhere else is named by the user. It stays there, also for a group or workspace, whose notes otherwise lie in
`notes`; `beads-folders.json` has the folder. Two books never share one list or one database (`checkFolder`,
`checkPlace`): each would move, send and stop the notes of the other.

`bd` leaves an empty `.beads.gate.lock` beside `.beads`, also after a `bd list`, but not with `--readonly`. `--stealth` has it in
`.git/info/exclude`, so Git never sees it for books mt3 makes. In a repository where only `.beads/` is excluded
it shows as a new file once an agent ran `bd`, as it did before mt3. mt3 leaves that as it is.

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
- **The machine with the notes moves them, and asks the server's keeper itself over their link.** The app asks only
  that machine. A copy goes there and back in pieces over the same link as a key, never through T3 Connect.
- **On a server `MIGRATION-FREEZE` stops only the machine it lies on.** All others are stopped by a rule in Dolt's own
  `dolt_branch_control`, which holds for every login and through a restart, and lets them read. A change already
  under way could still be saved after it, so connections from before are waited for and then ended.
- **A held database lets go by itself.** The keeper notes until when, ten minutes each time it hears of the move, and
  the move ends if it was let go in between. So neither of the two can leave a book that nobody writes to.
- `DOLT_BACKUP` wants the right to write, so the main login gets it back for the copy alone (`letMainCopy`). The
  daily copies need that too for notes that were moved away, whose rule stays for good.
- **Dolt reads and writes a backup in files itself**, so the keeper has to be on the computer of the server. For one
  on another computer there is no way in or out with the history, and the page says so.
- **A database that a move made goes away again only until an app was told of it.** Another machine may use it from then
  on. A repository is never deleted; the message names it, as it takes no other book afterwards.
- `bd` sends a short-lived note (`--ephemeral`) into no repository. It moves with the machine that has it, and the
  others bring theirs over like notes they had not sent.
- Nothing goes straight from one machine to another: a book is asked of a machine that has it, and the new place is
  noted on the one that was asked.
- **Another machine still has the old list.** It goes aside there, and what that machine had not sent is brought
  over once the new place is connected. Until then `.beads` stays with `MIGRATION-FREEZE` and a `metadata.json`
  that has no notes, so nothing lands in a list above (`putAside`, `inPlace`). That `metadata.json` always says
  "on disk": with one of a server alone `bd` starts an empty Dolt of its own there.
- **What was not sent is put together from three states**, like two machines in a repository. What both had last is
  saved beside the old list (`shared.jsonl`) before its mirror goes. Nobody is asked: where both changed one thing,
  the other text becomes a comment, and a saved fact gets a name made of its text, so no machine covers another's.
  Without a common state every difference counts as both. Which change is later is never looked at. It is done
  once a look at both finds nothing left to bring.
- **What belongs to the folder is never moved**, such as the user's `PRIME.md` or formulas. Only the names that `bd`
  has for a list go in and out (`OF_A_LIST`), and what a whole new list has beside them, for a later `bd`. Old
  notes that are to be deleted stay in sight when their `config.yaml` or `.env` has lines that neither `bd` nor mt3
  wrote.
- A list goes into a waiting folder only once it is whole. Until the last step the folder is held, so a failure in
  between can be tried again.

## Notes of a gone group or workspace

- A group ends without a word when its last session leaves, and its notes then wait on the page for an answer.
  **The app's own session list cannot tell that**: it lacks archived and older settled sessions, and shows no groups
  of a machine where they are switched off. So each server names the groups of all its sessions (`BeadsGroups`), and a
  group is gone only once every machine of the user answered without it (`isGroupGone`).
- **`bd` names the writer of an entry, not of a saved fact.** An entry has the session's id (`BEADS_ACTOR`). One
  from before mt3 set that has a name, which counts, also an earlier one of the session, where one single session
  fits. For a fact the sessions' own commands are searched for the `bd remember` with its text. A note with no
  clear writer stays in the old notes.
- A given entry gets a new name made of its old one, so giving again finds it. Its old name would not do: links
  between entries with other first letters do not block (beads issue 8299).

## What agents are told

- One text, `agentNotesInstructions`, for every provider: part of `buildRuntimeInstructions`, and an entry of its
  own for Codex. Claude and Pi have it at the end, behind what all projects share and keep cached.
- **Who keeps no notes pays nothing**: no text and no tool, unless there is `bd` on the machine or a book anywhere.
  A project with a list mt3 does not use is told nothing either. One the user declined always is: an agent with
  rules of its own would otherwise keep notes elsewhere.
- **A session of a group or workspace may write one thing to its project's notes**: what the user decided for the
  whole project. Else the other sessions of the project would not learn of it. So after its turns both books are sent.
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
