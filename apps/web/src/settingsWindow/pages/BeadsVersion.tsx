import { useAtomValue } from "@effect/atom-react";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import { T, part, plural, useGT, useMessages } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { formatBytes } from "~/lib/formatBytes";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  type BeadsMachine,
  useBeadsBooks,
  useBeadsMachines,
  useBeadsServers,
} from "../beads/beadsData";
import { placeName, STEP_TEXTS } from "../beads/beadsTexts";
import {
  answered,
  bdAnswersAtom,
  bdUpdateAtom,
  giveUpWaiting,
  lookNow,
  showAnew,
  startUpdate,
} from "../beads/bdUpdate";
import { type UpdatePlan, updatePlan, type VersionsByMachine } from "../beads/bdUpdate.logic";
import { Named, Problem } from "../beads/parts";
import { EverywhereRow } from "../everywhere/EverywhereRow";
import { ButtonControl, SwitchControl, ValueText } from "../ui/controls";
import { ListRow } from "../ui/ListRow";
import { Page } from "../ui/Page";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

/** How the server names a copy it kept from before a change of storage. */
const IS_COPY = /[\\/]\.beads[\\/]before-v\d+$/;

export default function BeadsVersion() {
  const gt = useGT();
  const m = useMessages();
  const machines = useBeadsMachines();
  const books = useBeadsBooks();
  const run = useAtomValue(bdUpdateAtom);
  const [copy, setCopy] = useState(false);
  const [problems, setProblems] = useState<ReadonlyArray<string>>([]);
  const [isLooking, setLooking] = useState(false);

  const on = machines.filter(({ state, overview }) => state === "on" && overview !== null);
  const answers = useAtomValue(bdAnswersAtom(on.map(({ id }) => id).join("\n")));
  const versions = answered(answers);
  const silent = on.flatMap(({ id, label }) => {
    const answer = answers.get(id);
    return answer !== undefined && AsyncResult.isFailure(answer)
      ? [`${label}: ${atomCommandFailureMessage(answer, m)}`]
      : [];
  });

  const plan = updatePlan(machines, versions, books);
  const { version, outdated, owned, toChange } = plan;
  const canUpdate = outdated.length + owned.length > 0;
  const hasHeard = [...versions.values()].some(({ newest }) => newest !== null);
  const changes = plan.changesStorage || toChange.size > 0;
  const isBusy = run !== null || isLooking;

  const start = async (change: Partial<UpdatePlan> = {}, only?: "books") => {
    setProblems([]);
    setProblems(
      await startUpdate(
        {
          machines,
          plan: { ...plan, ...change },
          versions,
          books,
          copy,
          ...(only ? { only } : {}),
        },
        m,
      ),
    );
  };
  const look = async () => {
    setLooking(true);
    const looked = await lookNow(on, m);
    setLooking(false);
    setProblems(looked.flatMap((answer) => ("problem" in answer ? [answer.problem] : [])));
    return looked.flatMap((answer) => ("problem" in answer ? [] : (answer.newest ?? [])))[0];
  };
  /** Only on this machine, which has none yet. */
  const install = async (machine: BeadsMachine) => {
    const wanted = version ?? (await look())?.version;
    if (wanted === undefined) return;
    await start({ version: wanted, outdated: [machine], owned: [], changesStorage: false });
  };

  return (
    <Page id="beads-version">
      <Section id="beads-version-all">
        <Row
          name={<Named name={installedText(gt, on)} dot={canUpdate || changes ? "ask" : "ok"} />}
          control={
            <>
              {canUpdate ? (
                <ValueText>{gt`${{ version: version! }} is out`}</ValueText>
              ) : hasHeard ? (
                <ValueText>
                  <T>this is the newest</T>
                </ValueText>
              ) : null}
              <ButtonControl disabled={isBusy || on.length === 0} onClick={() => void look()}>
                <T>Look now</T>
              </ButtonControl>
            </>
          }
        />
      </Section>
      {canUpdate || changes ? (
        <Section title={version === null ? <T>Update</T> : gt`Update to ${{ version }}`}>
          {changes ? (
            <>
              <Row
                name={gt`Changes how notes are stored`}
                status={gt`An older version cannot use them afterwards, so all machines are updated together.`}
              />
              <CopyRow machines={on} versions={versions} checked={copy} onChange={setCopy} />
            </>
          ) : (
            <Row
              name={gt`Notes stay as they are`}
              status={gt`Each machine is updated when its turns have ended.`}
            />
          )}
        </Section>
      ) : null}
      <Section title={<T>Machines</T>}>
        {machines.map((machine) => (
          <MachineRow
            key={machine.id}
            machine={machine}
            plan={plan}
            onInstall={isBusy ? undefined : () => void install(machine)}
          />
        ))}
      </Section>
      {changes ? (
        <Section title={<T>Notes that are changed, once each</T>}>
          <BookRows
            // Once bd is new everywhere, those that are left.
            books={plan.changesStorage ? books : books.filter(({ id }) => toChange.has(id))}
            machines={machines}
          />
          {on.map(({ id, label, overview }) =>
            overview?.found.length ? (
              <ListRow
                key={id}
                name={gt`${plural(
                  { count: overview.found.length },
                  {
                    one: part`${{ count: overview.found.length }} list that is not set up here`,
                    other: part`${{ count: overview.found.length }} lists that are not set up here`,
                  },
                )}`}
                detail={gt`on ${{ machine: label }}, mt3 leaves them alone`}
                info={gt`The new bd does not open them until you run "bd migrate schema" in their folder, or set them up here first.`}
              />
            ) : null,
          )}
        </Section>
      ) : null}
      {run?.isWaiting ? (
        <div className="mt-3 flex items-center gap-3">
          <Button size="sm" variant="outline" onClick={giveUpWaiting}>
            <T>Stop waiting</T>
          </Button>
          <span className="text-sm text-muted-foreground">
            <T>It goes on when no turn runs. Keep this window open.</T>
          </span>
        </div>
      ) : canUpdate ? (
        <div className="mt-3">
          <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void start()}>
            {gt`Update all to ${{ version: version! }}`}
          </Button>
        </div>
      ) : toChange.size > 0 ? (
        <div className="mt-3">
          <Button
            size="sm"
            variant="outline"
            disabled={isBusy}
            onClick={() => void start({}, "books")}
          >
            <T>Change these notes</T>
          </Button>
        </div>
      ) : null}
      <Problem>
        {problems.length + silent.length === 0
          ? null
          : [...new Set([...problems, ...silent])].map((text) => (
              <span key={text} className="block">
                {text}
              </span>
            ))}
      </Problem>
      <CopiesSection machines={on} books={books} onProblem={(text) => setProblems([text])} />
      <Section id="beads-version-later">
        <EverywhereRow id="beads-look-for-updates" />
        <CountsRow machines={on} versions={versions} onProblems={setProblems} />
      </Section>
    </Page>
  );
}

