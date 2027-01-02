import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BeadsBook, BeadsError, BeadsNewPlace } from "@t3tools/contracts/beads";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import { beadsBookId, changeBook, dropBook } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProcessRunner from "../processRunner.ts";
import * as Beads from "./Beads.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsGit from "./BeadsGit.ts";
import {
  addProject,
  bd,
  changeEntries,
  commitsOf,
  failed,
  type Machine,
  makeMachine,
  makeWorld,
  names,
  note,
  NOW,
  quiet,
  settled,
  titles,
} from "./beadsMachines.testkit.ts";
import * as BeadsMove from "./BeadsMove.ts";
import { folderBeside, hold, MOVING, swapLists } from "./listSwap.ts";

/** A session of the group, and what it was called before. */
const addSession = Effect.fn(function* ({
  id,
  project,
  title,
  before,
  group = "spring",
}: {
  readonly id: string;
  readonly project: string;
  readonly title: string;
  readonly before?: string;
  readonly group?: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const payload = (name: string) =>
    JSON.stringify({
      title: name,
      lineage: { parentThreadId: null },
      group: group === null ? null : { id: group, name: "Spring work" },
    });
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, payload_json
    ) VALUES (${id}, ${project}, ${title}, 'codex', 'full-access', 'default', ${NOW}, ${NOW},
      ${payload(title)})
  `;
  yield* sql`
    INSERT INTO orchestration_events (
      event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind,
      payload_json, metadata_json
    ) VALUES (${`${id}-created`}, 'thread', ${id}, 1, 'thread.created', ${NOW}, 'user',
      ${payload(before ?? title)}, '{}')
  `;
});
const addCommand = Effect.fn(function* (threadId: string, input: string, output: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO orchestration_v2_projection_turn_items (
      turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
    ) VALUES (${`${threadId}-remember`}, ${threadId}, 1, 'command_execution', 'completed', ${NOW},
      ${JSON.stringify({ input, output })})
  `;
});
const spring = { kind: "group", id: "spring", name: "Spring work" } as const;
const springId = beadsBookId(spring);
/** A machine whose mt3 runs until the scope ends, and what it does with the notes of a group. */
const startSpring = Effect.fn(function* (machine: Machine) {
  const services = yield* Layer.build(machine.layer);
  const beads = Context.get(services, Beads.Beads);
  const git = Context.get(services, BeadsGit.BeadsGit);
  const mover = Context.get(services, BeadsMove.BeadsMove);
  return {
    machine,
    services,
    git,
    run: machine.run,
    folder: machine.at("t3", "notes", "garden"),
    sync: beads.withBook(springId, (book, at) => git.sync(book, at, quiet)),
    connect: beads.connect(springId, quiet),
    move: (place: BeadsNewPlace) =>
      beads
        .withBook(springId, (now) =>
          mover.move(now, { place, database: "garden", old: "keep" }, quiet),
        )
        .pipe(Effect.map(({ book }) => book)),
  };
});
type Spring = Effect.Success<ReturnType<typeof startSpring>>;
const tell = (book: BeadsBook, at: number, machines: ReadonlyArray<Spring>) =>
  Effect.forEach(
    machines,
    ({ services }) => note(book, Date.parse(NOW) + at).pipe(Effect.provide(services)),
    { discard: true },
  );

