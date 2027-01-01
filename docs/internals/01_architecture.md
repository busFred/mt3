# Architecture

T3 Code keeps execution in the environment that owns the workspace. Web, desktop, and mobile
clients control it over authenticated RPC. A remote client must never substitute its own filesystem,
provider credentials, or machine state for the environment's. The desktop app bundles a server,
but its renderer follows the same boundary.

## Ownership boundaries

- **Server (`apps/server`).** Owns provider processes, terminals, Git, checkpoints, durable state,
  and project files.
- **Client runtime (`packages/client-runtime`).** Owns shared connection management and domain
  state across web, desktop, and mobile so reconnect and multi-environment behavior do not diverge.
  Clients supply platform services and UI. See [connection runtime](./09_connection-runtime.md) and
  [remote environments](./05_remote.md).
- **Contracts (`packages/contracts`).** The typed wire boundary between independently versioned
  clients and servers. Subscriptions send only the state a client needs. Authentication of a socket
  does not authorize every method on it; see [environment auth](./04_environment-auth.md).
- **Providers (`packages/provider-*`).** Provider-specific protocols and quirks stay behind an
  adapter. Orchestration and clients read capabilities, never provider names. See
  [providers](./03_providers.md).

## Settings ownership

A setting applies everywhere unless a machine or project has its own value. Each server keeps the
dated values in `everywhere`; its other fields hold what applies there, so code and the phone apps
read those. Apps and the user's other servers carry newer values to machines that were off.
[`everywhereSettings.ts`](../../packages/shared/src/everywhereSettings.ts) holds the rules:

- The newest value wins. A project's beats a machine's, a machine's beats everywhere.
- A machine that meets a setting for the first time follows only if it held the common value
  (`base`). Otherwise its value becomes its difference, so an update never changes a machine.
- A write without `everywhere` (phone app, older app, agent, hand edit) is a difference for that
  machine or project.
- [`everywhereSettingLists.ts`](../../packages/shared/src/everywhereSettingLists.ts) sorts every
  setting on purpose. Sign-ins, secrets, network access, folders and hardware stay `here`. An entry
  needs the rights of an ordinary write of its setting and `access:write`, because it reaches other
  machines. Without that right, an ordinary write of a value a project's copies share is refused.
  Sessions without every standard client right see `everywhere` empty.
- A full store never drops an entry for an incoming one: a machine's own difference may be all that
  keeps an everywhere value from applying there. The last eighth is kept for choices made on that copy.
- **Connecting gives an app power over a server, never a server over the app's other machines.** A
  `power` setting leaves an app only if it was chosen there. Apps read and write settings only on
  machines that are the user's own (`isOwnMachine`).
- **A server takes entries only by fetching them**, over its own link, from a machine on its
  `ownMachines` list ([`EverywhereSync.ts`](../../apps/server/src/peer/EverywhereSync.ts)). A link's
  session on the receiving side carries only a name the caller chose, so nothing a linking machine
  sends is kept. It is placed another way: each machine, asked over the other's own link, names the
  session of its link there. Only a link placed so, of a machine on the list, gets an answer or can
  say that something changed, and only a machine with full access here may give `power` values. So a
  pair needs both links and both lists. Both forget the sessions on restart and ask again.
- Shortcuts are entries by operating system and command, `shortcut.linux.terminal.toggle`; null
  follows the preset. Only the server writes `keybindings.json`. `keybindings-everywhere.json` beside
  it holds what both had when they last agreed. Without it, a hand edit could not be told from an
  entry still to be written. Lines of the file this version cannot read are never removed.

## Durable intent and side effects

Orchestration state is decided as events, and persisted projections are the source of truth once
applied. The [orchestrator](../../apps/server/src/orchestration-v2/Orchestrator.ts) serializes
commands and decides events without doing I/O.
[EventSink](../../apps/server/src/orchestration-v2/EventSink.ts) commits events, persisted
projections, command receipts, and outbox effects in one database transaction, then notifies
subscribers.

The [effect worker](../../apps/server/src/orchestration-v2/EffectWorker.ts) runs side effects after
commit and feeds results back as commands. A command acknowledgement therefore means intent
committed, not that provider, checkpoint, or follow-up work finished. Never put external I/O in
command decisions or the database transaction. Effects tied to a lost provider process are retired
on recovery rather than replayed. Effects run in separate worker lanes by kind so a hung provider
call cannot hold up a Stop or cleanup, but one thread's effects still run in order across lanes.