type GT = ReturnType<typeof useGT>;

/** Such as "1.5.1 on 3 machines, 1.4.2 on 1 machine". */
function installedText(gt: GT, machines: ReadonlyArray<BeadsMachine>): string {
  const counts = new Map<string, number>();
  for (const { overview } of machines) {
    if (overview?.bd) counts.set(overview.bd.version, (counts.get(overview.bd.version) ?? 0) + 1);
  }
  if (counts.size === 0) return gt`bd is not installed`;
  return [...counts]
    .map(
      ([version, count]) =>
        gt`${{ version }} on ${plural(
          { count },
          { one: part`${{ count }} machine`, other: part`${{ count }} machines` },
        )}`,
    )
    .join(", ");
}

function MachineRow({
  machine,
  plan,
  onInstall,
}: {
  readonly machine: BeadsMachine;
  readonly plan: UpdatePlan;
  readonly onInstall: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const run = useAtomValue(bdUpdateAtom);
  const { id, label, state, overview } = machine;
  if (state !== "on") {
    const isKept = plan.away.includes(machine) && (plan.changesStorage || plan.toChange.size > 0);
    const why = state === "off" ? gt`off` : gt`needs an update of mt3`;
    return (
      <ListRow
        name={label}
        detail={isKept ? gt`${{ why }}, no notes there until it is updated` : why}
      />
    );
  }
  if (overview === null) return <ListRow name={label} />;
  const { bd } = overview;
  const step = run?.steps.get(id);
  if (bd === null) {
    return (
      <ListRow
        name={label}
        detail={
          <span className="flex items-center gap-2">
            {step ? m(STEP_TEXTS[step]) : gt`bd is not installed`}
            <ButtonControl disabled={onInstall === undefined} onClick={onInstall}>
              <T>Install</T>
            </ButtonControl>
          </span>
        }
      />
    );
  }
  const turns = run?.turns.get(id) ?? 0;
  const isWaitedFor = run?.isWaiting === true && turns > 0;
  const now = step
    ? m(STEP_TEXTS[step])
    : isWaitedFor
      ? gt`waits for ${plural(
          { count: turns },
          { one: part`${{ count: turns }} turn`, other: part`${{ count: turns }} turns` },
        )} to end`
      : plan.owned.includes(machine)
        ? gt`another installer updates it`
        : null;
  return (
    <ListRow
      name={label}
      detail={
        <>
          {now === null ? bd.version : `${bd.version}, ${now}`}
          {bd.isOurs ? null : (
            <span className="block [overflow-wrap:anywhere]">{gt`your own, in ${{ path: bd.path }}`}</span>
          )}
        </>
      }
      info={
        bd.isOurs
          ? gt`mt3 installed it, in ${{ path: bd.path }}`
          : gt`You installed it yourself. An update replaces this file, and the old one is kept until the new one answers.`
      }
    />
  );
}

function CopyRow({
  machines,
  versions,
  checked,
  onChange,
}: {
  readonly machines: ReadonlyArray<BeadsMachine>;
  readonly versions: VersionsByMachine;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const gt = useGT();
  const sizes = machines.flatMap(({ id, label }) => {
    const bytes = versions.get(id)?.copyBytes ?? 0;
    return bytes === 0 ? [] : [gt`${{ size: formatBytes(bytes) }} on ${{ machine: label }}`];
  });
  if (sizes.length === 0) return null;
  const folders = machines.flatMap(({ label, overview }) =>
    (overview?.books ?? []).flatMap(({ folder, bytes }) =>
      folder === null || bytes === null ? [] : [gt`${{ folder }} on ${{ machine: label }}`],
    ),
  );
  return (
    <Row
      name={gt`Keep a copy from before`}
      help={gt`The older bd can open it. Notes on a server are not copied here; a server has copies of its own.`}
      status={
        checked ? (
          <>
            <T>In a new folder in .beads of</T>
            {folders.map((text) => (
              <span key={text} className="block [overflow-wrap:anywhere]">
                {text}
              </span>
            ))}
          </>
        ) : undefined
      }
      control={
        <>
          <ValueText>{sizes.join(", ")}</ValueText>
          <SwitchControl checked={checked} onChange={onChange} />
        </>
      }
    />
  );
}

/** Books that are changed together: one row for each place. */
function BookRows({
  books,
  machines,
}: {
  readonly books: ReadonlyArray<BookRecord>;
  readonly machines: ReadonlyArray<BeadsMachine>;
}) {
  const gt = useGT();
  const servers = useBeadsServers();
  const rows = new Map<string, { readonly names: Array<string>; readonly detail: string }>();
  for (const book of books) {
    const { place, owner } = book;
    const detail =
      place.kind === "git"
        ? gt`by one machine, the others fetch them`
        : gt`on ${{ place: placeName(gt, book, machines, servers) }}`;
    const row = rows.get(detail) ?? { names: [], detail };
    row.names.push(owner.name);
    rows.set(detail, row);
  }
  return [...rows.values()].map(({ names, detail }) => (
    <ListRow
      key={detail}
      name={
        names.length > 2
          ? gt`${{ name: names[0]! }} and ${{ count: names.length - 1 }} more`
          : names.join(", ")
      }
      detail={detail}
      {...(names.length > 2 ? { info: names.join(", ") } : {})}
    />
  ));
}

function CopiesSection({
  machines,
  books,
  onProblem,
}: {
  readonly machines: ReadonlyArray<BeadsMachine>;
  readonly books: ReadonlyArray<BookRecord>;
  readonly onProblem: (text: string) => void;
}): ReactNode {
  const gt = useGT();
  const m = useMessages();
  const remove = useAtomCommand(beadsEnvironment.deleteOld, { reportFailure: false });
  const copies = machines.flatMap(({ id, label, overview }) =>
    (overview?.old ?? [])
      .filter(({ folder }) => IS_COPY.test(folder))
      .map((copy) => ({ ...copy, id, label })),
  );
  if (copies.length === 0) return null;
  return (
    <Section title={<T>Copies from before</T>}>
      {copies.map(({ id, label, bookId, folder, bytes }) => (
        <Row
          key={`${id} ${folder}`}
          name={books.find((book) => book.id === bookId)?.owner.name ?? bookId}
          status={folder}
          control={
            <>
              <ValueText>{gt`${{ size: formatBytes(bytes) }} on ${{ machine: label }}`}</ValueText>
              <ButtonControl
                onClick={() =>
                  void remove({ environmentId: id, input: { bookId, folder } }).then((result) => {
                    if (result._tag !== "Success") onProblem(atomCommandFailureMessage(result, m));
                  })
                }
              >
                <T>Delete copy</T>
              </ButtonControl>
            </>
          }
        />
      ))}
    </Section>
  );
}

function CountsRow({
  machines,
  versions,
  onProblems,
}: {
  readonly machines: ReadonlyArray<BeadsMachine>;
  readonly versions: VersionsByMachine;
  readonly onProblems: (texts: ReadonlyArray<string>) => void;
}) {
  const m = useMessages();
  const setCounts = useAtomCommand(beadsEnvironment.setCounts, { reportFailure: false });
  const [isSaving, setSaving] = useState(false);
  const withBd = machines.filter(({ id, overview }) => overview?.bd && versions.has(id));
  const sending = withBd.filter(({ id }) => versions.get(id)!.sendsCounts);
  const change = async (sends: boolean) => {
    setSaving(true);
    const troubles = await Promise.all(
      withBd.map(async (machine) => {
        const result = await setCounts({ environmentId: machine.id, input: { sends } });
        if (result._tag !== "Success") {
          return [`${machine.label}: ${atomCommandFailureMessage(result, m)}`];
        }
        return [];
      }),
    );
    setSaving(false);
    showAnew(withBd);
    onProblems(troubles.flat());
  };
  return (
    <Row
      id="beads-usage-counts"
      control={
        <SwitchControl
          checked={sending.length > 0}
          mixed={sending.length > 0 && sending.length < withBd.length}
          disabled={isSaving || withBd.length === 0}
          onChange={(sends) => void change(sends)}
        />
      }
    />
  );
}