it.layer(NodeServices.layer, { excludeTestServices: true })("BeadsMove", (it) => {
  it.effect.skipIf(bd === "")(
    "moves notes with their history while agents write, and loses none",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const machine = yield* makeMachine();
        // Above the project's folder, where a note would land if the project had no list for a moment.
        yield* machine.init(machine.home, "home");
        yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const mover = yield* BeadsMove.BeadsMove;
          const { owner, folder, bookId } = yield* addProject(machine, "garden");
          const { book } = yield* beads.setUp(
            { owner, ...names, place: { kind: "machine" } },
            quiet,
          );
          yield* note(book);
          const beans = yield* machine.create(folder, ["Water the beans", "--labels", "soil,sun"]);
          const peas = yield* machine.create(folder, ["Sow peas", "--deps", `blocks:${beans}`]);
          yield* machine.run(folder, ["comment", beans, "Only in the evening"]);
          yield* machine.run(folder, ["remember", "--key", "soil", "Beans like it loose"]);
          yield* machine.run(folder, ["create", "Look again", "--ephemeral"]);
          yield* machine.run(folder, ["close", peas, "--reason", "Done by hand"]);
          const before = yield* machine.notes(folder);
          const history = yield* commitsOf(machine, folder, beans);

          const isOver = yield* Ref.make(false);
          const agent = yield* Effect.gen(function* () {
            const written: Array<string> = [];
            const refused: Array<string> = [];
            for (let index = 0; !(yield* Ref.get(isOver)); index += 1) {
              const title = `Meanwhile ${index}`;
              const { isDone, stderr } = yield* machine.attempt(folder, ["create", title]);
              if (isDone) written.push(title);
              else refused.push(stderr);
            }
            return { written, refused };
          }).pipe(Effect.forkChild);

          const made = yield* beads.withBook(bookId, (current) =>
            mover.move(
              current,
              { place: { kind: "machine" }, database: "beds", old: "keep" },
              quiet,
            ),
          );
          assert.deepStrictEqual(made.book, { ...book, database: "beds" });
          // Nobody writes before the entry names the new place.
          const early = yield* machine.attempt(folder, ["create", "Too early"]);
          assert.isFalse(early.isDone);
          assert.match(early.stderr, /mt3 is moving these notes/);
          yield* note(made.book, Date.parse(NOW) + 1);
          yield* settled(Effect.map(mover.old, (old) => old.length === 1));
          yield* Ref.set(isOver, true);
          const { written, refused } = yield* Fiber.join(agent);
          assert.isNotEmpty(refused);
          // The second one in the moment of the switch, when the folder is there and its data is not.
          for (const said of refused) {
            assert.match(said, /mt3 is moving these notes|no beads database found/);
          }

          const after = yield* machine.notes(folder);
          assert.deepStrictEqual(titles(after), [...titles(before), ...written].sort());
          assert.deepStrictEqual(
            [...before.entries.keys()].map((id) => after.entries.get(id)),
            [...before.entries.values()],
          );
          assert.deepStrictEqual(after.facts, before.facts);
          const commits = yield* commitsOf(machine, folder, beans);
          assert.deepStrictEqual(commits.slice(-history.length), history);
          assert.deepStrictEqual(titles(yield* machine.notes(machine.home)), []);

          const [old] = yield* mover.old;
          assert.isAbove(old!.bytes, 0);
          const inOld = yield* machine.notes(old!.folder);
          for (const [id, entry] of before.entries) {
            assert.deepStrictEqual(inOld.entries.get(id), entry);
          }
          assert.isFalse((yield* machine.attempt(old!.folder, ["create", "Into the old"])).isDone);
          assert.strictEqual(
            yield* fs.exists(machine.at("garden", ".beads", "MIGRATION-FREEZE")),
            false,
          );
          const notThere = yield* Effect.flip(mover.deleteOld({ bookId, folder }));
          assert.strictEqual(notThere.failure, "not_found");
          yield* mover.deleteOld({ bookId, folder: old!.folder });
          assert.deepStrictEqual(yield* mover.old, []);
          assert.isFalse(yield* fs.exists(machine.at("garden", ".beads-old")));
          assert.deepStrictEqual(titles(yield* machine.notes(folder)), titles(after));
        }).pipe(Effect.provide(machine.layer));
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")("leaves everything as it was when a move does not work out", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const machine = yield* makeMachine();
      yield* Effect.gen(function* () {
        const beads = yield* Beads.Beads;
        const mover = yield* BeadsMove.BeadsMove;
        const { owner, folder, bookId } = yield* addProject(machine, "garden");
        const { book } = yield* beads.setUp({ owner, ...names, place: { kind: "machine" } }, quiet);
        yield* note(book);
        yield* machine.run(folder, ["create", "Lost on the way", "--id", "garden-lost"]);
        yield* machine.run(folder, ["remember", "--key", "soil", "Beans like it loose"]);
        // A backup of their own, which bd's way to copy a list would replace.
        yield* machine.run(folder, ["backup", "init", machine.at("backup")]);
        const backup = machine.run(folder, ["backup", "status"]);
        const backupBefore = yield* backup;
        const before = yield* machine.notes(folder);
        const files = yield* fs.readDirectory(machine.at("garden", ".beads"));
        const moveTo = (name: string) =>
          beads
            .withBook(bookId, (current) =>
              mover.move(
                current,
                {
                  place: { kind: "git", repository: { kind: "new", name } },
                  database: "garden",
                  old: "delete",
                },
                quiet,
              ),
            )
            .pipe(Effect.flip);
        // Something goes wrong right before the notes are sent.
        machine.world.onCheck = Effect.fn(function* () {
          machine.world.onCheck = () => Effect.void;
          const beside = machine.at("garden", ".beads-old");
          const [fresh] = (yield* fs.readDirectory(beside)).filter((name) => /^new/.test(name));
          yield* machine.run(`${beside}/${fresh}`, ["delete", "garden-lost", "--force"]);
        }, Effect.orDie);
        const { message } = yield* moveTo("broken");
        assert.match(message, /garden-lost did not arrive the same/);
        assert.match(message, /A copy of the notes is now in the repository .*broken\.git/);
        machine.world.onCheck = () => failed("The other side is off.");
        assert.match((yield* moveTo("off")).message, /The other side is off.*is made and empty/);

        assert.deepStrictEqual(yield* machine.notes(folder), before);
        assert.strictEqual(yield* backup, backupBefore);
        for (const name of files) {
          assert.isTrue(yield* fs.exists(machine.at("garden", ".beads", name)), name);
        }
        assert.isFalse(yield* fs.exists(machine.at("garden", ".beads-old")));
        assert.deepStrictEqual(yield* mover.old, []);
        yield* machine.run(folder, ["create", "Goes on"]);
      }).pipe(Effect.provide(machine.layer));
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")(
    "uses the old notes again after mt3 was stopped while it switched",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const machine = yield* makeMachine();
        const folder = machine.at("garden");
        yield* fs.makeDirectory(folder);
        yield* machine.init(folder, "garden");
        const copied = machine.at("copied");
        yield* fs.copy(folder, copied);
        yield* machine.run(folder, ["create", "Water the beans"]);
        const before = yield* machine.notes(folder);
        const statePath = machine.at("t3", "userdata", "beads-moves.json");
        yield* fs.makeDirectory(machine.at("t3", "userdata"), { recursive: true });
        for (const stop of ["away", "in", "done"] as const) {
          const fresh = yield* folderBeside(folder, "new");
          const old = yield* folderBeside(folder, "old");
          yield* fs.copy(`${copied}/.beads`, `${fresh}/.beads`);
          yield* hold(folder, MOVING);
          const place = { kind: "machine", machine: "here" };
          const from = { owner: { kind: "group", id: "g", name: "Spring" }, ...names, place };
          const pending = (stage: string) =>
            JSON.stringify({
              moves: {
                spring: { stage, folder, old, fresh, from, made: from, keepsOld: true, move: "m" },
              },
              old: [],
              seen: {},
              unsent: {},
              given: {},
              owed: [],
            });
          // The process ends right after it noted this, or right before it noted that it was done.
          yield* Effect.ignore(
            swapLists({ folder, old, fresh }, (stage) =>
              stage === "done"
                ? failed("stopped")
                : fs
                    .writeFileString(statePath, pending(stage))
                    .pipe(
                      Effect.orDie,
                      Effect.andThen(stage === stop ? failed("stopped") : Effect.void),
                    ),
            ),
          );
          assert.isFalse((yield* machine.attempt(folder, ["create", "Not now"])).isDone, stop);

          yield* BeadsMove.BeadsMove.pipe(Effect.provide(machine.layer));
          assert.deepStrictEqual(yield* machine.notes(folder), before, stop);
          assert.isFalse(yield* fs.exists(machine.at("garden", ".beads-old")), stop);
        }
        yield* machine.run(folder, ["create", "Goes on"]);
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")(
    "goes through Git and back, and brings what another machine had not sent yet",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const world = yield* makeWorld();
        const one = yield* makeMachine(world);
        const two = yield* makeMachine(world);
        const owner = { kind: "group", id: "spring", name: "Spring work" } as const;
        const bookId = beadsBookId(owner);
        const folder = ({ at }: Machine) => at("t3", "notes", "garden");
        const moveTo = (place: BeadsNewPlace) =>
          Effect.gen(function* () {
            const beads = yield* Beads.Beads;
            const mover = yield* BeadsMove.BeadsMove;
            const { book } = yield* beads.withBook(bookId, (current) =>
              mover.move(current, { place, database: "garden", old: "delete" }, quiet),
            );
            return book;
          });
        const repository = (name: string) =>
          ({ kind: "git", repository: { kind: "new", name } }) as const;
        const isFree = (machine: Machine) =>
          fs
            .exists(`${folder(machine)}/.beads/MIGRATION-FREEZE`)
            .pipe(Effect.map((isHeld) => !isHeld));
        const here = yield* Layer.build(one.layer);
        const there = yield* Layer.build(two.layer);
        const first = yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const set = yield* beads.setUp({ owner, ...names, place: { kind: "machine" } }, quiet);
          yield* note(set.book);
          yield* one.run(folder(one), ["create", "From one"]);
          // Settings of the user's own, which the new list does not get.
          yield* fs.writeFileString(`${folder(one)}/.beads/.env`, "MINE=1\n");
          const made = yield* moveTo(repository("first"));
          yield* note(made, Date.parse(NOW) + 1);
          yield* settled(isFree(one));
          const mover = yield* BeadsMove.BeadsMove;
          const [kept] = yield* mover.old;
          assert.strictEqual(yield* fs.readFileString(`${kept!.folder}/.beads/.env`), "MINE=1\n");
          yield* mover.deleteOld({ bookId, folder: kept!.folder });
          return made;
        }).pipe(Effect.provide(here));
        yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const git = yield* BeadsGit.BeadsGit;
          yield* note(first, Date.parse(NOW) + 1);
          yield* beads.connect(bookId, quiet);
          yield* two.run(folder(two), ["create", "From two, sent"]);
          yield* beads.withBook(bookId, (book, at) => git.sync(book, at, quiet));
        }).pipe(Effect.provide(there));
        const second = yield* Effect.gen(function* () {
          const made = yield* moveTo(repository("second"));
          yield* note(made, Date.parse(NOW) + 2);
          yield* settled(isFree(one));
          return made;
        }).pipe(Effect.provide(here));
        yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const mover = yield* BeadsMove.BeadsMove;
          yield* two.run(folder(two), ["create", "From two, not sent"]);
          yield* two.run(folder(two), ["create", "From two, short-lived", "--ephemeral"]);
          yield* two.run(folder(two), ["remember", "--key", "soil", "Beans like it loose"]);
          yield* note(second, Date.parse(NOW) + 2);
          yield* settled(Effect.map(mover.old, (old) => old.length === 1));
          const [old] = yield* mover.old;
          yield* beads.connect(bookId, quiet);
          yield* settled(Effect.map(two.notes(folder(two)), (notes) => notes.facts.has("soil")));
          const all = ["From one", "From two, not sent", "From two, sent", "From two, short-lived"];
          assert.deepStrictEqual(titles(yield* two.notes(folder(two))), all);
          assert.deepStrictEqual(titles(yield* two.notes(old!.folder)), all);
        }).pipe(Effect.provide(there));
        yield* Effect.gen(function* () {
          const made = yield* moveTo({ kind: "machine" });
          yield* note(made, Date.parse(NOW) + 3);
          yield* settled(isFree(one));
          assert.match(yield* one.run(folder(one), ["dolt", "remote", "list"]), /No remotes/);
          assert.deepStrictEqual(titles(yield* one.notes(folder(one))), [
            "From one",
            "From two, sent",
          ]);
        }).pipe(Effect.provide(here));
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")(
    "puts together what three machines changed while the notes moved",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const world = yield* makeWorld();
        const one = yield* startSpring(yield* makeMachine(world));
        const two = yield* startSpring(yield* makeMachine(world));
        const three = yield* startSpring(yield* makeMachine(world));
        const all = [one, two, three];
        const moveTo = (name: string) =>
          one.move({ kind: "git", repository: { kind: "new", name } });

        const beads = Context.get(one.services, Beads.Beads);
        yield* tell(
          (yield* beads.setUp({ owner: spring, ...names, place: { kind: "machine" } }, quiet)).book,
          0,
          [one],
        );
        for (const [id, title] of [
          ["garden-bed", "Bed"],
          ["garden-tree", "Tree"],
          ["garden-gone", "Gone"],
        ]) {
          yield* one.run(one.folder, ["create", title!, "--id", id!, "--description", "Before"]);
        }
        yield* one.run(one.folder, ["remember", "--key", "soil", "Loose"]);
        yield* tell(yield* moveTo("first"), 1, all);
        yield* Effect.forEach([two, three], ({ connect }) => connect, { concurrency: 2 });
        // Where a note would land from a folder without a list.
        yield* two.machine.init(two.machine.home, "home");
        yield* fs.writeFileString(`${two.folder}/.beads/PRIME.md`, "Of the user");

        // The others write on while the first one moves the notes, later and earlier than it.
        yield* three.run(three.folder, ["update", "garden-bed", "--priority", "0"]);
        yield* three.run(three.folder, ["remember", "--key", "soil", "From three"]);
        yield* two.run(two.folder, ["update", "garden-bed", "--description", "From two"]);
        yield* one.run(one.folder, ["update", "garden-bed", "--title", "Raised bed"]);
        yield* one.run(one.folder, ["update", "garden-tree", "--description", "From one"]);
        yield* one.run(one.folder, ["remember", "--key", "soil", "From one"]);
        yield* two.run(two.folder, ["update", "garden-tree", "--description", "From two"]);
        yield* two.run(two.folder, ["remember", "--key", "soil", "From two"]);
        yield* two.run(two.folder, ["delete", "garden-gone", "--force"]);
        const second = yield* moveTo("second");
        yield* tell(second, 2, [one, two]);

        /** Its notes are out of the folder, and those of the new place are not in it yet. */
        const putAside = ({ folder, services }: typeof two) =>
          settled(
            Effect.map(fs.exists(`${folder}/.beads/embeddeddolt`), (isThere) => !isThere),
          ).pipe(Effect.provide(services));
        yield* putAside(two);
        const write = two.machine.attempt(two.folder, ["create", "Too early"]);
        assert.isFalse((yield* write).isDone);
        // It cannot be reached at first.
        const repository = `${world.remotes}/second.git`;
        yield* fs.rename(repository, `${repository}.off`);
        yield* Effect.flip(two.connect);
        assert.isFalse((yield* write).isDone);
        assert.deepStrictEqual(titles(yield* two.machine.notes(two.machine.home)), []);
        yield* fs.rename(`${repository}.off`, repository);

        // The machine is taken out, and then the book is dropped, while the folder waits.
        const change = (by: (entries: EverywhereSettings) => EverywhereSettings) =>
          changeEntries(by).pipe(Effect.provide(two.services));
        const statePath = two.machine.at("t3", "userdata", "beads-moves.json");
        const isForgotten = Effect.map(fs.readFileString(statePath), (state) =>
          state.includes('"rooms":{}'),
        );
        const self = yield* Context.get(two.services, BeadsBooks.BeadsBooks).machineId;
        const without = (machines: ReadonlyArray<string>, at: number) =>
          change((entries) =>
            changeBook(entries, springId, { fact: "without", value: machines }, at),
          );
        yield* without([self], Date.parse(NOW) + 3);
        yield* settled(isForgotten).pipe(Effect.provide(two.services));
        assert.isFalse((yield* write).isDone);
        yield* change((entries) => dropBook(entries, springId, Date.parse(NOW) + 4));
        assert.isFalse((yield* write).isDone);
        const overview = Context.get(two.services, Beads.Beads).overview;
        const { found } = Option.getOrThrow(yield* Stream.runHead(overview));
        assert.isFalse(found.some((list) => list.folder === two.folder));
        yield* note(second, Date.parse(NOW) + 5).pipe(Effect.provide(two.services));
        yield* without([], Date.parse(NOW) + 6);

        // Something cannot be replaced: nothing of the user's is touched, and it can be tried again.
        yield* fs.makeDirectory(`${two.folder}/.beads/formulas`);
        yield* fs.writeFileString(`${two.folder}/.beads/formulas/ship.toml`, "Of the user");
        const stuck = `${two.folder}/.beads/embeddeddolt`;
        yield* fs.makeDirectory(stuck);
        yield* fs.chmod(stuck, 0o500);
        const ownFiles = Effect.forEach(["PRIME.md", "formulas/ship.toml"], (name) =>
          fs.readFileString(`${two.folder}/.beads/${name}`),
        );
        yield* Effect.flip(two.connect);
        assert.deepStrictEqual(yield* ownFiles, ["Of the user", "Of the user"]);
        assert.isFalse((yield* write).isDone);
        assert.deepStrictEqual(titles(yield* two.machine.notes(two.machine.home)), []);
        yield* fs.chmod(stuck, 0o700);

        const isBrought = ({ machine }: typeof two) =>
          fs
            .readFileString(machine.at("t3", "userdata", "beads-moves.json"))
            .pipe(Effect.map((state) => state.includes(`"unsent":{"${springId}":[]}`)));
        const bring = Effect.fn(function* (machine: typeof two) {
          yield* machine.connect;
          yield* settled(isBrought(machine)).pipe(Effect.provide(machine.services));
          yield* machine.sync;
        });
        yield* bring(two);
        assert.deepStrictEqual(yield* ownFiles, ["Of the user", "Of the user"]);
        const afterTwo = yield* two.machine.notes(two.folder);
        const bed = afterTwo.entries.get("garden-bed")!;
        assert.deepStrictEqual([bed.title, bed.description], ["Raised bed", "From two"]);
        const tree = afterTwo.entries.get("garden-tree")!;
        assert.strictEqual(tree.description, "From one");
        assert.match(JSON.stringify(tree.comments), /Description: From two/);
        assert.isFalse(afterTwo.entries.has("garden-gone"));

        // This one no longer knows what it had last in common with the others.
        yield* fs.remove(three.machine.at("t3", "userdata", "beads-git"), { recursive: true });
        yield* tell(second, 2, [three]);
        yield* putAside(three);
        yield* bring(three);
        const last = yield* three.machine.notes(three.folder);
        const lastBed = last.entries.get("garden-bed")!;
        assert.deepStrictEqual(
          [lastBed.title, lastBed.description, lastBed.priority],
          ["Raised bed", "From two", bed.priority],
        );
        assert.match(JSON.stringify(lastBed.comments), /Priority: 0/);
        assert.deepStrictEqual(last.entries.get("garden-tree")!.description, "From one");
        assert.strictEqual(last.facts.get("soil"), "From one");
        assert.sameMembers([...last.facts.values()], ["From one", "From two", "From three"]);
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")(
    "keeps what a repository needs when a move to another one does not work out",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const runner = yield* ProcessRunner.make();
        const world = yield* makeWorld();
        const machine = yield* makeMachine(world);
        const firstRun = yield* Scope.make();
        const one = yield* startSpring(machine).pipe(Scope.provide(firstRun));
        const two = yield* startSpring(yield* makeMachine(world));
        const { book } = yield* Context.get(one.services, Beads.Beads).setUp(
          {
            owner: spring,
            ...names,
            place: { kind: "git", repository: { kind: "new", name: "first" } },
          },
          quiet,
        );
        yield* tell(book, 0, [one, two]);
        yield* one.run(one.folder, ["create", "Bed", "--id", "garden-bed"]);
        yield* one.run(one.folder, ["create", "Gone", "--id", "garden-gone"]);
        yield* one.sync;
        yield* two.connect;

        const root = machine.at("t3", "userdata", "beads-git");
        const url = book.place.kind === "git" ? book.place.url : "";
        const known = Effect.gen(function* () {
          const files = (yield* fs.readDirectory(root)).sort();
          const shared = yield* Effect.forEach(
            files.filter((name) => name.endsWith(".git")),
            (name) =>
              runner.run({
                command: "git",
                args: ["--git-dir", `${root}/${name}`, "rev-parse", "refs/mt3/both"],
                cwd: root,
              }),
          );
          const texts = yield* Effect.forEach(
            files.filter((name) => name.endsWith(".json")),
            (name) => fs.readFileString(`${root}/${name}`),
          );
          return {
            files,
            shared: shared.map(({ stdout }) => stdout.trim()),
            // A move sends before it begins.
            texts: texts.map((text) => text.replace(/"syncedAt":"[^"]+"/, "sent")),
          };
        });
        const before = yield* known;
        assert.match(before.shared.join(), /^[0-9a-f]{40}$/);
        const isAsBefore = Effect.gen(function* () {
          assert.deepStrictEqual(yield* known, before);
          assert.strictEqual(yield* one.git.repositoryOf(one.folder), url);
        });
        const moveTo = (name: string) =>
          Effect.flip(one.move({ kind: "git", repository: { kind: "new", name } }));

        const whenOther = (act: Effect.Effect<void, BeadsError>) => {
          world.onCheck = (asked) => (asked === url ? Effect.void : act);
        };
        whenOther(failed("It is public."));
        assert.match((yield* moveTo("public")).message, /It is public/);
        yield* isAsBefore;
        const same = { kind: "git", repository: { kind: "existing", url } } as const;
        assert.match((yield* Effect.flip(one.move(same))).message, /in this repository already/);
        yield* isAsBefore;

        // Breaks off once the notes are in the other repository, and what is noted then is what a
        // server finds that was stopped there.
        const statePath = machine.at("t3", "userdata", "beads-moves.json");
        let stopped = "";
        const damage = Effect.gen(function* () {
          whenOther(Effect.void);
          stopped = yield* fs.readFileString(statePath);
          const beside = `${one.folder}/.beads-old`;
          const [fresh] = (yield* fs.readDirectory(beside)).filter((name) => /^new/.test(name));
          yield* one.run(`${beside}/${fresh}`, ["delete", "garden-gone", "--force"]);
        }).pipe(Effect.orDie);
        whenOther(damage);
        assert.match((yield* moveTo("broken")).message, /garden-gone did not arrive the same/);
        yield* isAsBefore;
        yield* Scope.close(firstRun, Exit.void);
        yield* fs.writeFileString(statePath, stopped);
        yield* fs.writeFileString(`${root}/${springId}-other.json`, "{}");
        const back = yield* startSpring(machine);
        yield* tell(book, 0, [back]);
        yield* isAsBefore;

        // Both change one entry, so what they last had in common decides.
        yield* two.run(two.folder, ["update", "garden-bed", "--description", "Dry"]);
        yield* two.run(two.folder, ["delete", "garden-gone", "--force"]);
        yield* two.sync;
        yield* back.run(back.folder, ["update", "garden-bed", "--title", "Raised bed"]);
        assert.strictEqual((yield* back.sync).conflicts, 0);
        const { entries } = yield* back.machine.notes(back.folder);
        assert.deepStrictEqual(
          [...entries.values()].map(({ title, description }) => [title, description]),
          [["Raised bed", "Dry"]],
        );
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")("leaves a list alone that never was the book's", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const machine = yield* makeMachine();
      const folder = machine.at("t3", "notes", "garden");
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* machine.init(folder, "garden");
      yield* machine.run(folder, ["create", "Of somebody else"]);
      yield* Effect.gen(function* () {
        const mover = yield* BeadsMove.BeadsMove;
        const books = yield* BeadsBooks.BeadsBooks;
        const owner = { kind: "group", id: "spring", name: "Spring work" } as const;
        for (const [index, url] of ["/first.git", "/second.git"].entries()) {
          yield* note({ owner, ...names, place: { kind: "git", url } }, Date.parse(NOW) + index);
          yield* mover.makeRoom(yield* books.get(beadsBookId(owner)));
        }
        assert.deepStrictEqual(yield* mover.old, []);
        yield* machine.run(folder, ["create", "Goes on"]);

        // What could not be read is not taken for an empty one.
        const saved = machine.at("t3", "userdata", "beads-folders.json");
        yield* fs.writeFileString(saved, "{");
        yield* Effect.flip(books.keepFolder("other", folder));
        assert.strictEqual(yield* fs.readFileString(saved), "{");
      }).pipe(Effect.provide(machine.layer));
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")(
    "gives each open note to the project of the session that wrote it, once",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const machine = yield* makeMachine();
        yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const mover = yield* BeadsMove.BeadsMove;
          const shop = yield* addProject(machine, "shop");
          const paper = yield* addProject(machine, "paper");
          yield* addProject(machine, "blog");
          for (const { owner } of [shop, paper]) {
            const name = owner.name;
            const input = {
              owner,
              database: name,
              prefix: name,
              place: { kind: "machine" },
            } as const;
            yield* note((yield* beads.setUp(input, quiet)).book);
          }
          const owner = { kind: "group", id: "spring", name: "Spring work" } as const;
          const bookId = beadsBookId(owner);
          const made = yield* beads.setUp(
            { owner, database: "spring", prefix: "spring", place: { kind: "machine" } },
            quiet,
          );
          yield* note(made.book);
          const folder = machine.at("t3", "notes", "spring");

          yield* addSession({ id: "a", project: "shop", title: "Checkout", before: "New thread" });
          yield* addSession({ id: "b", project: "paper", title: "Introduction" });
          yield* addSession({ id: "c", project: "blog", title: "News" });
          // Only one of these two wrote to the notes of the group.
          yield* addSession({ id: "d", project: "paper", title: "New thread", group: null });
          yield* addSession({ id: "e", project: "shop", title: "Twice" });
          yield* addSession({ id: "f", project: "shop", title: "Twice" });
          yield* machine.run(folder, ["config", "set", "status.custom", "review:wip"]);
          const total = yield* machine.create(
            folder,
            ["Fix the total", "--labels", "money", "--description", "Off by a cent"],
            "New thread",
          );
          const child = yield* machine.create(folder, ["Add a test", "--parent", total], "a");
          const done = yield* machine.create(folder, ["Look at the bill"], "a");
          yield* machine.run(folder, ["close", done]);
          const intro = yield* machine.create(
            folder,
            ["Shorten it", "--deps", `blocks:${total}`],
            "b",
          );
          yield* machine.run(folder, ["dep", "add", child, done], "a");
          yield* machine.run(folder, ["dep", "add", child, intro], "a");
          yield* machine.run(folder, ["update", intro, "--status", "review"], "b");
          yield* machine.run(folder, ["comment", total, "Seen twice"], "b");
          yield* machine.create(folder, ["Write the news"], "c");
          yield* machine.create(folder, ["Who was it"], "Nobody we know");
          yield* machine.create(folder, ["Which of the two"], "Twice");
          yield* machine.run(folder, ["remember", "--key", "cents", "Round half up"]);
          yield* addCommand(
            "b",
            "bd remember --key cents 'Round half up'",
            "Remembered [cents]: Round half up",
          );
          yield* machine.run(shop.folder, ["remember", "--key", "tax", "Nineteen percent"]);
          yield* machine.run(folder, ["remember", "--key", "tax", "Seven for books"]);
          yield* addCommand("a", "bd remember tax", "Remembered [tax]: Seven for books");
          const before = yield* machine.notes(folder);

          yield* changeEntries((entries) =>
            changeBook(entries, bookId, { fact: "gone", value: "ask" }, Date.parse(NOW) + 1),
          );
          const books = yield* BeadsBooks.BeadsBooks;
          const gone = yield* mover.goneNotes(yield* books.get(bookId));
          assert.deepStrictEqual(
            [...gone.projects].sort((left, right) => (left.projectId < right.projectId ? -1 : 1)),
            [
              { projectId: ProjectId.make("blog"), sessions: ["News"], open: 1, facts: 0 },
              { projectId: ProjectId.make("paper"), sessions: ["Introduction"], open: 1, facts: 1 },
              { projectId: ProjectId.make("shop"), sessions: ["Checkout"], open: 2, facts: 1 },
            ],
          );
          assert.strictEqual(gone.finished, 1);

          const giveAll = beads.withBook(bookId, (book) => mover.give(book, quiet));
          yield* giveAll;
          const inShop = yield* machine.notes(shop.folder);
          const inPaper = yield* machine.notes(paper.folder);
          assert.deepStrictEqual(titles(inShop), ["Add a test", "Fix the total"]);
          assert.deepStrictEqual(titles(inPaper), ["Shorten it"]);
          const [test, fix] = ["Add a test", "Fix the total"].map((title) =>
            [...inShop.entries.values()].find((entry) => entry.title === title),
          );
          const [shorter] = inPaper.entries.values();
          assert.match(fix!.id, /^shop-/);
          assert.strictEqual(test!.id, `${fix!.id}.1`);
          assert.deepStrictEqual(fix!.labels, ["money"]);
          assert.strictEqual(fix!.created_by, "New thread");
          assert.deepStrictEqual(
            fix!.comments?.map(({ author, text }) => [author, text]),
            [["b", "Seen twice"]],
          );
          assert.deepStrictEqual(
            test!.dependencies?.map(({ depends_on_id: other }) => other),
            [fix!.id],
          );
          assert.include(test!.notes, `there called ${child}.`);
          assert.include(test!.notes, `Waits for ${done}, Look at the bill: finished`);
          assert.include(
            test!.notes,
            `Waits for ${intro}, Shorten it: now ${shorter!.id} in the notes of paper.`,
          );
          assert.strictEqual(shorter!.status, "open");
          assert.include(shorter!.notes, "Its status was review.");
          assert.deepStrictEqual(
            [...inShop.facts],
            [
              ["tax", "Nineteen percent"],
              ["tax-from-spring-work", "Seven for books"],
            ],
          );
          assert.deepStrictEqual([...inPaper.facts], [["cents", "Round half up"]]);

          // The old notes are whole and only to read.
          assert.deepStrictEqual(yield* machine.notes(folder), before);
          assert.isFalse((yield* machine.attempt(folder, ["create", "Too late"])).isDone);

          // Stopped before it could note what arrived, and then what it noted but the project changed.
          yield* fs.remove(machine.at("t3", "userdata", "beads-moves.json"));
          yield* machine.run(shop.folder, ["close", fix!.id, "--force"]);
          yield* giveAll;
          yield* giveAll;
          const again = yield* machine.notes(shop.folder);
          assert.deepStrictEqual(titles(again), titles(inShop));
          assert.strictEqual(again.entries.get(fix!.id)?.status, "closed");
          assert.deepStrictEqual(again.facts, inShop.facts);
          assert.deepStrictEqual(
            (yield* mover.goneNotes(yield* books.get(bookId))).projects.map(
              ({ projectId }) => projectId,
            ),
            [ProjectId.make("blog")],
          );

          // Deleting them leaves what is the user's, and nobody writes into the list above instead.
          yield* changeEntries((entries) =>
            changeBook(entries, bookId, { fact: "gone", value: "given" }, Date.parse(NOW) + 2),
          );
          yield* machine.init(machine.home, "home");
          yield* fs.writeFileString(`${folder}/.beads/PRIME.md`, "Of the user");
          yield* mover.deleteOld({ bookId, folder });
          assert.isFalse((yield* machine.attempt(folder, ["create", "Too late"])).isDone);
          assert.deepStrictEqual(titles(yield* machine.notes(machine.home)), []);
          assert.strictEqual(yield* fs.readFileString(`${folder}/.beads/PRIME.md`), "Of the user");
          assert.isFalse(yield* fs.exists(`${folder}/.beads/embeddeddolt`));
          assert.deepStrictEqual(yield* mover.old, []);
        }).pipe(Effect.provide(machine.layer));
      }).pipe(Effect.scoped),
  );
});