The event log retains only a bounded replay window, so projections cannot be rebuilt from scratch
from the log. Retained events must remain decodable across upgrades: schema changes affect stored
history at startup, not just live RPC traffic.

Projected steps (tool calls, their output, reasoning) are not permanent either. Where the Labs
setting `deleteOldToolCalls` is on,
[step retention](../../apps/server/src/orchestration-v2/StepRetention.ts) deletes them in the
background, without an event: the text a person or a later provider needs is in the messages. A
feature must not depend on an old step or its output, and a reader must not treat a missing one as
an error. Output that has to last belongs in a message, an attachment, or a row flagged
`inline_work_output`. The same pass drops a finished step's execution node, because it repeats the
step's item, so follow a step to its attempt through the item.

## Turn completion and checkpoints

A provider turn ending and follow-up work settling (checkpoints, diffs, PR sync) are separate
milestones. Late finalization must not keep the client showing provider work as active or extend
recorded provider duration.

A run is `completed` when its provider turn ends; the turn-end checkpoint is captured afterwards as
an outbox effect, ordered behind the thread's earlier effects. Until that capture commits, readers treat the missing
checkpoint as pending, and command decisions still see the run as `waiting`, so steers, queued
turns, rollback and restore line up behind the capture.

Checkpoints use hidden Git refs so workspace snapshots never add commits to the user's branch.
Reverting a checkpoint must coordinate workspace state with the provider conversation: if the
provider cannot roll back its conversation, reject the revert before touching the filesystem.

Thread settlement is server-owned. Clients render persisted settlement state rather than deriving it
from local clocks or PR caches.

## Checks of a settled thread

Settling writes nothing to a thread's repeating scheduled tasks. Each read of a task works out from the
thread whether it is held back, and reports it as off with `pausedWhileSettled`
([`ScheduledTaskService`](../../apps/server/src/scheduledTasks/ScheduledTaskService.ts)). So every way
to settle or reopen counts, in any order and past a restart, and going back to a version without this
runs the tasks as before. Traps:

- Write back the stored task, never the reported one, or a held-back check is turned off for good.
- `kept_on_settled_at` names the settling during which someone turned the check on. The next settling
  has another time, so it pauses the check again.
- Two settles pause nothing, marked by `settledKeepingChecks`. A check that finds nothing settles its own
  thread, so it would stop after one run; the inactivity rule would end a weekly check unseen.

## Wakes that share a turn

A turn that starts from the queue takes the subagent results, finished commands and other threads'
messages that wait with it. Each joined wake keeps its own run, cancelled at once, whose
`batchedIntoRunId` names the run that carries it. Read a joined wake's outcome from that run: its own
"cancelled" would deliver the results again. The carrying message (`batchedMessageCount`) is never
rewritten, also when it returns to the queue, because the other wakes exist nowhere else.

Accepted limits:

- Going back to 0.1.17-rev.3 in the middle of a joined turn delivers its results once more: that
  version reads only a joined wake's own "cancelled".
- Phone apps without `heldUntil` show a held message or result as a paused queue. Resuming it there
  only starts it early.

## A queued message that is being edited

`editingSince` on a queued run keeps its text back, and a person's own messages after it
(`runsHeldByEdit`). It has no timer, so whatever reads "queued" as "will run soon" must ask for it, or
one forgotten edit holds up a restart, an update or a parent that waits for its children. The delivery
order itself does not know about it: a new place that picks the next run has to skip these runs too.

"Send all" (`queue.send-together`) writes the joined message and takes the others out in one step, so a
refusal leaves the queue as it was. The run of the person's last message carries the rest: its model
counts for all of them. A kind of message that needs a turn of its own must be refused in
`queuedSendAuthor`, which the client asks too, so both agree on what the button sends. Agents have no
tool for it: it is the person who decides that waiting messages of several authors become one.

`joinQueuedMessages` joins the same way, but only in the write that starts the turn, so until then no
queued message changes. Nothing may pass a message that needs a turn of its own. The carrying run is a
person's also when a result or an agent's message stood first: whoever asks "who started this turn" gets the
person, and the results are read through `batchedIntoRunId`. A reorder marks the run `queueMoved`, so that it
still joins; the other reasons for `queueStandalone` mean that it runs alone.

Such a join belongs to one attempt to start a turn. When the attempt ends before the agent has the turn, every
message is its own row again: a joined one that waits would take the person's pauses, edits and removals for
the results in it. Many services end a start (a limit, a failure, Stop, a restart), so none of them undoes the
join itself. [`EventSink.ts`](../../apps/server/src/orchestration-v2/EventSink.ts) does it in the write that
ends the start, from the `joinedFrom` of the carrying message
([`joinedTurn.ts`](../../apps/server/src/orchestration-v2/joinedTurn.ts)). A joined run can therefore go from
"cancelled" back to "queued": whoever reacts to the end of a run has to read the run again first. Startup
recovery parts such a turn before it reads the thread, as its other decisions are about single messages.

`agentHasTurn` in that file is the one answer to "did the agent get what was joined". It looks at the run's
active attempt only. A refused try leaves its provider turn on an earlier attempt of the same run, so "any
attempt" would take the refused try for the delivery of the next one. A steer that restarts the turn gives
the run a new attempt and a new message, so the joined message is not asked about any more; the results in it
count as delivered in the write of that steer.
Startup recovery asks the same for every run a restart cut, joined or not. There a steered run counts as
started, or its first message, which the agent had, would be forgotten with the steer.

An agent's write to a queued message (`unlessEdited`) is refused inside the thread's lock while its edit
is open. A person's save names the write it opened (`openedMessageUpdatedAt`), so of two edits of the same
message the second does not replace the first unseen. The browser keeps that time beside the edit's saved draft.

## Questions without a card

A turn that ends with a question no card asks gets one more turn that says so
([`QuestionReminder.ts`](../../apps/server/src/orchestration-v2/QuestionReminder.ts)). Its run is
queued in the write that ends the turn: a reaction to that write would let every client show and
announce the thread as finished first. The reminder is an ordinary server wake, so it shares a turn
with waiting results. It is dropped once the user writes, and recovery starts it instead of holding
it, because nobody would resume it. Its message id marks it, so the answer to it, also after a
restart or in a joined turn, is never reminded again.

Whether a card asks it is decided by words alone, without a model (`endsWithQuestion`): only the same
question, its options, or a word about the card itself counts. "Close PR 12?" is a new question beside a
card "Merge PR 12?". It leans towards a needless reminder, whose text then tells the agent to change nothing.

## Drafts kept on a session

A draft is a message a person keeps on a session, with or without a time
([`SessionDraftService`](../../apps/server/src/sessionDrafts/SessionDraftService.ts)). It is in no event
and no projection, and its files are outside `attachments/`, because agents read all three. So it has
its own table and subscription, and no MCP tool, for any provider. Never put its text in a log, a trace
or an error. An agent with a free shell can still open the database file; that can't be closed here.

- Sending marks the row, dispatches with an id made from the draft and its attempt, then deletes the
  row. After a crash in between, the same id finds its receipt. A refused id stays refused, so only a
  refusal starts a new attempt.
- At its time a draft goes out as `server`, by hand as `web`: a `web` message releases a queue the
  person paused.
- Changes name the revision they saw, so the slower of two computers is refused, not merged.
- The table is made beside the fork's other tables, outside upstream's numbered migrations. An older
  version leaves it alone, and overdue drafts go out after the next update.

## Update pages of a session

Agents keep pages about a session's topics for its owner
([`SessionUpdateService`](../../apps/server/src/sessionUpdates/SessionUpdateService.ts)), with
`t3_update_write` and `t3_update_read`. Like drafts they are in no event and no projection.

- What the owner does with a page stays the owner's: the order, what they opened, settling, archiving and
  deleting have no tool, and their methods are refused to every session that is not an app's. A tool result lists pages by
  name, because any other order would tell agents the owner's.
- A mark is a comparison of revisions, not a flag. An open page is read again with the `marksSince` of its
  first answer, so what was new when it was opened stays marked. "Mark unread" takes the last opening back.
- One stream serves all sessions of a machine and carries no text. The page's text comes with `open`.
- Pages belong to the main session. A side chat writes to its parent's; a delegated child is refused. A fork
  starts without pages, and a session moved to another machine leaves them behind: the move is one tool call
  to a server that may be older, and an unknown argument would refuse the whole move.
- Links are `t3-update://`, not `t3-thread://`: the phone apps read everything after the environment as a
  thread id.
- Taking a section off a page also deletes its earlier versions.
- An archived page is also a settled one, so an app that does not know the archive lists it under Settled, and
  agents read `settled: true`. An older server opens a page without clearing `archived_at`; that is why the
  time counts only when it is not before `settled_at`.

## Desktop process isolation

Native modules never load on the Electron main process startup path. Native capabilities that can
crash or stall (such as accessibility or window-capture helpers) run in isolated child processes or
workers with deadlines, never as top-level imports in main.

See the [glossary](./00_glossary.md) for shared terms and the
[development runbook](../operations/00_development.md) for setup and checks.
